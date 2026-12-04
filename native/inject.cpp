// SPDX-License-Identifier: MIT
//
// Minimal aarch64 Android ptrace injector.
//
// It attaches to an existing process, allocates a scratch area in the target,
// creates a memfd in the target, writes our .so into that memfd, dlopens it
// through android_dlopen_ext(ANDROID_DLEXT_USE_LIBRARY_FD), resolves "entry"
// and calls it.  No file path has to be visible to the target's linker
// namespace, and the library never exists as a file on the device.
//
// This is a development/probe tool.  It is deliberately small and fail-open:
// every failure path restores the target registers and detaches.

#define _GNU_SOURCE

#include <sys/ptrace.h>
#include <sys/wait.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <sys/mman.h>
#include <sys/uio.h>

#include <dirent.h>
#include <fcntl.h>
#include <unistd.h>
#include <dlfcn.h>
#include <link.h>
#include <elf.h>
#include <linux/elf.h>
#include <signal.h>
#include <errno.h>

#include <asm/ptrace.h>
#include <android/dlext.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdint>
#include <string>
#include <vector>
#include <fstream>
#include <sstream>
#include <algorithm>

#ifndef NT_PRSTATUS
#define NT_PRSTATUS 1
#endif
#ifndef __WALL
#define __WALL 0x40000000
#endif

