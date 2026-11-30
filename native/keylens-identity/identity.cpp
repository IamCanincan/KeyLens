// SPDX-License-Identifier: MIT
//
// Scoped identity layer for KeyLens.
//
// Loaded by the Zygisk runtime into app processes.  Only the Play DroidGuard
// process and the Play Store process are kept: the former gets the Build
// fields and the system properties spoofed, the latter only the Build fields.
// The values come from /data/adb/keylens/identity.prop, read by the root
// companion because app processes cannot read /data/adb.

#include <android/log.h>
#include <dlfcn.h>
#include <dirent.h>
#include <fcntl.h>
#include <linux/futex.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysmacros.h>
#include <sys/system_properties.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <climits>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <utility>
#include <vector>

#include "play_cert.h"
#include "sig_spoof.h"
#include "zygisk.hpp"

#define LOG_TAG "KeyLensIdentity"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGD(...) __android_log_print(ANDROID_LOG_DEBUG, LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)

namespace {

constexpr const char* kConfigPath = "/data/adb/keylens/identity.prop";
constexpr const char* kTargetsPath = "/data/adb/keylens/targets";
constexpr const char* kProfilesDir = "/data/adb/keylens/profiles";
constexpr uint32_t kLongFlag = 1u << 16;

std::string trim(std::string s) {
  while (!s.empty() && (s.back() == '\r' || s.back() == '\n' || s.back() == ' ')) s.pop_back();
  size_t i = 0;
  while (i < s.size() && (s[i] == ' ' || s[i] == '\t')) i++;
  return s.substr(i);
}

bool ends_with(const std::string& s, const std::string& suffix) {
  return s.size() >= suffix.size() && s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
}

struct Config {
  std::map<std::string, std::string> values;
  std::map<std::string, bool> targets;
  // profile.<包名>.<KEY>=<VALUE>：按应用覆盖全局身份。
  std::map<std::string, std::map<std::string, std::string>> profiles;
  std::string scope = "play";
  bool spoof_build = false;
  bool spoof_props = false;
  bool spoof_vending_build = false;
  bool spoof_vending_sdk = false;
  bool spoof_vending_finger = false;
  // 商店签名伪装：spoofSignature 是总开关，SPOOF_SIG_SCOPE=all 把它铺到所有进程
  // （只装 binder hook，不碰 Build / 属性，所以不会把机型伪装带进别的应用）。
  bool spoof_sig = false;
  bool sig_all = false;

  std::string get(const char* key) const {
    auto it = values.find(key);
    return it == values.end() ? std::string() : it->second;
  }

  /// 把某个应用的 profile 叠到全局身份上，得到这个进程该用的有效配置。
  Config for_package(const std::string& pkg) const {
    Config out = *this;
    auto it = profiles.find(pkg);
    if (it == profiles.end()) return out;
    for (const auto& [k, v] : it->second) out.values[k] = v;
    out.refresh_flags();
    return out;
  }

  void refresh_flags() {
    spoof_build = get("spoofBuild") == "true";
    spoof_props = get("spoofProps") == "true";
    spoof_vending_build = get("spoofVendingBuild") == "true";
    spoof_vending_sdk = get("spoofVendingSdk") == "true";
    spoof_vending_finger = get("spoofVendingFinger") == "true";
    spoof_sig = get("spoofSignature") == "true";
    sig_all = spoof_sig && get("SPOOF_SIG_SCOPE") == "all";
  }


  void set_if_empty(const char* key, const std::string& v) {
    if (!v.empty() && get(key).empty()) values[key] = v;
  }

  void parse(const std::string& text) {
    size_t pos = 0;
    while (pos <= text.size()) {
      size_t end = text.find('\n', pos);
      std::string line = trim(text.substr(pos, end == std::string::npos ? std::string::npos : end - pos));
      if (!line.empty() && line[0] != '#') {
        size_t eq = line.find('=');
        if (eq != std::string::npos) {
          const std::string key = trim(line.substr(0, eq));
          const std::string val = trim(line.substr(eq + 1));
          if (key.rfind("target.", 0) == 0) {
            // 下发格式是 `target.<包名>=1`：包名在 key 里，值只是占位符。
            std::string pkg = trim(key.substr(7));
            if (pkg.empty()) pkg = val;
            if (!pkg.empty()) targets[pkg] = true;
          } else if (key.rfind("profile.", 0) == 0) {
            // `profile.<包名>.<KEY>=<VALUE>`
            const std::string rest = key.substr(8);
            const size_t dot = rest.rfind('.');  // ?????????????
            if (dot != std::string::npos && dot > 0) {
              profiles[rest.substr(0, dot)][rest.substr(dot + 1)] = val;
            }
          } else {
            values[key] = val;
          }
        }
      }
      if (end == std::string::npos) break;
      pos = end + 1;
    }
    scope = get("IDENTITY_SCOPE");
    if (scope != "all" && scope != "targets") scope = "play";
    refresh_flags();
    derive_from_fingerprint();
  }

