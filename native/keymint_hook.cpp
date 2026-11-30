// AIBinder_transact hook for keystore2.
//
// Every module in this process that imports the binder symbols gets its GOT
// patched (see HookCallback / dl_iterate_phdr): AIBinder_transact plus the two
// AServiceManager lookup calls, so both the transact path and the "fetch the
// HAL once at startup" path land here.  Our own .so is skipped by mapping base,
// not by name (it is unlinked after injection), so its forwards to the real HAL
// stay direct.  Modules loaded after injection are picked up by RescanModules.
// Every KeyMint transaction is redirected to an in-process local device which
// decides per request whether to serve the software TA or forward to the real
// HAL.

#include <android/binder_auto_utils.h>
#include <android/binder_ibinder.h>
#include <android/binder_parcel.h>
#include <android/binder_status.h>
#include <android/log.h>

#include <dlfcn.h>
#include <elf.h>
#include <fcntl.h>
#include <link.h>
#include <sys/inotify.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <atomic>
#include <cerrno>
#include <chrono>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <fstream>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include "keylens_km.h"
#include "keymint_local.h"

#define TAG_LOG "KeyLensHook"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG_LOG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG_LOG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, TAG_LOG, __VA_ARGS__)

namespace {

using TransactFn = binder_status_t (*)(AIBinder*, transaction_code_t, AParcel**, AParcel**,
                                       binder_flags_t);

constexpr const char* kKeymintDescriptor =
    "android.hardware.security.keymint.IKeyMintDevice";
// keystore2 取 HAL 时用的实例名形如 <descriptor>/default 或 <descriptor>/strongbox。
constexpr const char* kKeymintServicePrefix =
    "android.hardware.security.keymint.IKeyMintDevice/";
constexpr const char* kKeyboxPath = "/data/misc/keystore/.kl-keybox.xml";
constexpr const char* kHalInfoPath = "/data/misc/keystore/.kl-hal-info";
constexpr const char* kAttestIdsPath = "/data/misc/keystore/.kl-attest-ids";
constexpr const char* kTargetsPath = "/data/misc/keystore/.kl-target-uids";
constexpr const char* kStatusPath = "/data/misc/keystore/.kl-status";

TransactFn g_real_transact = nullptr;
using ServiceFn = AIBinder* (*)(const char*);
ServiceFn g_real_get_service = nullptr;
ServiceFn g_real_wait_for_service = nullptr;
void* g_ta = nullptr;
std::mutex g_ta_mu;
thread_local bool g_forwarding = false;

// 没有 keybox 时 hook 也要装上：先只装 GOT 补丁和监听，等 keybox 落盘再建 TA。
// 否则「先装模块、后导入 keybox」会永远起不来（entry 因缺 keybox 返回 false，
// 监听线程没起，keybox-save 等不到 hook 回写 not_after）。
void* Ta() {
  std::lock_guard<std::mutex> lk(g_ta_mu);
  return g_ta;
}

std::mutex g_targets_mu;
std::set<uid_t> g_targets;
std::atomic<int64_t> g_last_targets_check{0};
std::atomic<time_t> g_targets_mtime{0};
std::atomic<bool> g_targets_evented{false};

std::mutex g_local_mu;
std::map<AIBinder*, std::shared_ptr<::aidl::android::hardware::security::keymint::IKeyMintDevice>> g_locals;
std::map<AIBinder*, AIBinder*> g_local_binders;
std::set<AIBinder*> g_our_binders;

bool ReadFile(const char* path, std::string* out) {
  std::ifstream f(path);
  if (!f) return false;
  out->assign(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
  return true;
}

bool IsOurBinder(AIBinder* binder) {
  std::lock_guard<std::mutex> lk(g_local_mu);
  return g_our_binders.count(binder) != 0;
}

bool IsKeyMintProxy(AIBinder* binder) {
  const AIBinder_Class* clazz = AIBinder_getClass(binder);
  if (!clazz) return false;
  const char* desc = AIBinder_Class_getDescriptor(clazz);
  if (!desc || std::strcmp(desc, kKeymintDescriptor) != 0) return false;
  return !IsOurBinder(binder);
}

AIBinder* LocalFor(AIBinder* proxy) {
  std::lock_guard<std::mutex> lk(g_local_mu);
  auto it = g_local_binders.find(proxy);
  if (it != g_local_binders.end()) {
    return it->second;
  }
  auto local = keylens::NewLocalDevice(proxy, Ta());
  if (!local) {
    g_locals[proxy] = nullptr;
    g_local_binders[proxy] = nullptr;
    return nullptr;
  }
  auto binder = local->asBinder();
  AIBinder* raw = binder.get();
  // The temporary SpAIBinder drops its strong ref at the end of this scope; keep
  // the binder alive for the lifetime of the map entry.
  AIBinder_incStrong(raw);
  g_locals[proxy] = local;
  g_local_binders[proxy] = raw;
  g_our_binders.insert(raw);
  LOGI("local keymint device created for proxy %p -> %p", proxy, raw);
  return raw;
}

// ---- 入口 A：keystore2 取 KeyMint HAL 时直接换成本地设备 ----
//
// 这样 keystore2 手里从一开始就是我们的 BnKeyMintDevice，调用走生成代码的
// onTransact（类型化解码），不需要在每次调用时手工挪 parcel。入口 B（transact
// 拦截）保留：注入晚于 HAL 连接时仍然能接管。
std::mutex g_service_mu;
std::map<std::string, AIBinder*> g_service_wrapped;

bool IsKeymintService(const char* instance) {
  return instance && std::strncmp(instance, kKeymintServicePrefix,
                                  std::strlen(kKeymintServicePrefix)) == 0;
}

// 传进来的 real 带一个调用方引用（AServiceManager_* 的返回值语义）。
AIBinder* WrapKeymintService(const char* instance, AIBinder* real) {
  if (!real) return nullptr;
  if (!IsKeymintService(instance)) return real;
  {
    std::lock_guard<std::mutex> lk(g_service_mu);
    auto it = g_service_wrapped.find(instance);
    if (it != g_service_wrapped.end() && it->second) {
      AIBinder_incStrong(it->second);
      AIBinder_decStrong(real);
      LOGI("relay: reusing local device for %s -> %p", instance, it->second);
      return it->second;
    }
  }
  AIBinder* local = LocalFor(real);
  if (!local) return real;
  AIBinder_incStrong(local);
  {
    std::lock_guard<std::mutex> lk(g_service_mu);
    g_service_wrapped[instance] = local;
  }
  AIBinder_decStrong(real);
  LOGI("relay: keystore2 fetched %s -> local device %p", instance, local);
  return local;
}

AIBinder* HookedGetService(const char* instance) {
  if (!g_real_get_service) return nullptr;
  return WrapKeymintService(instance, g_real_get_service(instance));
}

AIBinder* HookedWaitForService(const char* instance) {
  if (!g_real_wait_for_service) return nullptr;
  return WrapKeymintService(instance, g_real_wait_for_service(instance));
}

binder_status_t Redirect(AIBinder* local, transaction_code_t code, AParcel** in, AParcel** out,
                         binder_flags_t flags) {
  AParcel* my_in = nullptr;
  if (AIBinder_prepareTransaction(local, &my_in) != STATUS_OK) {
    return g_real_transact(local, code, in, out, flags);
  }
  int32_t hdr = AParcel_getDataSize(my_in);
  int32_t total = AParcel_getDataSize(*in);
  if (total < hdr || AParcel_appendFrom(*in, my_in, hdr, total - hdr) != STATUS_OK) {
    AParcel_delete(my_in);
    return g_real_transact(local, code, in, out, flags);
  }
  binder_status_t r = g_real_transact(local, code, &my_in, out, flags);
  AParcel_delete(*in);
  *in = nullptr;
  return r;
}

// ---- HAL 版本门禁 ----
//
// 拦截层照 KeyMint AIDL v1–v5 的方法集写；未来 HAL 升版后，我们的本地设备对
// 未知方法只能回 UNSUPPORTED，而 keystore2 会把它当业务错误（不会回落到真 HAL）。
// 所以先按 `.kl-hal-info` 里由核心从 VINTF 解析出的版本做门禁：超出 1..5 就整条
// 链路透传，并只记一条日志。版本文件缺失/解析不出时按「支持」处理——宁可照常
// 接管，也不因为读不到一个辅助文件而静默失效。
constexpr int32_t kMaxSupportedHal = 5;
constexpr int32_t kMinSupportedHal = 1;

std::mutex g_ver_mu;
bool g_ver_checked = false;
int32_t g_hal_version = -1;
bool g_hal_unsupported = false;

// 把门禁结论落到 keystore 私有目录，供 `status` 读（hook 跑在 keystore2 进程里，
// 没有别的 IPC 通道能把它带出来）。写失败不影响功能。
void WriteHookState(int32_t version) {
  FILE* f = fopen("/data/misc/keystore/.kl-hook-state", "w");
  if (!f) return;
  fprintf(f, "hal_version=%d\nsupported=%d\n", version,
          version >= kMinSupportedHal && version <= kMaxSupportedHal ? 1 : 0);
  fclose(f);
  chmod("/data/misc/keystore/.kl-hook-state", 0600);
}

// `.kl-hal-info` 的 `attest_version=200` 表示 KeyMint 2.00（大版本 ×100）。
int32_t ReadHalVersion() {
  FILE* f = fopen("/data/misc/keystore/.kl-hal-info", "r");
  if (!f) return -1;
  char line[256];
  int32_t v = -1;
  while (fgets(line, sizeof(line), f)) {
    int32_t attest = 0;
    if (sscanf(line, "attest_version=%d", &attest) == 1 && attest > 0) {
      v = attest / 100;
    }
  }
  fclose(f);
  return v;
}

bool HalVersionSupported(AIBinder*) {
  if (g_ver_checked) return !g_hal_unsupported;
  std::lock_guard<std::mutex> lk(g_ver_mu);
  if (g_ver_checked) return !g_hal_unsupported;
  g_hal_version = ReadHalVersion();
  g_ver_checked = true;
  if (g_hal_version > 0) WriteHookState(g_hal_version);
  if (g_hal_version > 0 &&
      (g_hal_version < kMinSupportedHal || g_hal_version > kMaxSupportedHal)) {
    g_hal_unsupported = true;
    LOGE("keymint HAL v%d outside v%d..v%d, interception disabled (passthrough)",
         g_hal_version, kMinSupportedHal, kMaxSupportedHal);
    return false;
  }
  if (g_hal_version > 0) {
    LOGI("keymint HAL v%d, interception enabled", g_hal_version);
  } else {
    LOGW("keymint HAL version unknown (.kl-hal-info missing), interception enabled");
  }
  return true;
}

binder_status_t HookedTransact(AIBinder* binder, transaction_code_t code, AParcel** in,
                               AParcel** out, binder_flags_t flags) {
  // 任何异常都不能穿回 keystore2：hook 里抛出去等于把 keystore 带崩。
  try {
    if (!g_forwarding && in && *in && !g_hal_unsupported && IsKeyMintProxy(binder) &&
        HalVersionSupported(binder)) {
      AIBinder* local = LocalFor(binder);
      if (local) {
        // 保留一份入参：AIDL relay 认不出的方法（新 HAL 版本、未知参数形状）必须能原样
        // 回落给真 HAL，而不是把错误回给 keystore2。开销只有一次 parcel 拷贝。
        AParcel* backup = AParcel_create();
        bool have_backup = false;
        if (backup) {
          have_backup = AParcel_appendFrom(*in, backup, 0, AParcel_getDataSize(*in)) == STATUS_OK;
        }
        binder_status_t r = Redirect(local, code, in, out, flags);
        if (r == STATUS_OK) {
          if (have_backup) AParcel_delete(backup);
          return r;
        }
        LOGW("relay miss code=%u status=%d, falling back to real HAL", code, static_cast<int>(r));
        if (have_backup) {
          AParcel_delete(*in);
          *in = backup;
        }
        if (*out) {
          AParcel_delete(*out);
          *out = nullptr;
        }
        return g_real_transact(binder, code, in, out, flags);
      }
    }
  } catch (const std::exception& e) {
    LOGE("hook exception in transact: %s", e.what());
  } catch (...) {
    LOGE("hook exception in transact: unknown");
  }
  return g_real_transact(binder, code, in, out, flags);
}

int PageProt(uintptr_t addr) {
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

bool HookRelaRange(uint64_t base, uint64_t symtab, uint64_t strtab, const Elf64_Rela* rel,
                   size_t count, const char* symbol, const char* module, void* hook, void** orig) {
  bool found = false;
  for (size_t i = 0; i < count; ++i) {
    unsigned sym = ELF64_R_SYM(rel[i].r_info);
    if (sym == 0) continue;
    const Elf64_Sym* s = reinterpret_cast<const Elf64_Sym*>(symtab) + sym;
    const char* name = reinterpret_cast<const char*>(strtab) + s->st_name;
    if (!name || std::strcmp(name, symbol) != 0) continue;
    uint64_t* slot = reinterpret_cast<uint64_t*>(base + rel[i].r_offset);
    if (reinterpret_cast<void*>(*slot) == hook) continue;
    if (!*orig) *orig = reinterpret_cast<void*>(*slot);
    long ps = sysconf(_SC_PAGESIZE);
    if (ps <= 0) ps = 4096;
    uintptr_t page = reinterpret_cast<uintptr_t>(slot) & ~(uintptr_t)(ps - 1);
    int old_prot = PageProt(page);
    if (mprotect(reinterpret_cast<void*>(page), (size_t)ps, PROT_READ | PROT_WRITE) != 0) {
      LOGE("mprotect failed at %p", slot);
      continue;
    }
    *slot = reinterpret_cast<uint64_t>(hook);
    __builtin___clear_cache(reinterpret_cast<char*>(page), reinterpret_cast<char*>(page) + ps);
    mprotect(reinterpret_cast<void*>(page), (size_t)ps, old_prot);
    found = true;
    LOGI("patched %s in %s slot=%p orig=%p", symbol, module, slot, *orig);
  }
  return found;
}

bool HookModule(uint64_t base, const Elf64_Phdr* phdrs, size_t phnum, const char* symbol,
                const char* module, void* hook, void** orig) {
  const Elf64_Dyn* dyn = nullptr;
  size_t dyn_count = 0;
  for (size_t i = 0; i < phnum; ++i) {
    if (phdrs[i].p_type == PT_DYNAMIC) {
      dyn = reinterpret_cast<const Elf64_Dyn*>(base + phdrs[i].p_vaddr);
      dyn_count = phdrs[i].p_memsz / sizeof(Elf64_Dyn);
      break;
    }
  }
  if (!dyn) return false;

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
  auto fix = [&](uint64_t v) -> uint64_t { return v && v < base ? base + v : v; };
  strtab = fix(strtab);
  symtab = fix(symtab);
  jmprel = fix(jmprel);
  rela = fix(rela);
  if (!strtab || !symtab) return false;

  bool found = false;
  if (jmprel && pltrelsz && pltrel == DT_RELA) {
    found |= HookRelaRange(base, symtab, strtab, reinterpret_cast<const Elf64_Rela*>(jmprel),
                           pltrelsz / sizeof(Elf64_Rela), symbol, module, hook, orig);
  }
  if (rela && relasz) {
    found |= HookRelaRange(base, symtab, strtab, reinterpret_cast<const Elf64_Rela*>(rela),
                           relasz / sizeof(Elf64_Rela), symbol, module, hook, orig);
  }
  return found;
}

// 自己的映射基址：注入进去的这份 .so 也会出现在 dl_iterate_phdr 里，
// 而它的转发调用（g_real_transact）必须是直调，一旦把它自己的 GOT 槽也改掉，
// 就会变成 HookedTransact → HookedTransact 的无限递归。用 dladdr 取基址而不是
// 比文件名，注入后文件已经 unlink，名字不可靠。
uint64_t SelfModuleBase() {
  static uint64_t base = 0;
  static bool done = false;
  if (!done) {
    Dl_info di{};
    if (dladdr(reinterpret_cast<void*>(&SelfModuleBase), &di) && di.dli_fbase) {
      base = reinterpret_cast<uint64_t>(di.dli_fbase);
    }
    done = true;
  }
  return base;
}

int g_patched_modules = 0;

int HookCallback(dl_phdr_info* info, size_t, void*) {
  if (!info) return 0;
  const char* name = info->dlpi_name ? info->dlpi_name : "";
  const char* base = strrchr(name, '/');
  base = base ? base + 1 : name;
  const uint64_t mod_base = static_cast<uint64_t>(info->dlpi_addr);
  const uint64_t self = SelfModuleBase();
  if (self && mod_base == self) return 0;
  const char* label = name[0] != '\0' ? base : "keystore2";
  bool transact = HookModule(mod_base, info->dlpi_phdr, info->dlpi_phnum, "AIBinder_transact",
                             label, reinterpret_cast<void*>(&HookedTransact),
                             reinterpret_cast<void**>(&g_real_transact));
  bool get = HookModule(mod_base, info->dlpi_phdr, info->dlpi_phnum, "AServiceManager_getService",
                        label, reinterpret_cast<void*>(&HookedGetService),
                        reinterpret_cast<void**>(&g_real_get_service));
  bool wait = HookModule(mod_base, info->dlpi_phdr, info->dlpi_phnum,
                         "AServiceManager_waitForService", label,
                         reinterpret_cast<void*>(&HookedWaitForService),
                         reinterpret_cast<void**>(&g_real_wait_for_service));
  if (transact) ++g_patched_modules;
  return 0;
}

// AIDL 客户端库（android.hardware.security.keymint-V5-ndk.so 之类）是
// keystore2 用到时才 dlopen 的，注入那一刻还没进链接器链。所以装完先密扫
// 一阵子：前 2 分钟每 2 秒扫一次，之后每 30 秒一次。重复扫描是安全的，
// HookRelaRange 看到槽已经指向 hook 就直接跳过。
void RescanModules() {
  for (int i = 0;; ++i) {
    dl_iterate_phdr(HookCallback, nullptr);
    std::this_thread::sleep_for(std::chrono::seconds(i < 60 ? 2 : 30));
  }
}

void LoadTargets() {
  std::string text;
  std::lock_guard<std::mutex> lk(g_targets_mu);
  g_targets.clear();
  const bool readable = ReadFile(kTargetsPath, &text);
  if (readable) {
    std::string line;
    for (size_t i = 0; i <= text.size(); ++i) {
      if (i == text.size() || text[i] == '\n' || text[i] == '\r') {
        if (!line.empty()) {
          char* end = nullptr;
          long v = std::strtol(line.c_str(), &end, 10);
          if (end != line.c_str() && v >= 0) g_targets.insert(static_cast<uid_t>(v));
        }
        line.clear();
      } else {
        line.push_back(text[i]);
      }
    }
  }
  if (g_targets.empty()) {
    g_targets.insert(0);    // root (keystore_cli / app_process test)
    g_targets.insert(2000); // shell
    // 退回 {0,2000} 意味着所有 app 出证落回真实 TEE；把"读不到"和"读到空"
    // 两种成因分开喊出来，否则这条退路在 logcat 里完全隐形。
    if (!readable) {
      LOGE("target list %s unreadable (owner/mode?); fallback to {0,2000} — app attestation hits the real TEE", kTargetsPath);
    } else {
      LOGW("target list %s parsed to zero uids; fallback to {0,2000}", kTargetsPath);
    }
  }
}

}  // namespace

static int64_t NowSeconds() {
  return std::chrono::duration_cast<std::chrono::seconds>(
             std::chrono::steady_clock::now().time_since_epoch())
      .count();
}

extern "C" bool keylens_is_target(uid_t uid) {
  if (!Ta()) return false;
  // 目标名单由 keystore 目录的 inotify 推送；只有监听不可用时才退回
  // 每 2 秒 stat 一次的兜底，避免每次 KeyMint 调用都碰文件系统。
  if (!g_targets_evented.load(std::memory_order_relaxed)) {
    const int64_t now = NowSeconds();
    int64_t last = g_last_targets_check.load(std::memory_order_relaxed);
    if (now - last >= 2 && g_last_targets_check.compare_exchange_strong(last, now)) {
      struct stat st {};
      time_t mtime = (stat(kTargetsPath, &st) == 0) ? st.st_mtime : 0;
      if (mtime != g_targets_mtime.load(std::memory_order_relaxed)) {
        g_targets_mtime.store(mtime, std::memory_order_relaxed);
        LoadTargets();
        LOGI("target uids reloaded");
      }
    }
  }
  std::lock_guard<std::mutex> lk(g_targets_mu);
  return g_targets.count(uid) != 0;
}

extern "C" void keylens_set_forwarding(bool forwarding) { g_forwarding = forwarding; }

static int64_t NowMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

// .kl-status 里多写一个 expired 标记：到期是时间驱动的，keybox 文件不会变，
// 光看 mtime 永远发现不了，core 侧要能读到这个字段再决定怎么说。
static void WriteStatus(int64_t not_after, int32_t attest_version, int32_t attest_ids) {
  std::ofstream out(kStatusPath, std::ios::trunc);
  if (!out) return;
  const bool expired = not_after > 0 && not_after < NowMs();
  out << "not_after=" << not_after << "\n";
  out << "expired=" << (expired ? 1 : 0) << "\n";
  out << "attest_version=" << attest_version << "\n";
  out << "attest_ids=" << attest_ids << "\n";
  out << "pid=" << getpid() << "\n";
}

// 到期监听：每 60 秒看一眼当前 TA 的证书到期时间。到点记一次日志（之后每 6 小时再提醒一次），
// 不改变路由——证书过期后出证必然失败，但把已经建好的密钥打回真 TEE 会让应用直接报错，
// 那比“拿到过期链”更难排查。真正的修复是换一份 keybox 再重启 keystore2。
static void WatchExpiry() {
  bool announced = false;
  int64_t last_nag = 0;
  for (;;) {
    std::this_thread::sleep_for(std::chrono::seconds(60));
    void* ta = Ta();
    if (ta == nullptr) continue;
    const int64_t not_after = kl_km_not_after(ta);
    if (not_after <= 0 || not_after >= NowMs()) {
      announced = false;
      continue;
    }
    if (!announced || NowMs() - last_nag > 6 * 3600 * 1000) {
      LOGE("keybox expired at %lld (now %lld): attestation will fail until a new "
           "keybox is imported and keystore2 restarts",
           static_cast<long long>(not_after), static_cast<long long>(NowMs()));
      WriteStatus(not_after, kl_km_attest_version(ta), kl_km_attest_ids(ta));
      announced = true;
      last_nag = NowMs();
    }
  }
}

static void ReloadKeybox() {
  std::string keybox;
  if (!ReadFile(kKeyboxPath, &keybox)) {
    LOGE("keybox reload: cannot read %s", kKeyboxPath);
    return;
  }
  void* ta = Ta();
  if (!ta) {
    void* created = kl_km_new(reinterpret_cast<const uint8_t*>(keybox.data()), keybox.size());
    if (!created) {
      LOGE("software KeyMint init failed on keybox arrival");
      return;
    }
    {
      std::lock_guard<std::mutex> lk(g_ta_mu);
      g_ta = created;
    }
    ta = created;
    WriteStatus(kl_km_not_after(ta), kl_km_attest_version(ta), kl_km_attest_ids(ta));
    LOGI("ta created on keybox arrival not_after=%lld",
         static_cast<long long>(kl_km_not_after(ta)));
    return;
  }
  int rc = kl_km_reload(ta, reinterpret_cast<const uint8_t*>(keybox.data()), keybox.size());
  int64_t not_after = kl_km_not_after(ta);
  int32_t attest_version = kl_km_attest_version(ta);
  int32_t attest_ids = kl_km_attest_ids(ta);
  LOGI("ta reload rc=%d not_after=%lld attest_version=%d attest_ids=%d", rc,
       static_cast<long long>(not_after), attest_version, attest_ids);
  if (rc == 0) WriteStatus(not_after, attest_version, attest_ids);
}

// keybox、HAL 信息和目标 UID 快照都在 /data/misc/keystore 下，共用一个 inotify 线程。
// keybox / HAL / 设备标识任一变化都会重建 TA，补丁级别和证词版本即时生效。
// 监听失败时保留旧的轮询兜底：keybox 10s、目标名单由 keylens_is_target 2s 兜底。
static void WatchKeystoreFiles() {
  int fd = inotify_init1(IN_CLOEXEC);
  if (fd >= 0) {
    int wd = inotify_add_watch(fd, "/data/misc/keystore", IN_CLOSE_WRITE | IN_MOVED_TO);
    if (wd >= 0) {
      g_targets_evented.store(true);
      LoadTargets();
      alignas(struct inotify_event) char buf[4096];
      for (;;) {
        ssize_t n = read(fd, buf, sizeof(buf));
        if (n < 0) {
          if (errno == EINTR) continue;
          break;
        }
        bool keybox = false, hal = false, targets = false;
        for (char* p = buf; p < buf + n;) {
          auto* ev = reinterpret_cast<struct inotify_event*>(p);
          if (ev->len > 0) {
            if (std::strcmp(ev->name, ".kl-keybox.xml") == 0) keybox = true;
            if (std::strcmp(ev->name, ".kl-hal-info") == 0 ||
                std::strcmp(ev->name, ".kl-attest-ids") == 0) hal = true;
            if (std::strcmp(ev->name, ".kl-target-uids") == 0) targets = true;
          }
          p += sizeof(struct inotify_event) + ev->len;
        }
        if (keybox || hal) {
          ReloadKeybox();
          if (hal) LOGI("attest info reloaded");
        }
        if (targets) {
          LoadTargets();
          LOGI("target uids reloaded");
        }
      }
      close(fd);
      return;
    }
    close(fd);
  }
  LOGW("inotify unavailable for keystore files; fallback to polling");
  struct stat st {};
  auto mtime = [&](const char* path) -> time_t {
    return (stat(path, &st) == 0) ? st.st_mtime : 0;
  };
  time_t last_keybox = mtime(kKeyboxPath);
  time_t last_hal = mtime(kHalInfoPath);
  time_t last_ids = mtime(kAttestIdsPath);
  for (;;) {
    std::this_thread::sleep_for(std::chrono::seconds(10));
    time_t keybox = mtime(kKeyboxPath);
    time_t hal = mtime(kHalInfoPath);
    time_t ids = mtime(kAttestIdsPath);
    if (keybox == last_keybox && hal == last_hal && ids == last_ids) continue;
    last_keybox = keybox;
    last_hal = hal;
    last_ids = ids;
    ReloadKeybox();
  }
}

extern "C" __attribute__((visibility("default"))) bool entry(void*) {
  if (g_real_transact) return true;

  std::string keybox;
  if (ReadFile(kKeyboxPath, &keybox)) {
    g_ta = kl_km_new(reinterpret_cast<const uint8_t*>(keybox.data()), keybox.size());
    if (!g_ta) {
      LOGE("software KeyMint init failed");
      return false;
    }
    WriteStatus(kl_km_not_after(g_ta), kl_km_attest_version(g_ta), kl_km_attest_ids(g_ta));
  } else {
    LOGW("no keybox yet at %s; hook installed, routing off until one arrives", kKeyboxPath);
  }
  LoadTargets();
  {
    struct stat st {};
    g_targets_mtime.store((stat(kTargetsPath, &st) == 0) ? st.st_mtime : 0);
  }
  {
    std::lock_guard<std::mutex> lk(g_targets_mu);
    std::string list;
    for (uid_t u : g_targets) list += std::to_string(u) + " ";
    LOGI("target uids: %s", list.c_str());
  }

  dl_iterate_phdr(HookCallback, nullptr);
  if (!g_real_transact) {
    LOGE("AIBinder_transact not found in keystore2");
    return false;
  }
  LOGI("keymint hook installed in %d module(s), keybox expires %lld, attestation v%d, ids %d",
       g_patched_modules, static_cast<long long>(kl_km_not_after(g_ta)),
       kl_km_attest_version(g_ta), kl_km_attest_ids(g_ta));
  std::thread(WatchKeystoreFiles).detach();
  std::thread(RescanModules).detach();
  std::thread(WatchExpiry).detach();
  return true;
}
