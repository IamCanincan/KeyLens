// SPDX-License-Identifier: MIT
//
// Read-only probe injected into keystore2.
//
// It GOT-hooks libbinder's ioctl() and, for every BINDER_WRITE_READ, walks the
// driver-to-userspace command buffer looking for BR_TRANSACTION.  It records
// sender uid, transaction code, target and the leading interface descriptor to
// a root-only log.  It never modifies a transaction and never answers one.
//
// This is the first, deliberately inert step of the KeyLens attestation
// backend: prove that A17 keystore2 can be entered and that we can see the
// traffic we will later need to rewrite.

#define _GNU_SOURCE

#include <dlfcn.h>
#include <link.h>
#include <elf.h>
#include <sys/mman.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <pthread.h>
#include <linux/android/binder.h>

#include <errno.h>

#include <cstdio>
#include <cstdarg>
#include <cstring>
#include <cstdint>
#include <cstdlib>
#include <algorithm>

namespace {

constexpr const char* kKeystoreLog = "/data/misc/keystore/.kl-probe.log";
constexpr const char* kTmpLog = "/data/local/tmp/kl-probe.log";

int g_log = -1;
pthread_mutex_t g_mu = PTHREAD_MUTEX_INITIALIZER;
int (*g_orig_ioctl)(int, unsigned long, void*) = nullptr;
int g_hooked = 0;

void log_line(const char* fmt, ...) {
  if (g_log < 0) return;
  char buf[1024];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  if (n <= 0) return;
  if (n >= (int)sizeof(buf)) n = (int)sizeof(buf) - 1;
  pthread_mutex_lock(&g_mu);
  ssize_t ignored = write(g_log, buf, (size_t)n);
  (void)ignored;
  pthread_mutex_unlock(&g_mu);
}

void open_log() {
  g_log = open(kKeystoreLog, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
  if (g_log < 0) {
    g_log = open(kTmpLog, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
  }
}

void sanitize(char* s, size_t n) {
  for (size_t i = 0; i < n; ++i) {
    unsigned char c = (unsigned char)s[i];
    if (c < 0x20 || c >= 0x7f) s[i] = '.';
  }
}

void log_transaction(const struct binder_transaction_data* t) {
  char desc[96] = {0};
  desc[0] = '-';
  desc[1] = 0;
  if (t->data.ptr.buffer && t->data_size >= 4 && t->data_size < 8192) {
    uint32_t len = 0;
    memcpy(&len, reinterpret_cast<const void*>(t->data.ptr.buffer), sizeof(len));
    if (len > 0 && len < 80 && (len + 4) <= t->data_size) {
      memcpy(desc, reinterpret_cast<const void*>(t->data.ptr.buffer + 4), len);
      desc[len] = 0;
      sanitize(desc, len);
    }
  }
  log_line("txn uid=%u code=%u target=%llx cookie=%llx flags=0x%x size=%llu desc=%s\n",
           (unsigned)t->sender_euid, (unsigned)t->code,
           (unsigned long long)t->target.ptr, (unsigned long long)t->cookie,
           (unsigned)t->flags, (unsigned long long)t->data_size, desc);
}

void process_write_read(struct binder_write_read* bwr) {
  if (!bwr || !bwr->read_buffer || bwr->read_consumed == 0) return;
  uintptr_t p = static_cast<uintptr_t>(bwr->read_buffer);
  uintptr_t end = p + static_cast<uintptr_t>(bwr->read_consumed);
  while (p + sizeof(uint32_t) <= end) {
    uint32_t cmd = *reinterpret_cast<const uint32_t*>(p);
    p += sizeof(uint32_t);
    size_t size = _IOC_SIZE(cmd);
    if (p + size > end) break;
    if (cmd == BR_TRANSACTION) {
      log_transaction(reinterpret_cast<const struct binder_transaction_data*>(p));
    } else if (cmd == BR_TRANSACTION_SEC_CTX) {
      auto* s = reinterpret_cast<const struct binder_transaction_data_secctx*>(p);
      log_transaction(&s->transaction_data);
    }
    p += size;
  }
}

int ioctl_hook(int fd, unsigned long request, void* arg) {
  int ret = g_orig_ioctl ? g_orig_ioctl(fd, request, arg) : -1;
  if (ret >= 0 && request == static_cast<unsigned long>(BINDER_WRITE_READ) && arg) {
    process_write_read(reinterpret_cast<struct binder_write_read*>(arg));
  }
  return ret;
}

int page_prot(uintptr_t addr) {
  FILE* f = fopen("/proc/self/maps", "r");
  if (!f) return PROT_READ;
  char line[512];
  int prot = PROT_READ;
  while (fgets(line, sizeof(line), f)) {
    unsigned long long s = 0, e = 0;
    char perms[8] = {0};
    if (sscanf(line, "%llx-%llx %7s", &s, &e, perms) != 3) continue;
    if (addr >= s && addr < e) {
      prot = PROT_READ;
      if (perms[1] == 'w') prot |= PROT_WRITE;
      if (perms[2] == 'x') prot |= PROT_EXEC;
      break;
    }
  }
  fclose(f);
  return prot;
}

bool hook_rela_range(uint64_t base, uint64_t symtab, uint64_t strtab, const Elf64_Rela* rel,
                     size_t count) {
  bool any = false;
  for (size_t i = 0; i < count; ++i) {
    unsigned sym = ELF64_R_SYM(rel[i].r_info);
    if (sym == 0) continue;
    const Elf64_Sym* s = reinterpret_cast<const Elf64_Sym*>(symtab) + sym;
    const char* name = reinterpret_cast<const char*>(strtab) + s->st_name;
    if (!name) continue;
    if (strcmp(name, "ioctl") != 0 && strcmp(name, "__ioctl") != 0) continue;
    uint64_t* slot = reinterpret_cast<uint64_t*>(base + rel[i].r_offset);
    uint64_t cur = *slot;
    if (cur == reinterpret_cast<uint64_t>(&ioctl_hook)) continue;
    if (!g_orig_ioctl) {
      g_orig_ioctl = reinterpret_cast<int (*)(int, unsigned long, void*)>(cur);
    }
    long ps = sysconf(_SC_PAGESIZE);
    if (ps <= 0) ps = 4096;
    uintptr_t page = reinterpret_cast<uintptr_t>(slot) & ~(uintptr_t)(ps - 1);
    int old_prot = page_prot(page);
    if (mprotect(reinterpret_cast<void*>(page), (size_t)ps, PROT_READ | PROT_WRITE) != 0) {
      log_line("hook: mprotect rw failed page=%llx errno=%d\n",
               (unsigned long long)page, errno);
      continue;
    }
    *slot = reinterpret_cast<uint64_t>(&ioctl_hook);
    __builtin___clear_cache(reinterpret_cast<char*>(page), reinterpret_cast<char*>(page) + ps);
    mprotect(reinterpret_cast<void*>(page), (size_t)ps, old_prot);
    ++g_hooked;
    any = true;
    log_line("hook: patched ioctl slot=%llx orig=%llx module_base=%llx\n",
             (unsigned long long)slot, (unsigned long long)cur, (unsigned long long)base);
  }
  return any;
}

int hook_module_cb(struct dl_phdr_info* info, size_t, void*) {
  if (!info || !info->dlpi_name || !info->dlpi_name[0]) return 0;
  const char* bn = strrchr(info->dlpi_name, '/');
  bn = bn ? bn + 1 : info->dlpi_name;
  if (strstr(bn, "libbinder") == nullptr) return 0;

  uint64_t base = static_cast<uint64_t>(info->dlpi_addr);
  const Elf64_Dyn* dyn = nullptr;
  size_t dyn_count = 0;
  for (int i = 0; i < info->dlpi_phnum; ++i) {
    if (info->dlpi_phdr[i].p_type == PT_DYNAMIC) {
      dyn = reinterpret_cast<const Elf64_Dyn*>(base + info->dlpi_phdr[i].p_vaddr);
      dyn_count = info->dlpi_phdr[i].p_memsz / sizeof(Elf64_Dyn);
      break;
    }
  }
  if (!dyn) return 0;

  uint64_t strtab = 0, symtab = 0, jmprel = 0, rela = 0;
  size_t pltrelsz = 0, relasz = 0;
  int pltrel = DT_RELA;
  for (size_t i = 0; i < dyn_count; ++i) {
    uint64_t v = dyn[i].d_un.d_ptr;
    switch (dyn[i].d_tag) {
      case DT_STRTAB: strtab = v; break;
      case DT_SYMTAB: symtab = v; break;
      case DT_JMPREL: jmprel = v; break;
      case DT_PLTRELSZ: pltrelsz = v; break;
      case DT_PLTREL: pltrel = static_cast<int>(v); break;
      case DT_RELA: rela = v; break;
      case DT_RELASZ: relasz = v; break;
      default: break;
    }
  }
  // bionic relocates the DT_* pointers, but some layouts expose them as
  // file-relative values.  Accept both.
  auto fix = [&](uint64_t v) -> uint64_t {
    if (v == 0) return 0;
    return (v < base) ? base + v : v;
  };
  strtab = fix(strtab);
  symtab = fix(symtab);
  jmprel = fix(jmprel);
  rela = fix(rela);
  if (!strtab || !symtab) return 0;

  log_line("hook: module=%s base=%llx jmprel=%llx pltrelsz=%zu rela=%llx relasz=%zu\n",
           info->dlpi_name, (unsigned long long)base, (unsigned long long)jmprel,
           pltrelsz, (unsigned long long)rela, relasz);

  if (jmprel && pltrelsz && pltrel == DT_RELA) {
    hook_rela_range(base, symtab, strtab, reinterpret_cast<const Elf64_Rela*>(jmprel),
                    pltrelsz / sizeof(Elf64_Rela));
  }
  if (rela && relasz) {
    hook_rela_range(base, symtab, strtab, reinterpret_cast<const Elf64_Rela*>(rela),
                    relasz / sizeof(Elf64_Rela));
  }
  return 0;
}

}  // namespace

extern "C" __attribute__((visibility("default"))) bool entry(void*) {
  open_log();
  char exe[256] = {0};
  ssize_t n = readlink("/proc/self/exe", exe, sizeof(exe) - 1);
  if (n < 0) exe[0] = 0;
  log_line("entry pid=%d uid=%d exe=%s\n", (int)getpid(), (int)getuid(), exe);
  dl_iterate_phdr(hook_module_cb, nullptr);
  log_line("entry hooked=%d orig_ioctl=%p\n", g_hooked, reinterpret_cast<void*>(g_orig_ioctl));
  return g_hooked > 0;
}