  void derive_from_fingerprint() {
    // brand/product/device:release/id/incremental:type/tags
    const std::string fp = get("FINGERPRINT");
    if (fp.empty()) return;
    size_t a = fp.find('/');
    size_t b = a == std::string::npos ? std::string::npos : fp.find('/', a + 1);
    size_t c = b == std::string::npos ? std::string::npos : fp.find(':', b + 1);
    if (a == std::string::npos || b == std::string::npos || c == std::string::npos) return;
    std::string brand = fp.substr(0, a);
    std::string product = fp.substr(a + 1, b - a - 1);
    std::string device = fp.substr(b + 1, c - b - 1);
    size_t d = fp.find('/', c + 1);
    size_t e = d == std::string::npos ? std::string::npos : fp.find('/', d + 1);
    size_t f = e == std::string::npos ? std::string::npos : fp.find(':', e + 1);
    if (d == std::string::npos || e == std::string::npos || f == std::string::npos) return;
    size_t g = fp.find('/', f + 1);
    if (g == std::string::npos) return;
    std::string release = fp.substr(c + 1, d - c - 1);
    std::string id = fp.substr(d + 1, e - d - 1);
    std::string incremental = fp.substr(e + 1, f - e - 1);
    std::string type = fp.substr(f + 1, g - f - 1);
    std::string tags = fp.substr(g + 1);

    set_if_empty("BRAND", brand);
    set_if_empty("PRODUCT", product);
    set_if_empty("DEVICE", device);
    set_if_empty("RELEASE", release);
    set_if_empty("ID", id);
    set_if_empty("INCREMENTAL", incremental);
    set_if_empty("TYPE", type);
    set_if_empty("TAGS", tags);
  }
};

void write_all(int fd, const void* data, size_t len) {
  const char* p = static_cast<const char*>(data);
  while (len > 0) {
    ssize_t n = write(fd, p, len);
    if (n <= 0) return;
    p += n;
    len -= static_cast<size_t>(n);
  }
}

bool read_all(int fd, void* data, size_t len) {
  char* p = static_cast<char*>(data);
  while (len > 0) {
    ssize_t n = read(fd, p, len);
    if (n <= 0) return false;
    p += n;
    len -= static_cast<size_t>(n);
  }
  return true;
}

std::string read_text_file(const char* path, size_t limit) {
  std::string out;
  int file = open(path, O_RDONLY | O_CLOEXEC);
  if (file < 0) return out;
  char buffer[4096];
  ssize_t n;
  while ((n = read(file, buffer, sizeof(buffer))) > 0) {
    out.append(buffer, static_cast<size_t>(n));
    if (out.size() >= limit) break;
  }
  close(file);
  return out;
}

void companion(int fd) {
  char request = 0;
  if (read(fd, &request, 1) != 1) {
    close(fd);
    return;
  }
  std::string data = read_text_file(kConfigPath, 64 * 1024);
  // 名单模式下把包名一并下发：应用进程读不到 /data/adb，只能靠 companion 代读。
  if (data.find("IDENTITY_SCOPE=targets") != std::string::npos) {
    const std::string list = read_text_file(kTargetsPath, 256 * 1024);
    size_t pos = 0;
    int count = 0;
    while (pos < list.size() && count < 500) {
      size_t end = list.find('\n', pos);
      std::string pkg = trim(list.substr(pos, end == std::string::npos ? std::string::npos : end - pos));
      if (!pkg.empty()) {
        data += "target.";
        data += pkg;
        data += "=1\n";
        count++;
      }
      if (end == std::string::npos) break;
      pos = end + 1;
    }
  }
  // 按应用的身份配置：profiles/<包名>.prop 摊平成 profile.<包名>.<KEY>=<VALUE>。
  if (DIR* dir = opendir(kProfilesDir)) {
    int files = 0;
    while (struct dirent* ent = readdir(dir)) {
      if (files++ > 64) break;
      std::string name = ent->d_name;
      if (name.size() < 6 || name.compare(name.size() - 5, 5, ".prop") != 0) continue;
      const std::string pkg = name.substr(0, name.size() - 5);
      const std::string body = read_text_file((std::string(kProfilesDir) + "/" + name).c_str(), 16 * 1024);
      size_t pos = 0;
      while (pos < body.size()) {
        size_t end = body.find('\n', pos);
        std::string line = trim(body.substr(pos, end == std::string::npos ? std::string::npos : end - pos));
        if (!line.empty() && line[0] != '#') {
          size_t eq = line.find('=');
          if (eq != std::string::npos) {
            data += "profile.";
            data += pkg;
            data += ".";
            data += trim(line.substr(0, eq));
            data += "=";
            data += trim(line.substr(eq + 1));
            data += "\n";
          }
        }
        if (end == std::string::npos) break;
        pos = end + 1;
      }
    }
    closedir(dir);
  }
  uint32_t length = static_cast<uint32_t>(data.size());
  write_all(fd, &length, sizeof(length));
  if (length) write_all(fd, data.data(), length);
  close(fd);
}

bool load_config(zygisk::Api* api, Config* config) {
  int fd = api->connectCompanion();
  if (fd < 0) return false;
  char request = 'C';
  write_all(fd, &request, 1);
  uint32_t length = 0;
  if (!read_all(fd, &length, sizeof(length)) || length == 0 || length > (1u << 20)) {
    close(fd);
    return false;
  }
  std::string data(length, '\0');
  bool ok = read_all(fd, data.data(), length);
  close(fd);
  if (!ok) return false;
  config->parse(data);
  return !config->values.empty();
}

std::string jstring_to_string(JNIEnv* env, jstring value) {
  if (!value) return {};
  const char* chars = env->GetStringUTFChars(value, nullptr);
  std::string result = chars ? chars : "";
  if (chars) env->ReleaseStringUTFChars(value, chars);
  return result;
}

void set_string_field(JNIEnv* env, jclass clazz, const char* name, const std::string& value) {
  if (!clazz || value.empty()) return;
  jfieldID field = env->GetStaticFieldID(clazz, name, "Ljava/lang/String;");
  if (!field) {
    env->ExceptionClear();
    return;
  }
  jstring string = env->NewStringUTF(value.c_str());
  if (!string) {
    env->ExceptionClear();
    return;
  }
  env->SetStaticObjectField(clazz, field, string);
  env->DeleteLocalRef(string);
  if (env->ExceptionCheck()) env->ExceptionClear();
}

// PIFork 的 spoofVendingFinger 语义：只把商店进程看到的 Build.FINGERPRINT 换成配置里的
// 指纹，不碰其它 Build 字段（spoofVendingBuild 是整套换）。两者可独立开关。
void spoof_vending_fingerprint(JNIEnv* env, const Config& cfg) {
  jclass build = env->FindClass("android/os/Build");
  if (!build) {
    env->ExceptionClear();
    return;
  }
  set_string_field(env, build, "FINGERPRINT", cfg.get("FINGERPRINT"));
  env->DeleteLocalRef(build);
}

void spoof_build(JNIEnv* env, const Config& cfg) {
  jclass build = env->FindClass("android/os/Build");
  if (!build) {
    env->ExceptionClear();
    return;
  }
  const std::pair<const char*, const char*> fields[] = {
      {"BRAND", "BRAND"},         {"DEVICE", "DEVICE"},
      {"MANUFACTURER", "MANUFACTURER"}, {"MODEL", "MODEL"},
      {"PRODUCT", "PRODUCT"},     {"FINGERPRINT", "FINGERPRINT"},
      {"ID", "ID"},               {"INCREMENTAL", "INCREMENTAL"},
      {"TYPE", "TYPE"},           {"TAGS", "TAGS"},
  };
  for (const auto& [field, key] : fields) set_string_field(env, build, field, cfg.get(key));
  // Build.DISPLAY 由 ro.build.display.id 派生，不跟 FINGERPRINT 的 build id 对齐就会被
  // 一致性检测抓到「ro.build.display.id <> Build.DISPLAY」。
  set_string_field(env, build, "DISPLAY", cfg.get("ID"));
  env->DeleteLocalRef(build);

  jclass version = env->FindClass("android/os/Build$VERSION");
  if (!version) {
    env->ExceptionClear();
    return;
  }
  set_string_field(env, version, "RELEASE", cfg.get("RELEASE"));
  set_string_field(env, version, "INCREMENTAL", cfg.get("INCREMENTAL"));
  set_string_field(env, version, "SECURITY_PATCH", cfg.get("SECURITY_PATCH"));
  env->DeleteLocalRef(version);
}

// 属性区虚拟化：把 /dev/__properties__ 的共享映射换成"文件背的私有映射"
// （MAP_PRIVATE on the real fd），而不是匿名映射——匿名映射会在 /proc/self/maps
// 里留下一个本该是属性文件的洞，DroidGuard 扫 maps 即可识破。机制移植自 PIF
// property_virtualizer.cpp：warm-up 先逼 bionic 打开所有惰性区 → 快照 maps →
// 校验 dev/inode → 私有重映射 → serial dirty/futex 协议写值 → 复核 maps 身份，
// 任何一步失败都回滚到原映射，绝不把进程留在半补丁状态。
constexpr uint32_t kPropertyAreaMagic = 0x504f5250;
constexpr const char* kPropertyDirectory = "/dev/__properties__/";

struct PropertyAreaHeader {
  uint32_t bytesUsed;
  uint32_t serial;
  uint32_t magic;
  uint32_t version;
  uint32_t reserved[28];
};
static_assert(sizeof(PropertyAreaHeader) == 128);

// bionic prop_info 的前 96B（serial + 92B 内联值）；serial 用裸 uint32_t 以便 __atomic / futex。
struct InlinePropertyInfo {
  uint32_t serial;
  char value[PROP_VALUE_MAX];
};
static_assert(sizeof(InlinePropertyInfo) == 96);

struct Mapping {
  uintptr_t start = 0;
  uintptr_t end = 0;
  int prot = 0;
  std::string path;
  unsigned devMajor = 0;
  unsigned devMinor = 0;
  uint64_t inode = 0;
  char permLetter = 's';
  int fd = -1;
  bool replaced = false;
};

struct Patch {
  Mapping* mapping = nullptr;
  uintptr_t offset = 0;
  std::string name;
  std::string value;
  bool wasLong = false;
  uintptr_t longOffset = 0;
  size_t longLen = 0;
};

struct MapsLine {
  uintptr_t start = 0;
  uintptr_t end = 0;
  uint64_t offset = 0;
  uint64_t inode = 0;
  char permissions[5] = {};
  unsigned devMajor = 0;
  unsigned devMinor = 0;
  std::string path;
};

bool parseMapsLine(const char* line, MapsLine& out) {
  unsigned long start = 0, end = 0;
  unsigned long long offset = 0, inode = 0;
  char permissions[5] = {};
  char device[32] = {};
  char path[256] = {};
  if (sscanf(line, "%lx-%lx %4s %llx %31s %llu %255[^\n]", &start, &end, permissions, &offset,
             device, &inode, path) != 7) {
    return false;
  }
  std::string pathname(path);
  const size_t first = pathname.find_first_not_of(' ');
  if (first == std::string::npos) return false;
  pathname.erase(0, first);
  unsigned devMajor = 0, devMinor = 0;
  if (sscanf(device, "%x:%x", &devMajor, &devMinor) != 2) return false;
  out.start = start;
  out.end = end;
  out.offset = offset;
  out.inode = inode;
  std::memcpy(out.permissions, permissions, sizeof(out.permissions));
  out.devMajor = devMajor;
  out.devMinor = devMinor;
  out.path = std::move(pathname);
  return true;
}

int protFromPermissions(const char* permissions) {
  int prot = 0;
  if (permissions[0] == 'r') prot |= PROT_READ;
  if (permissions[1] == 'w') prot |= PROT_WRITE;
  if (permissions[2] == 'x') prot |= PROT_EXEC;
  return prot;
}

bool parseMappings(std::vector<Mapping>& mappings) {
  FILE* maps = fopen("/proc/self/maps", "r");
  if (!maps) return false;
  char line[512];
  while (fgets(line, sizeof(line), maps)) {
    MapsLine entry = {};
    if (!parseMapsLine(line, entry) || entry.path.rfind(kPropertyDirectory, 0) != 0) continue;
    const int prot = protFromPermissions(entry.permissions);
    if ((prot & PROT_READ) == 0 || entry.start >= entry.end || entry.offset != 0) continue;
    auto* header = reinterpret_cast<const PropertyAreaHeader*>(entry.start);
    const size_t length = entry.end - entry.start;
    if (length < sizeof(*header) || header->magic != kPropertyAreaMagic ||
        header->bytesUsed < sizeof(*header) || header->bytesUsed > length) {
      continue;
    }
    Mapping m;
    m.start = entry.start;
    m.end = entry.end;
    m.prot = prot;
    m.path = std::move(entry.path);
    m.devMajor = entry.devMajor;
    m.devMinor = entry.devMinor;
    m.inode = entry.inode;
    m.permLetter = entry.permissions[3];
    mappings.push_back(std::move(m));
  }
  fclose(maps);
  return !mappings.empty();
}

Mapping* mappingFor(std::vector<Mapping>& mappings, const prop_info* info) {
  const uintptr_t address = reinterpret_cast<uintptr_t>(info);
  for (auto& m : mappings) {
    if (address >= m.start && address + sizeof(InlinePropertyInfo) <= m.end) return &m;
  }
  return nullptr;
}

bool preflightOpen(Mapping& m) {
  m.fd = open(m.path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (m.fd < 0) {
    LOGW("prop-virt: cannot open %s: %s", m.path.c_str(), strerror(errno));
    return false;
  }
  struct stat st = {};
  if (fstat(m.fd, &st) != 0) return false;
  if (major(st.st_dev) != m.devMajor || minor(st.st_dev) != m.devMinor ||
      static_cast<uint64_t>(st.st_ino) != m.inode) {
    LOGW("prop-virt: %s identity mismatch", m.path.c_str());
    return false;
  }
  PropertyAreaHeader header = {};
  const size_t length = m.end - m.start;
  const ssize_t rd = pread(m.fd, &header, sizeof(header), 0);
  if (rd != static_cast<ssize_t>(sizeof(header)) || header.magic != kPropertyAreaMagic ||
      header.bytesUsed < sizeof(header) || header.bytesUsed > length) {
    return false;
  }
  return true;
}

bool remapPrivate(Mapping& m) {
  const size_t length = m.end - m.start;
  m.replaced = true;
  void* remapped = mmap(reinterpret_cast<void*>(m.start), length, PROT_READ | PROT_WRITE,
                        MAP_FIXED | MAP_PRIVATE, m.fd, 0);
  if (remapped == MAP_FAILED) {
    LOGW("prop-virt: private remap failed for %s: %s", m.path.c_str(), strerror(errno));
    return false;
  }
  return true;
}

bool applyOverride(const Mapping& m, const Patch& p) {
  const size_t length = m.end - m.start;
  if (p.offset + sizeof(InlinePropertyInfo) > length) return false;
  auto* info = reinterpret_cast<InlinePropertyInfo*>(m.start + p.offset);
  // 长值降级为内联时，把旧长值残留清零，否则原字符串仍可在区内存里被取证读出。
  if (p.wasLong) {
    const size_t residueStart = p.offset + p.longOffset;
    if (residueStart < p.offset || p.longLen >= length || residueStart + p.longLen + 1 > length) {
      return false;
    }
    memset(reinterpret_cast<void*>(m.start + residueStart), 0, p.longLen + 1);
  }
  const uint32_t len = static_cast<uint32_t>(p.value.size());
  const uint32_t oldSerial = __atomic_load_n(&info->serial, __ATOMIC_RELAXED);
  const uint32_t serialDirty = oldSerial | 1U;
  __atomic_store_n(&info->serial, serialDirty, __ATOMIC_RELAXED);
  memset(info->value, 0, sizeof(info->value));
  memcpy(info->value, p.value.c_str(), len + 1);
  __atomic_thread_fence(__ATOMIC_RELEASE);
  constexpr uint32_t kCounterMask = 0x00ffffffU & ~kLongFlag;
  const uint32_t lenFlags = (len << 24) & 0xff000000U;
  const uint32_t visible = lenFlags | ((serialDirty + 1U) & kCounterMask);
  __atomic_store_n(&info->serial, visible, __ATOMIC_RELAXED);
  syscall(SYS_futex, &info->serial, FUTEX_WAKE, INT_MAX, nullptr, nullptr, 0);
  __atomic_thread_fence(__ATOMIC_RELEASE);
  const uint32_t hidden = lenFlags | ((serialDirty & ~1U) & kCounterMask);
  __atomic_store_n(&info->serial, hidden, __ATOMIC_RELAXED);
  return true;
}

bool verifyMappingsIdentity(const std::vector<Mapping*>& affected) {
  FILE* maps = fopen("/proc/self/maps", "r");
  if (!maps) return false;
  std::vector<Mapping*> pending = affected;
  bool ok = true;
  char line[512];
  while (!pending.empty() && fgets(line, sizeof(line), maps)) {
    MapsLine entry = {};
    if (!parseMapsLine(line, entry)) continue;
    auto it = std::find_if(pending.begin(), pending.end(),
                           [&](const Mapping* m) { return m->start == entry.start; });
    if (it == pending.end()) continue;
    const Mapping& m = **it;
    pending.erase(it);
    const char access[4] = {
        (m.prot & PROT_READ) != 0 ? 'r' : '-',
        (m.prot & PROT_WRITE) != 0 ? 'w' : '-',
        (m.prot & PROT_EXEC) != 0 ? 'x' : '-',
        '\0',
    };
    const bool match = entry.end == m.end && entry.offset == 0 && entry.devMajor == m.devMajor &&
                       entry.devMinor == m.devMinor && entry.inode == m.inode &&
                       entry.path == m.path && entry.permissions[3] == 'p' &&
                       strncmp(entry.permissions, access, 3) == 0;
    if (!match) {
      LOGW("prop-virt: maps identity check failed for %s", m.path.c_str());
      ok = false;
    }
  }
  fclose(maps);
  if (!pending.empty()) ok = false;
  return ok;
}

void rollback(std::vector<Mapping>& mappings) {
  for (auto& m : mappings) {
    if (!m.replaced || m.fd < 0) continue;
    const int flags = MAP_FIXED | (m.permLetter == 's' ? MAP_SHARED : MAP_PRIVATE);
    void* restored = mmap(reinterpret_cast<void*>(m.start), m.end - m.start, m.prot, flags, m.fd, 0);
    if (restored != MAP_FAILED) m.replaced = false;
  }
}

void cleanupMappings(std::vector<Mapping>& mappings) {
  for (auto& m : mappings) {
    if (m.fd >= 0) {
      close(m.fd);
      m.fd = -1;
    }
  }
}

void apply_properties(const Config& cfg) {
  std::vector<std::pair<std::string, std::string>> overrides;
  auto add = [&](const char* name, const std::string& value) {
    if (!value.empty() && value.size() < PROP_VALUE_MAX) overrides.emplace_back(name, value);
  };
  add("init.svc.adbd", "stopped");
  add("sys.usb.state", "mtp");
  add("ro.build.fingerprint", cfg.get("FINGERPRINT"));
  add("ro.build.id", cfg.get("ID"));
  add("ro.build.display.id", cfg.get("ID"));
  add("ro.build.version.incremental", cfg.get("INCREMENTAL"));
  add("ro.build.version.release", cfg.get("RELEASE"));
  add("ro.build.type", cfg.get("TYPE"));
  add("ro.build.tags", cfg.get("TAGS"));
  add("ro.product.device", cfg.get("DEVICE"));
  add("ro.product.name", cfg.get("PRODUCT"));
  add("ro.product.brand", cfg.get("BRAND"));
  add("ro.product.model", cfg.get("MODEL"));
  add("ro.product.manufacturer", cfg.get("MANUFACTURER"));
  add("ro.build.version.security_patch", cfg.get("SECURITY_PATCH"));
  add("ro.board.first_api_level", cfg.get("DEVICE_INITIAL_SDK_INT"));
  add("ro.product.first_api_level", cfg.get("DEVICE_INITIAL_SDK_INT"));

  const std::string extra = cfg.get("PROP_OVERRIDES");
  size_t pos = 0;
  while (pos < extra.size()) {
    size_t comma = extra.find(',', pos);
    std::string item = extra.substr(pos, comma == std::string::npos ? std::string::npos : comma - pos);
    size_t eq = item.find('=');
    if (eq != std::string::npos) {
      add(trim(item.substr(0, eq)).c_str(), trim(item.substr(eq + 1)));
    }
    if (comma == std::string::npos) break;
    pos = comma + 1;
  }
  if (overrides.empty()) return;

  // bionic 惰性打开属性区：先 warm-up 逼所有可访问区打开，再快照 maps，
  // 否则首次枚举时才打开的区不在 maps 里，那些属性会静默漏补丁。
  __system_property_foreach([](const prop_info*, void*) {}, nullptr);

  std::vector<Mapping> mappings;
  if (!parseMappings(mappings)) {
    LOGW("prop-virt: no valid property areas");
    return;
  }

  std::vector<Patch> patches;
  for (const auto& [name, value] : overrides) {
    if (value.size() >= PROP_VALUE_MAX) continue;
    const prop_info* info = __system_property_find(name.c_str());
    if (!info) continue;
    Mapping* m = mappingFor(mappings, info);
    if (!m) {
      LOGW("prop-virt: %s has no owning area", name.c_str());
      continue;
    }
    Patch p;
    p.mapping = m;
    p.offset = reinterpret_cast<uintptr_t>(info) - m->start;
    p.name = name;
    p.value = value;
    struct LongCtx {
      Patch* p;
      const prop_info* info;
    } ctx{&p, info};
    __system_property_read_callback(
        info,
        [](void* cookie, const char*, const char* val, uint32_t serial) {
          auto* c = static_cast<LongCtx*>(cookie);
          if ((serial & kLongFlag) != 0) {
            const uintptr_t infoAddr = reinterpret_cast<uintptr_t>(c->info);
            const uintptr_t valueAddr = reinterpret_cast<uintptr_t>(val);
            if (valueAddr >= infoAddr + sizeof(InlinePropertyInfo)) {
              c->p->wasLong = true;
              c->p->longOffset = valueAddr - infoAddr;
              c->p->longLen = strlen(val);
            }
          }
        },
        &ctx);
    patches.push_back(std::move(p));
  }
  if (patches.empty()) {
    LOGW("prop-virt: no overrides resolved to an area");
    return;
  }

  std::vector<Mapping*> affected;
  for (const auto& p : patches) {
    if (std::find(affected.begin(), affected.end(), p.mapping) == affected.end()) {
      affected.push_back(p.mapping);
    }
  }

  for (Mapping* m : affected) {
    if (!preflightOpen(*m)) {
      cleanupMappings(mappings);
      return;
    }
  }
  for (Mapping* m : affected) {
    if (!remapPrivate(*m)) {
      rollback(mappings);
      cleanupMappings(mappings);
      return;
    }
  }
  for (const auto& p : patches) {
    if (!applyOverride(*p.mapping, p)) {
      LOGW("prop-virt: cannot patch %s", p.name.c_str());
      rollback(mappings);
      cleanupMappings(mappings);
      return;
    }
  }
  for (Mapping* m : affected) {
    if (mprotect(reinterpret_cast<void*>(m->start), m->end - m->start, m->prot) != 0) {
      rollback(mappings);
      cleanupMappings(mappings);
      return;
    }
  }
  for (const auto& p : patches) {
    char check[PROP_VALUE_MAX] = {};
    __system_property_get(p.name.c_str(), check);
    if (p.value != check) {
      LOGW("prop-virt: verify failed for %s (still %s)", p.name.c_str(), check);
      rollback(mappings);
      cleanupMappings(mappings);
      return;
    }
  }
  if (!verifyMappingsIdentity(affected)) {
    rollback(mappings);
    cleanupMappings(mappings);
    return;
  }
  cleanupMappings(mappings);

  LOGI("identity: brand=%s model=%s manufacturer=%s release=%s first_api=%s",
       cfg.get("BRAND").c_str(), cfg.get("MODEL").c_str(), cfg.get("MANUFACTURER").c_str(),
       cfg.get("RELEASE").c_str(), cfg.get("DEVICE_INITIAL_SDK_INT").c_str());
  LOGI("prop-virt: patched %zu props across %zu areas (file-backed private remap)", patches.size(),
       affected.size());
}

// libbinder 里 Parcel 的访问器，全部是导出符号（llvm-readelf --dyn-syms 验过）。
// setDataPosition 在有的版本上是 const、有的不是，两个名字都试。
// 放在类外面：放在类里时 clang 会因为在类内定义默认成员初始化器而报
// "default member initializer needed within definition of enclosing class"。
struct ParcelApi {
  const uint8_t* (*data)(const void*) = nullptr;
  size_t (*data_size)(const void*) = nullptr;
  size_t (*objects_count)(const void*) = nullptr;
  int32_t (*set_data)(void*, const uint8_t*, size_t) = nullptr;
  void (*set_position)(void*, size_t) = nullptr;

  bool ok() const {
    return data && data_size && objects_count && set_data && set_position;
  }
};

class KeyLensIdentity : public zygisk::ModuleBase {
 public:
  void onLoad(zygisk::Api* api, JNIEnv* env) override {
    api_ = api;
    env_ = env;
  }

  // ---- spoofSignature：inline hook BpBinder::transact ---------------------
  // 应用查 PackageManager（IPackageManager.getPackageInfo 等）最终走
  // android::BpBinder::transact。这个符号在 libbinder.so 里是导出的，但它走
  // vtable、被 blr 调用，zygisk 的 PLT hook 抓不到，只能在函数开头打补丁：
  //   bti c / ldr x16,#8 / br x16 / <trampoline>
  // 原开头 20 字节搬进 trampoline，补 `ldr x16,#8; br x16; <target+20>` 跳回。
  //
  // 拦到 transact 之后、原函数返回之后再看回包：如果是 com.android.vending 的
  // PackageInfo，就把里面的签名证书换成 Play 商店的官方证书（逻辑在
  // sig_spoof.cpp，有主机单元测试）。改写走 Parcel::setData，等于把
  // IPCThreadState 的 mIn 缓冲换成我们自己的堆缓冲，所以必须在 orig 返回后做。
#define KL_BTI_C 0xD503245Fu
#define KL_LDR_X16_8 0x58000050u
#define KL_BR_X16 0xD61F0200u

  static inline bool g_sig_hooked = false;
  static inline int g_sig_patched = 0;
  static inline bool g_sig_verified = false;
  static inline ParcelApi g_parcel;
  static inline int (*g_sig_orig)(void*, uint32_t, const void*, void*,
                                  uint32_t) = nullptr;

  static int SigTransact(void* thiz, uint32_t code, const void* data,
                         void* reply, uint32_t flags) {
    const int rc = g_sig_orig(thiz, code, data, reply, flags);
    if (rc == 0 && reply != nullptr && g_parcel.ok()) PatchReply(reply);
    return rc;
  }

  // 回包里没有 fd/binder 对象时才敢整块替换：对象表里存的是数据区偏移，长度变了
  // 就会错位。PackageInfo 只有基本类型与字符串，正常都满足这一条。
  static void PatchReply(void* reply) {
    if (g_parcel.objects_count(reply) != 0) return;
    const size_t size = g_parcel.data_size(reply);
    if (size < 16 || size > (8u << 20)) return;
    const uint8_t* buf = g_parcel.data(reply);
    if (buf == nullptr) return;

    static const keylens::GenuineCerts genuine = {
        keylens::kPlayStoreSigner, keylens::kPlayStoreSignerLen,
        keylens::kPlayStoreLegacySigner, keylens::kPlayStoreLegacySignerLen};
    std::vector<uint8_t> patched;
    keylens::SigSpoofStats stats;
    if (!keylens::PatchPackageInfoCerts(buf, size, genuine, &patched, &stats)) {
      // 不是商店的 PackageInfo、没有证书、或者本来就是官方证书（绝大多数回包）。
      if (stats.matched && stats.certs_seen > 0 && !g_sig_verified) {
        // 本机是原版商店：内容本来就不用改，但拿同样的字节走一遍 setData 往返，
        // 证明这块缓冲改写之后调用方还能正常读（自检只做一次）。
        g_sig_verified = true;
        std::vector<uint8_t> same(buf, buf + size);
        if (g_parcel.set_data(reply, same.data(), same.size()) == 0) {
          g_parcel.set_position(reply, 0);
          const uint8_t* check = g_parcel.data(reply);
          const size_t check_size = g_parcel.data_size(reply);
          const bool ok = check != nullptr && check_size == same.size() &&
                          memcmp(check, same.data(), same.size()) == 0;
          LOGI("sig-spoof: genuine %s certs=%d kept=%d round-trip=%d",
               stats.package.c_str(), stats.certs_seen, stats.certs_kept, (int)ok);
        } else {
          LOGW("sig-spoof: setData round-trip failed");
        }
      }
      return;
    }

    if (g_parcel.set_data(reply, patched.data(), patched.size()) != 0) {
      LOGW("sig-spoof: setData failed (%zu bytes)", patched.size());
      return;
    }
    g_parcel.set_position(reply, 0);
    const uint8_t* check = g_parcel.data(reply);
    const size_t check_size = g_parcel.data_size(reply);
    const bool ok = check != nullptr && check_size == patched.size() &&
                    memcmp(check, patched.data(), patched.size()) == 0;
    ++g_sig_patched;
    LOGI("sig-spoof: %s certs=%d replaced=%d %zu->%zu verified=%d",
         stats.package.c_str(), stats.certs_seen, stats.certs_replaced,
         stats.in_size, stats.out_size, (int)ok);
  }

  // 搬指令时最怕 PC 相对指令：它的基准是「原来的地址」，搬走就算错。这里认
  // adr/adrp、b/bl、b.cond、cbz/cbnz、tbz/tbnz、ldr/ldrsw 字面量这几类。
  static bool IsPcRelative(uint32_t insn) {
    if ((insn & 0x1F000000u) == 0x10000000u) return true;  // adr / adrp
    if ((insn & 0x7C000000u) == 0x14000000u) return true;  // b / bl
    if ((insn & 0xFF000010u) == 0x54000000u) return true;  // b.cond
    if ((insn & 0x7E000000u) == 0x34000000u) return true;  // cbz / cbnz
    if ((insn & 0x7E000000u) == 0x36000000u) return true;  // tbz / tbnz
    if ((insn & 0x3B000000u) == 0x18000000u) return true;  // ldr (literal)
    if ((insn & 0x3B000000u) == 0x98000000u) return true;  // ldrsw (literal)
    return false;
  }

  // 把 target 开头 20 字节搬到一块可执行页，然后用 20 字节补丁跳到 replace。
  static bool InlineHook(void* target, void* replace, void** tramp) {
    const long page = sysconf(_SC_PAGESIZE);
    if (page <= 0) return false;
    const uint32_t* pro = reinterpret_cast<const uint32_t*>(target);
    for (int i = 0; i < 5; ++i) {
      if (IsPcRelative(pro[i])) {
        // 装不上就明说：宁可没有 spoofSignature，也不要商店进程崩在 binder 上。
        LOGW("sig-hook: prologue has PC-relative insn at +%d, refusing", i * 4);
        return false;
      }
    }
    uint8_t* page_start =
        reinterpret_cast<uint8_t*>(reinterpret_cast<uintptr_t>(target) &
                                   ~static_cast<uintptr_t>(page - 1));
    if (mprotect(page_start, static_cast<size_t>(page), PROT_READ | PROT_WRITE |
                                                             PROT_EXEC) != 0) {
      LOGW("sig-hook: mprotect site failed");
      return false;
    }
    uint8_t* tr = reinterpret_cast<uint8_t*>(
        mmap(nullptr, static_cast<size_t>(page), PROT_READ | PROT_WRITE | PROT_EXEC,
             MAP_PRIVATE | MAP_ANONYMOUS, -1, 0));
    if (tr == MAP_FAILED) return false;

    uint32_t* out = reinterpret_cast<uint32_t*>(tr);
    const uint32_t* in = reinterpret_cast<const uint32_t*>(target);
    out[0] = KL_BTI_C;
    for (int i = 0; i < 5; ++i) out[i + 1] = in[i];
    void* back = reinterpret_cast<uint8_t*>(target) + 20;
    out[6] = KL_LDR_X16_8;
    out[7] = KL_BR_X16;
    memcpy(&out[8], &back, sizeof(back));
    __builtin___clear_cache(reinterpret_cast<char*>(tr),
                            reinterpret_cast<char*>(tr) + 40);

    uint32_t patch[5] = {KL_BTI_C, KL_LDR_X16_8, KL_BR_X16, 0, 0};
    void* dest = replace;
    memcpy(&patch[3], &dest, sizeof(dest));
    memcpy(target, patch, sizeof(patch));
    __builtin___clear_cache(reinterpret_cast<char*>(target),
                            reinterpret_cast<char*>(target) + 20);
    *tramp = tr;
    return true;
  }

  static void* Sym(void* lib, const char* name, const char* alternate = nullptr) {
    void* sym = dlsym(lib, name);
    if (sym == nullptr && alternate != nullptr) sym = dlsym(lib, alternate);
    return sym;
  }

  static void ResolveParcelApi(void* lib) {
    if (g_parcel.ok()) return;
    g_parcel.data = reinterpret_cast<decltype(g_parcel.data)>(
        Sym(lib, "_ZNK7android6Parcel4dataEv"));
    g_parcel.data_size = reinterpret_cast<decltype(g_parcel.data_size)>(
        Sym(lib, "_ZNK7android6Parcel8dataSizeEv"));
    g_parcel.objects_count = reinterpret_cast<decltype(g_parcel.objects_count)>(
        Sym(lib, "_ZNK7android6Parcel12objectsCountEv"));
    g_parcel.set_data = reinterpret_cast<decltype(g_parcel.set_data)>(
        Sym(lib, "_ZN7android6Parcel7setDataEPKhm"));
    g_parcel.set_position = reinterpret_cast<decltype(g_parcel.set_position)>(
        Sym(lib, "_ZNK7android6Parcel15setDataPositionEm",
            "_ZN7android6Parcel15setDataPositionEm"));
    if (!g_parcel.ok()) {
      LOGW("sig-hook: Parcel accessors missing, spoofSignature disabled");
    }
  }

  static bool InstallSigHook(zygisk::Api* /*api*/, JNIEnv* /*env*/) {
    if (g_sig_hooked) return true;
    void* lib = dlopen("libbinder.so", RTLD_NOW);
    if (!lib) return false;
    void* target = dlsym(
        lib, "_ZN7android8BpBinder8transactEjRKNS_6ParcelEPS1_j");
    if (!target) {
      LOGW("sig-hook: BpBinder::transact not found");
      return false;
    }
    ResolveParcelApi(lib);
    void* tramp = nullptr;
    if (!InlineHook(target, reinterpret_cast<void*>(&SigTransact), &tramp)) {
      LOGW("sig-hook: inline hook failed");
      return false;
    }
    g_sig_orig = reinterpret_cast<decltype(g_sig_orig)>(tramp);
    g_sig_hooked = true;
    LOGI("sig-hook installed (BpBinder::transact, parcel=%d)", (int)g_parcel.ok());
    return true;
  }

  void preAppSpecialize(zygisk::AppSpecializeArgs* args) override {
    loaded_ = false;
    unstable_ = false;
    vending_ = false;
    config_ = {};
    if (!args) {
      api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
      return;
    }
    const std::string dir = jstring_to_string(env_, args->app_data_dir);
    const std::string name = jstring_to_string(env_, args->nice_name);
    (void)dir;
    if (name.empty()) {
      api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
      return;
    }
    unstable_ = name == "com.google.android.gms.unstable";
    vending_ = name == "com.android.vending";
    if (!load_config(api_, &config_)) {
      LOGW("identity config unavailable for %s", name.c_str());
      api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
      return;
    }
    // 默认只服务 Play DroidGuard 与 Play 商店；IDENTITY_SCOPE=targets 时扩到
    // 拦截名单里的包，=all 时扩到所有应用（代价是每个进程都要过一次 companion）。
    const bool broad = config_.scope != "play";
    // 进程名可能是 `包名:子进程`，名单与 profile 都按包名匹配。
    const std::string pkg = name.substr(0, name.find(':'));
    const bool has_profile = config_.profiles.count(pkg) > 0;
    active_ = config_.for_package(pkg);
    profiled_ = has_profile;
    const bool named =
        config_.targets.count(name) > 0 || config_.targets.count(pkg) > 0;
    const bool in_scope = unstable_ || vending_ || has_profile ||
                          active_.scope == "all" ||
                          (active_.scope == "targets" && named);
    // 签名伪装能脱离身份作用域单独铺开：SPOOF_SIG_SCOPE=all 的进程只装 binder
    // hook，Build / 属性 / 名单卸载一概不碰——否则会把机型伪装带进不该碰的应用。
    const bool sig_only = !in_scope && active_.sig_all;
    if (!in_scope && !sig_only) {
      LOGI("skip %s (scope=%s targets=%zu unstable=%d vending=%d)", name.c_str(),
           active_.scope.c_str(), config_.targets.size(), (int)unstable_, (int)vending_);
      api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
      return;
    }
    if (in_scope) {
      LOGI("scope hit %s (scope=%s targets=%zu profile=%d)", name.c_str(),
           active_.scope.c_str(), config_.targets.size(), (int)has_profile);
      api_->setOption(zygisk::FORCE_DENYLIST_UNMOUNT);
      loaded_ = true;
    } else {
      LOGI("sig-only hit %s (scope=%s)", name.c_str(), active_.scope.c_str());
    }
    if (active_.spoof_sig) InstallSigHook(api_, env_);
    if (in_scope && active_.spoof_props && (unstable_ || broad || has_profile)) {
      apply_properties(active_);
    }
  }

  void postAppSpecialize(const zygisk::AppSpecializeArgs*) override {
    if (!loaded_) return;
    const bool broad = active_.scope != "play" || profiled_;
    if (unstable_ && active_.spoof_build) {
      spoof_build(env_, active_);
      LOGI("Build spoofed for DroidGuard");
    } else if (vending_ && active_.spoof_vending_build) {
      spoof_build(env_, active_);
      LOGI("Build spoofed for Play Store");
    } else if (vending_ && active_.spoof_vending_finger) {
      // 只换指纹：spoofVendingBuild 没开时也能单独对齐商店看到的 FINGERPRINT。
      spoof_vending_fingerprint(env_, active_);
      LOGI("Vending FINGERPRINT spoofed");
    } else if (broad && active_.spoof_build) {
      spoof_build(env_, active_);
      LOGI("Build spoofed for scoped app");
    }
    // 给商店报一个更低的 SDK：Play 会用旧规则判定，DEVICE 更容易过。
    if (vending_ && active_.spoof_vending_sdk) {
      jclass version = env_->FindClass("android/os/Build$VERSION");
      if (version) {
        jfieldID field = env_->GetStaticFieldID(version, "SDK_INT", "I");
        if (field) {
          env_->SetStaticIntField(version, field, 32);
          LOGI("Vending SDK_INT spoofed to 32");
        }
        env_->DeleteLocalRef(version);
      }
      if (env_->ExceptionCheck()) env_->ExceptionClear();
    }
  }

 private:
  zygisk::Api* api_ = nullptr;
  JNIEnv* env_ = nullptr;
  Config config_;
  Config active_;
  bool loaded_ = false;
  bool unstable_ = false;
  bool vending_ = false;
  bool profiled_ = false;
};

}  // namespace

REGISTER_ZYGISK_MODULE(KeyLensIdentity)
REGISTER_ZYGISK_COMPANION(companion)