namespace {

struct MapEntry {
  uint64_t start = 0;
  uint64_t end = 0;
  std::string perms;
  std::string path;
};

static const char* base_name(const std::string& path) {
  size_t slash = path.find_last_of('/');
  return (slash == std::string::npos) ? path.c_str() : path.c_str() + slash + 1;
}

static std::vector<MapEntry> read_maps(pid_t pid) {
  std::vector<MapEntry> out;
  std::ostringstream oss;
  oss << "/proc/" << pid << "/maps";
  std::ifstream f(oss.str());
  std::string line;
  while (std::getline(f, line)) {
    unsigned long long start = 0, end = 0, off = 0, inode = 0;
    unsigned maj = 0, min = 0;
    char perms[8] = {0};
    int pathpos = 0;
    int n = std::sscanf(line.c_str(), "%llx-%llx %7s %llx %x:%x %llu %n",
                        &start, &end, perms, &off, &maj, &min, &inode, &pathpos);
    if (n < 7 || perms[0] == 0) continue;
    MapEntry m;
    m.start = start;
    m.end = end;
    m.perms = perms;
    if (pathpos > 0 && pathpos < (int)line.size()) m.path = line.substr(pathpos);
    out.push_back(std::move(m));
  }
  return out;
}

static const MapEntry* map_containing(const std::vector<MapEntry>& maps, uint64_t addr) {
  for (const auto& m : maps) {
    if (addr >= m.start && addr < m.end) return &m;
  }
  return nullptr;
}

static uint64_t remote_base(pid_t pid, const std::string& local_path,
                            const std::vector<MapEntry>& maps) {
  std::string want = base_name(local_path);
  if (want.empty()) return 0;
  uint64_t best = 0;
  for (const auto& m : maps) {
    if (m.path.empty()) continue;
    const char* b = base_name(m.path);
    if (want != b) continue;
    if (best == 0 || m.start < best) best = m.start;
  }
  return best;
}

struct LocalSym {
  uint64_t addr = 0;
  uint64_t base = 0;
  std::string path;
};

static bool local_sym(const char* name, LocalSym* out) {
  void* h = nullptr;
  void* p = dlsym(RTLD_DEFAULT, name);
  if (!p) {
    h = dlopen("libdl.so", RTLD_NOW);
    if (h) p = dlsym(h, name);
  }
  if (!p) return false;
  Dl_info di{};
  if (!dladdr(p, &di) || !di.dli_fbase || !di.dli_fname) return false;
  out->addr = reinterpret_cast<uint64_t>(p);
  out->base = reinterpret_cast<uint64_t>(di.dli_fbase);
  out->path = di.dli_fname;
  return true;
}

static uint64_t remote_sym(pid_t pid, const char* name,
                           const std::vector<MapEntry>& maps, const char** why) {
  LocalSym ls;
  if (!local_sym(name, &ls)) {
    if (why) *why = "not found locally";
    return 0;
  }
  uint64_t rb = remote_base(pid, ls.path, maps);
  if (!rb) {
    if (why) *why = "module not mapped in target";
    return 0;
  }
  return rb + (ls.addr - ls.base);
}

static uint64_t align16(uint64_t v) { return (v + 15) & ~uint64_t(15); }

static uint64_t find_return_page(const std::vector<MapEntry>& maps) {
  for (const auto& m : maps) {
    if (m.perms.size() < 3) continue;
    if (m.perms[0] != 'r' || m.perms[2] == 'x') continue;
    if (m.end - m.start < 0x100) continue;
    if (m.path.find("libc.so") != std::string::npos) return m.start + 0x80;
  }
  for (const auto& m : maps) {
    if (m.perms.size() < 3) continue;
    if (m.perms[0] != 'r' || m.perms[2] == 'x') continue;
    if (m.end - m.start < 0x100) continue;
    if (m.path.empty()) continue;
    return m.start + 0x80;
  }
  return 0;
}

struct Remote {
  pid_t pid = -1;
  int mem = -1;
  user_pt_regs base{};
  uint64_t ret_addr = 0;
  uint64_t scratch = 0;
  uint64_t scratch_size = 0;
  uint64_t scratch_sp = 0;
  uint64_t stack_pad = 0x800;
  uint64_t data_cur = 0;
  uint64_t mmap_addr = 0;
  uint64_t open_addr = 0;
  uint64_t memfd_addr = 0;
  uint64_t syscall_addr = 0;
  uint64_t write_addr = 0;
  uint64_t lseek_addr = 0;
  uint64_t close_addr = 0;
  uint64_t dlopen_ext_addr = 0;
  uint64_t dlsym_addr = 0;
  uint64_t dlerror_addr = 0;
};

static bool get_regs(pid_t pid, user_pt_regs* r) {
  struct iovec iov{};
  iov.iov_base = r;
  iov.iov_len = sizeof(*r);
  return ptrace(PTRACE_GETREGSET, pid, reinterpret_cast<void*>(NT_PRSTATUS), &iov) == 0;
}

static bool set_regs(pid_t pid, const user_pt_regs* r) {
  struct iovec iov{};
  iov.iov_base = const_cast<user_pt_regs*>(r);
  iov.iov_len = sizeof(*r);
  return ptrace(PTRACE_SETREGSET, pid, reinterpret_cast<void*>(NT_PRSTATUS), &iov) == 0;
}

static bool write_mem(Remote& R, uint64_t addr, const void* data, size_t len) {
  if (R.mem >= 0) {
    ssize_t n = pwrite(R.mem, data, len, static_cast<off_t>(addr));
    if (n == static_cast<ssize_t>(len)) return true;
  }
  struct iovec local{};
  struct iovec remote{};
  local.iov_base = const_cast<void*>(data);
  local.iov_len = len;
  remote.iov_base = reinterpret_cast<void*>(addr);
  remote.iov_len = len;
  ssize_t n = process_vm_writev(R.pid, &local, 1, &remote, 1, 0);
  return n == static_cast<ssize_t>(len);
}

static bool read_mem(Remote& R, uint64_t addr, void* data, size_t len) {
  if (R.mem >= 0) {
    ssize_t n = pread(R.mem, data, len, static_cast<off_t>(addr));
    if (n == static_cast<ssize_t>(len)) return true;
  }
  struct iovec local{};
  struct iovec remote{};
  local.iov_base = data;
  local.iov_len = len;
  remote.iov_base = reinterpret_cast<void*>(addr);
  remote.iov_len = len;
  ssize_t n = process_vm_readv(R.pid, &local, 1, &remote, 1, 0);
  return n == static_cast<ssize_t>(len);
}

static bool remote_call(Remote& R, uint64_t func, const uint64_t* args, int nargs,
                        uint64_t sp, uint64_t* out) {
  user_pt_regs r = R.base;
  for (int i = 0; i < 8; ++i) r.regs[i] = (i < nargs) ? args[i] : 0;
  for (int i = 8; i < 19; ++i) r.regs[i] = 0;
  r.regs[30] = R.ret_addr;
  r.sp = sp;
  r.pc = func;
  if (!set_regs(R.pid, &r)) {
    std::fprintf(stderr, "inject: set_regs failed: %s\n", std::strerror(errno));
    return false;
  }
  if (ptrace(PTRACE_CONT, R.pid, nullptr, nullptr) < 0) {
    std::fprintf(stderr, "inject: PTRACE_CONT failed: %s\n", std::strerror(errno));
    return false;
  }
  int status = 0;
  if (waitpid(R.pid, &status, __WALL) < 0) {
    std::fprintf(stderr, "inject: waitpid failed: %s\n", std::strerror(errno));
    return false;
  }
  if (!WIFSTOPPED(status)) {
    std::fprintf(stderr, "inject: target did not stop (status=0x%x)\n", status);
    return false;
  }
  int sig = WSTOPSIG(status);
  siginfo_t si{};
  if (ptrace(PTRACE_GETSIGINFO, R.pid, nullptr, &si) < 0) {
    std::memset(&si, 0, sizeof(si));
  }
  user_pt_regs after{};
  if (!get_regs(R.pid, &after)) {
    std::fprintf(stderr, "inject: get_regs after call failed\n");
    return false;
  }
  bool faulted_at_return =
      (reinterpret_cast<uint64_t>(si.si_addr) == R.ret_addr) || (after.pc == R.ret_addr);
  if (sig != SIGSEGV || !faulted_at_return) {
    std::fprintf(stderr,
                 "inject: remote call did not return cleanly (sig=%d addr=%p pc=%llx ret=%llx)\n",
                 sig, si.si_addr, (unsigned long long)after.pc,
                 (unsigned long long)R.ret_addr);
    return false;
  }
  if (out) *out = after.regs[0];
  return true;
}

static bool put_bytes(Remote& R, const void* data, size_t len, uint64_t* out_addr) {
  uint64_t a = R.data_cur;
  uint64_t next = align16(a + len);
  if (next >= R.scratch + 0x10000) {
    std::fprintf(stderr, "inject: scratch data exhausted\n");
    return false;
  }
  if (!write_mem(R, a, data, len)) return false;
  R.data_cur = next;
  if (out_addr) *out_addr = a;
  return true;
}

static bool put_str(Remote& R, const char* s, uint64_t* out_addr) {
  return put_bytes(R, s, std::strlen(s) + 1, out_addr);
}

static std::vector<uint8_t> read_file(const char* path, bool* ok) {
  std::ifstream f(path, std::ios::binary);
  if (!f) {
    *ok = false;
    return {};
  }
  std::vector<uint8_t> out((std::istreambuf_iterator<char>(f)),
                           std::istreambuf_iterator<char>());
  *ok = !out.empty();
  return out;
}

static std::vector<pid_t> list_threads(pid_t tgid) {
  std::vector<pid_t> tids;
  std::string path = "/proc/" + std::to_string(tgid) + "/task";
  DIR* dir = opendir(path.c_str());
  if (!dir) {
    tids.push_back(tgid);
    return tids;
  }
  while (dirent* entry = readdir(dir)) {
    if (entry->d_name[0] == '.') continue;
    pid_t tid = static_cast<pid_t>(std::atoi(entry->d_name));
    if (tid > 0) tids.push_back(tid);
  }
  closedir(dir);
  auto main = std::find(tids.begin(), tids.end(), tgid);
  if (main != tids.end()) std::iter_swap(tids.begin(), main);
  return tids;
}

static bool pick_stack_pad(const std::vector<MapEntry>& maps, uint64_t sp, uint64_t* pad) {
  const MapEntry* stack = map_containing(maps, sp);
  if (!stack) return false;
  uint64_t headroom = sp > stack->start ? sp - stack->start : 0;
  for (uint64_t want : {uint64_t(0x800), uint64_t(0x600), uint64_t(0x400)}) {
    if (headroom >= want + 0x100) {
      *pad = want;
      return true;
    }
  }
  return false;
}

// The process's main thread can be parked deep in its small [stack] mapping at
// boot, so try every thread and use one with room for the remote calls.
static bool attach(Remote& R, pid_t tgid) {
  std::vector<MapEntry> maps = read_maps(tgid);
  for (pid_t tid : list_threads(tgid)) {
    if (ptrace(PTRACE_ATTACH, tid, nullptr, nullptr) < 0) continue;
    int status = 0;
    if (waitpid(tid, &status, __WALL) < 0 || !WIFSTOPPED(status)) {
      ptrace(PTRACE_DETACH, tid, nullptr, nullptr);
      continue;
    }
    user_pt_regs regs{};
    uint64_t pad = 0;
    if (get_regs(tid, &regs) && pick_stack_pad(maps, regs.sp, &pad)) {
      R.pid = tid;
      R.base = regs;
      R.stack_pad = pad;
      std::fprintf(stderr, "inject: attached tid=%d pad=0x%llx\n", tid,
                   (unsigned long long)pad);
      return true;
    }
    set_regs(tid, &regs);
    ptrace(PTRACE_DETACH, tid, nullptr, nullptr);
  }
  std::fprintf(stderr, "inject: no usable thread in %d\n", tgid);
  return false;
}

static void restore_and_detach(Remote& R) {
  if (R.pid <= 0) return;
  if (R.base.pc != 0) {
    set_regs(R.pid, &R.base);
  }
  ptrace(PTRACE_DETACH, R.pid, nullptr, nullptr);
  R.pid = -1;
}

static bool resolve_syms(Remote& R, const std::vector<MapEntry>& maps) {
  const char* why = nullptr;
  R.mmap_addr = remote_sym(R.pid, "mmap", maps, &why);
  R.open_addr = remote_sym(R.pid, "open", maps, &why);
  R.write_addr = remote_sym(R.pid, "write", maps, &why);
  R.lseek_addr = remote_sym(R.pid, "lseek", maps, &why);
  R.close_addr = remote_sym(R.pid, "close", maps, &why);
  R.memfd_addr = remote_sym(R.pid, "memfd_create", maps, &why);
  if (!R.memfd_addr) R.syscall_addr = remote_sym(R.pid, "syscall", maps, &why);
  R.dlopen_ext_addr = remote_sym(R.pid, "android_dlopen_ext", maps, &why);
  R.dlsym_addr = remote_sym(R.pid, "dlsym", maps, &why);
  R.dlerror_addr = remote_sym(R.pid, "dlerror", maps, &why);

  if (!R.mmap_addr || !R.open_addr || !R.close_addr || !R.dlopen_ext_addr || !R.dlsym_addr) {
    std::fprintf(stderr,
                 "inject: unresolved symbols mmap=%llx open=%llx close=%llx "
                 "dlopen_ext=%llx dlsym=%llx\n",
                 (unsigned long long)R.mmap_addr, (unsigned long long)R.open_addr,
                 (unsigned long long)R.close_addr,
                 (unsigned long long)R.dlopen_ext_addr, (unsigned long long)R.dlsym_addr);
    return false;
  }
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 3) {
    std::fprintf(stderr, "usage: %s <pid> <lib.so> [entry]\n", argv[0]);
    return 2;
  }
  pid_t pid = static_cast<pid_t>(std::atoi(argv[1]));
  if (pid <= 0) {
    std::fprintf(stderr, "inject: bad pid\n");
    return 2;
  }
  const char* so_path = argv[2];
  const char* entry_name = (argc >= 4) ? argv[3] : "entry";

  bool file_ok = false;
  std::vector<uint8_t> lib = read_file(so_path, &file_ok);
  if (!file_ok) {
    std::fprintf(stderr, "inject: cannot read %s\n", so_path);
    return 1;
  }
  std::fprintf(stderr, "inject: pid=%d lib=%s bytes=%zu entry=%s\n", pid, so_path, lib.size(),
               entry_name);

  // A stale probe log may be root-owned; the keystore process must be able to append.
  unlink("/data/misc/keystore/.kl-probe.log");

  Remote R;
  if (!attach(R, pid)) return 1;

  bool ok = false;
  int opened_fd = -1;
  do {
    std::vector<MapEntry> maps = read_maps(pid);
    R.ret_addr = find_return_page(maps);
    if (!R.ret_addr) {
      std::fprintf(stderr, "inject: no non-executable return page found\n");
      break;
    }
    if (!resolve_syms(R, maps)) break;

    R.mem = open((std::string("/proc/") + std::to_string(pid) + "/mem").c_str(), O_RDWR);
    if (R.mem < 0) {
      std::fprintf(stderr, "inject: open /proc/%d/mem failed: %s (falling back to process_vm)\n",
                   pid, std::strerror(errno));
    }

    // First call uses a small slice of the target's own stack, just to mmap scratch.
    const MapEntry* st = map_containing(maps, R.base.sp);
    uint64_t tmp_sp = align16(R.base.sp - R.stack_pad);
    if (!st || tmp_sp < st->start + 0x100) {
      std::fprintf(stderr, "inject: target stack unusable (sp=%llx)\n",
                   (unsigned long long)R.base.sp);
      break;
    }

    R.scratch_size = lib.size() + 0x40000;
    R.scratch_size = (R.scratch_size + 0xfff) & ~uint64_t(0xfff);
    uint64_t mmap_args[6] = {
        0, R.scratch_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS,
        static_cast<uint64_t>(-1), 0};
    uint64_t scratch = 0;
    if (!remote_call(R, R.mmap_addr, mmap_args, 6, tmp_sp, &scratch) ||
        scratch == static_cast<uint64_t>(-1) || scratch == 0) {
      std::fprintf(stderr, "inject: remote mmap failed (ret=%llx)\n",
                   (unsigned long long)scratch);
      break;
    }
    R.scratch = scratch;
    R.scratch_sp = align16(R.scratch + R.scratch_size - 0x100);
    R.data_cur = R.scratch + 0x100;
    std::fprintf(stderr, "inject: scratch=%llx size=%llu\n", (unsigned long long)R.scratch,
                 (unsigned long long)R.scratch_size);

    // 优先把库塞进目标进程的 memfd：磁盘上不留副本，/proc/<pid>/maps 里也只剩
    // 一个匿名的 "jit-cache" 映射，不会出现模块路径。memfd 不可用时退回「目标自己
    // open 落盘副本」的老路。
    int fd = -1;
    bool via_memfd = false;
    if (R.memfd_addr && R.write_addr && R.lseek_addr) {
      uint64_t name_addr = 0;
      uint64_t mfd_args[2] = {0, 0};
      uint64_t mfd = 0;
      if (put_str(R, "jit-cache", &name_addr)) {
        mfd_args[0] = name_addr;
        if (remote_call(R, R.memfd_addr, mfd_args, 2, R.scratch_sp, &mfd) &&
            static_cast<int>(mfd) >= 0) {
          // 库有 1.8MB，不能塞进 scratch（put_bytes 只肯用前 64KB）。单独 mmap 一块，
          // 写完不管它：目标进程反正会重启，匿名页不影响任何映射。
          uint64_t lib_size = (lib.size() + 0xfff) & ~uint64_t(0xfff);
          uint64_t lmap_args[6] = {0, lib_size, PROT_READ | PROT_WRITE,
                                   MAP_PRIVATE | MAP_ANONYMOUS, static_cast<uint64_t>(-1), 0};
          uint64_t lib_addr = 0;
          if (remote_call(R, R.mmap_addr, lmap_args, 6, R.scratch_sp, &lib_addr) &&
              lib_addr != 0 && lib_addr != static_cast<uint64_t>(-1) &&
              write_mem(R, lib_addr, lib.data(), lib.size())) {
            uint64_t w_args[3] = {static_cast<uint64_t>(static_cast<int>(mfd)), lib_addr, lib.size()};
            uint64_t wrote = 0;
            if (remote_call(R, R.write_addr, w_args, 3, R.scratch_sp, &wrote) &&
                wrote == lib.size()) {
              uint64_t ls_args[3] = {static_cast<uint64_t>(static_cast<int>(mfd)), 0, 0};
              uint64_t ls_ret = 0;
              if (remote_call(R, R.lseek_addr, ls_args, 3, R.scratch_sp, &ls_ret)) {
                via_memfd = true;
                fd = static_cast<int>(mfd);
              }
            }
          }
          if (!via_memfd) {
            uint64_t c_args[1] = {static_cast<uint64_t>(static_cast<int>(mfd))};
            uint64_t dummy = 0;
            remote_call(R, R.close_addr, c_args, 1, R.scratch_sp, &dummy);
          }
        }
      }
    }
    if (via_memfd) {
      opened_fd = fd;
      std::fprintf(stderr, "inject: memfd fd=%d bytes=%zu\n", fd, lib.size());
    } else {
      std::fprintf(stderr, "inject: memfd unavailable, falling back to file open\n");
      uint64_t path_addr = 0;
      if (!put_str(R, so_path, &path_addr)) break;
      uint64_t fd_ret = 0;
      uint64_t open_args[2] = {path_addr, 0 /* O_RDONLY */};
      if (!remote_call(R, R.open_addr, open_args, 2, R.scratch_sp, &fd_ret)) break;
      fd = static_cast<int>(fd_ret);
      if (fd < 0) {
        std::fprintf(stderr, "inject: target open(%s) failed (ret=%lld)\n", so_path,
                     (long long)fd_ret);
        break;
      }
      opened_fd = fd;
      std::fprintf(stderr, "inject: target opened %s fd=%d\n", so_path, fd);
    }

    // android_dlopen_ext(name, RTLD_NOW, &extinfo)
    android_dlextinfo info{};
    info.flags = ANDROID_DLEXT_USE_LIBRARY_FD;
    info.library_fd = fd;
    info.library_fd_offset = 0;
    uint64_t info_addr = 0;
    if (!put_bytes(R, &info, sizeof(info), &info_addr)) break;
    uint64_t so_name = 0;
    if (!put_str(R, "libkl_probe.so", &so_name)) break;
    uint64_t handle = 0;
    uint64_t dl_args[3] = {so_name, 2 /* RTLD_NOW */, info_addr};
    if (!remote_call(R, R.dlopen_ext_addr, dl_args, 3, R.scratch_sp, &handle) || handle == 0) {
      std::fprintf(stderr, "inject: android_dlopen_ext failed (handle=%llx)\n",
                   (unsigned long long)handle);
      if (R.dlerror_addr) {
        uint64_t errp = 0;
        if (remote_call(R, R.dlerror_addr, nullptr, 0, R.scratch_sp, &errp) && errp) {
          char buf[512] = {0};
          read_mem(R, errp, buf, sizeof(buf) - 1);
          std::fprintf(stderr, "inject: dlerror: %s\n", buf);
        }
      }
      break;
    }
    std::fprintf(stderr, "inject: dlopen handle=%llx\n", (unsigned long long)handle);

    uint64_t entry_name_addr = 0;
    if (!put_str(R, entry_name, &entry_name_addr)) break;
    uint64_t entry = 0;
    uint64_t ds_args[2] = {handle, entry_name_addr};
    if (!remote_call(R, R.dlsym_addr, ds_args, 2, R.scratch_sp, &entry) || entry == 0) {
      std::fprintf(stderr, "inject: dlsym(%s) failed\n", entry_name);
      break;
    }
    std::fprintf(stderr, "inject: entry=%llx\n", (unsigned long long)entry);

    uint64_t arg = handle;
    uint64_t entry_ret = 0;
    if (!remote_call(R, entry, &arg, 1, R.scratch_sp, &entry_ret)) {
      std::fprintf(stderr, "inject: entry call failed\n");
      break;
    }
    std::fprintf(stderr, "inject: entry returned %llu\n",
                 (unsigned long long)entry_ret);

    uint64_t close_args[1] = {static_cast<uint64_t>(fd)};
    uint64_t dummy = 0;
    remote_call(R, R.close_addr, close_args, 1, R.scratch_sp, &dummy);
    opened_fd = -1;
    ok = true;
  } while (false);

  if (opened_fd >= 0 && R.scratch_sp != 0) {
    uint64_t close_args[1] = {static_cast<uint64_t>(opened_fd)};
    uint64_t dummy = 0;
    remote_call(R, R.close_addr, close_args, 1, R.scratch_sp, &dummy);
  }
  if (R.mem >= 0) close(R.mem);
  restore_and_detach(R);
  std::fprintf(stderr, "inject: %s\n", ok ? "ok" : "failed (target restored)");
  return ok ? 0 : 1;
}
