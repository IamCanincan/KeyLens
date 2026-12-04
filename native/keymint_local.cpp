// Local IKeyMintDevice / IKeyMintOperation backed by the Rust software KeyMint.
//
// The AIDL Bn base classes do all parcel marshalling.  Here we only convert
// between AIDL key parameters and the flat C ABI, and decide per request
// whether to serve from the software TA or forward to the real HAL.

#include "keymint_local.h"

#include <aidl/android/hardware/security/keymint/AttestationKey.h>
#include <aidl/android/hardware/security/keymint/BeginResult.h>
#include <aidl/android/hardware/security/keymint/BnKeyMintDevice.h>
#include <aidl/android/hardware/security/keymint/BnKeyMintOperation.h>
#include <aidl/android/hardware/security/keymint/Certificate.h>
#include <aidl/android/hardware/security/keymint/ErrorCode.h>
#include <aidl/android/hardware/security/keymint/KeyCharacteristics.h>
#include <aidl/android/hardware/security/keymint/KeyCreationResult.h>
#include <aidl/android/hardware/security/keymint/KeyMintHardwareInfo.h>
#include <aidl/android/hardware/security/keymint/KeyParameter.h>
#include <aidl/android/hardware/security/keymint/KeyParameterValue.h>
#include <aidl/android/hardware/security/keymint/Tag.h>

#include <android/binder_auto_utils.h>
#include <android/binder_manager.h>
#include <android/log.h>

#include <fcntl.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>

#include <cctype>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <cstdio>
#include <atomic>
#include <algorithm>
#include <fstream>
#include <iterator>
#include <ctime>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

#include "keymint_local/attest_chain.h"
#include "keylens_km.h"

using namespace ::aidl::android::hardware::security::keymint;

#define TAG_LOG "KeyLensKeyMint"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG_LOG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, TAG_LOG, __VA_ARGS__)

namespace {

struct FfiParams {
  std::vector<KlParam> raw;
  std::vector<std::vector<uint8_t>> blobs;
  std::vector<std::pair<size_t, size_t>> blob_refs;  // (raw index, blob index)
};

void ToFfi(const std::vector<KeyParameter>& in, FfiParams* out) {
  for (const auto& p : in) {
    KlParam raw{};
    raw.tag = static_cast<int32_t>(p.tag);
    switch (p.value.getTag()) {
      case KeyParameterValue::Tag::boolValue:
        if (!p.value.get<KeyParameterValue::Tag::boolValue>()) continue;
        raw.kind = 0;
        raw.ival = 1;
        break;
      case KeyParameterValue::Tag::integer:
        raw.kind = 1;
        raw.ival = p.value.get<KeyParameterValue::Tag::integer>();
        break;
      case KeyParameterValue::Tag::longInteger:
        raw.kind = 2;
        raw.ival = p.value.get<KeyParameterValue::Tag::longInteger>();
        break;
      case KeyParameterValue::Tag::dateTime:
        raw.kind = 2;
        raw.ival = p.value.get<KeyParameterValue::Tag::dateTime>();
        break;
      case KeyParameterValue::Tag::blob: {
        raw.kind = 3;
        const auto& b = p.value.get<KeyParameterValue::Tag::blob>();
        out->blobs.push_back(b);
        out->blob_refs.emplace_back(out->raw.size(), out->blobs.size() - 1);
        break;
      }
      case KeyParameterValue::Tag::algorithm:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::algorithm>());
        break;
      case KeyParameterValue::Tag::blockMode:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::blockMode>());
        break;
      case KeyParameterValue::Tag::paddingMode:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::paddingMode>());
        break;
      case KeyParameterValue::Tag::digest:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::digest>());
        break;
      case KeyParameterValue::Tag::ecCurve:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::ecCurve>());
        break;
      case KeyParameterValue::Tag::origin:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::origin>());
        break;
      case KeyParameterValue::Tag::keyPurpose:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::keyPurpose>());
        break;
      case KeyParameterValue::Tag::hardwareAuthenticatorType:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(
            p.value.get<KeyParameterValue::Tag::hardwareAuthenticatorType>());
        break;
      case KeyParameterValue::Tag::securityLevel:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::securityLevel>());
        break;
      case KeyParameterValue::Tag::mlDsaVariant:
        raw.kind = 2;
        raw.ival = static_cast<int32_t>(p.value.get<KeyParameterValue::Tag::mlDsaVariant>());
        break;
      default:
        continue;
    }
    out->raw.push_back(raw);
  }
  for (const auto& [ri, bi] : out->blob_refs) {
    out->raw[ri].bytes = out->blobs[bi].data();
    out->raw[ri].len = out->blobs[bi].size();
  }
}

bool IsDateTag(int32_t tag) {
  switch (static_cast<Tag>(tag)) {
    case Tag::CERTIFICATE_NOT_BEFORE:
    case Tag::CERTIFICATE_NOT_AFTER:
    case Tag::CREATION_DATETIME:
    case Tag::ACTIVE_DATETIME:
    case Tag::ORIGINATION_EXPIRE_DATETIME:
    case Tag::USAGE_EXPIRE_DATETIME:
      return true;
    default:
      return false;
  }
}

KeyParameter FromFfi(const KlParam& raw) {  KeyParameter p;
  p.tag = static_cast<Tag>(raw.tag);
  const int64_t v = raw.ival;
  switch (static_cast<Tag>(raw.tag)) {
    case Tag::ALGORITHM:
      p.value.set<KeyParameterValue::Tag::algorithm>(static_cast<Algorithm>(v));
      return p;
    case Tag::BLOCK_MODE:
      p.value.set<KeyParameterValue::Tag::blockMode>(static_cast<BlockMode>(v));
      return p;
    case Tag::PADDING:
      p.value.set<KeyParameterValue::Tag::paddingMode>(static_cast<PaddingMode>(v));
      return p;
    case Tag::DIGEST:
      p.value.set<KeyParameterValue::Tag::digest>(static_cast<Digest>(v));
      return p;
    case Tag::EC_CURVE:
      p.value.set<KeyParameterValue::Tag::ecCurve>(static_cast<EcCurve>(v));
      return p;
    case Tag::ORIGIN:
      p.value.set<KeyParameterValue::Tag::origin>(static_cast<KeyOrigin>(v));
      return p;
    case Tag::PURPOSE:
      p.value.set<KeyParameterValue::Tag::keyPurpose>(static_cast<KeyPurpose>(v));
      return p;
    case Tag::USER_AUTH_TYPE:
      p.value.set<KeyParameterValue::Tag::hardwareAuthenticatorType>(
          static_cast<HardwareAuthenticatorType>(v));
      return p;
    case Tag::ML_DSA_VARIANT:
      p.value.set<KeyParameterValue::Tag::mlDsaVariant>(static_cast<MlDsaVariant>(v));
      return p;
    default:
      break;
  }
  if (IsDateTag(raw.tag)) {
    p.value.set<KeyParameterValue::Tag::dateTime>(v);
    return p;
  }
  if (raw.kind == 0) {
    p.value.set<KeyParameterValue::Tag::boolValue>(true);
  } else if (raw.kind == 3) {
    std::vector<uint8_t> b;
    if (raw.bytes && raw.len) b.assign(raw.bytes, raw.bytes + raw.len);
    p.value.set<KeyParameterValue::Tag::blob>(std::move(b));
  } else if (raw.tag == static_cast<int32_t>(Tag::USER_SECURE_ID) ||
             raw.tag == static_cast<int32_t>(Tag::RSA_PUBLIC_EXPONENT)) {
    p.value.set<KeyParameterValue::Tag::longInteger>(v);
  } else {
    p.value.set<KeyParameterValue::Tag::integer>(static_cast<int32_t>(v));
  }
  return p;
}

std::string KeyblobKey(const std::vector<uint8_t>& blob) {
  return std::string(reinterpret_cast<const char*>(blob.data()), blob.size());
}

// The reference TA's KeyCreationResult may not carry the authorization list;
// keystore2 stores what we return here and the framework later needs at least
// ALGORITHM to recover the key.  Derive a consistent set from the request and
// add the origin.
KeyCharacteristics BuildKeyCharacteristics(const std::vector<KeyParameter>& in,
                                           KeyOrigin origin) {
  KeyCharacteristics kc;
  kc.securityLevel = SecurityLevel::TRUSTED_ENVIRONMENT;
  bool has_origin = false;
  for (const auto& p : in) {
    switch (p.tag) {
      case Tag::CERTIFICATE_NOT_BEFORE:
      case Tag::CERTIFICATE_NOT_AFTER:
      case Tag::CERTIFICATE_SERIAL:
      case Tag::CERTIFICATE_SUBJECT:
      case Tag::ATTESTATION_CHALLENGE:
      case Tag::ATTESTATION_APPLICATION_ID:
      case Tag::CREATION_DATETIME:
      case Tag::RESET_SINCE_ID_ROTATION:
      case Tag::INCLUDE_UNIQUE_ID:
        continue;
      case Tag::ORIGIN:
        has_origin = true;
        break;
      default:
        break;
    }
    kc.authorizations.push_back(p);
  }
  if (!has_origin) {
    KeyParameter o;
    o.tag = Tag::ORIGIN;
    o.value.set<KeyParameterValue::Tag::origin>(origin);
    kc.authorizations.push_back(std::move(o));
  }
  return kc;
}

struct CreationSink {
  std::vector<uint8_t> keyblob;
  std::vector<std::vector<uint8_t>> certs;
  std::map<int32_t, std::vector<KeyParameter>> chars;

  void Fill(KeyCreationResult* out) const {
    out->keyBlob = keyblob;
    out->certificateChain.clear();
    for (const auto& b : certs) {
      Certificate c;
      c.encodedCertificate = b;
      out->certificateChain.push_back(std::move(c));
    }
    out->keyCharacteristics.clear();
    for (const auto& [level, params] : chars) {
      KeyCharacteristics kc;
      kc.securityLevel = static_cast<SecurityLevel>(level);
      kc.authorizations = params;
      out->keyCharacteristics.push_back(std::move(kc));
    }
  }
};

void OnKeyblob(void* ctx, const uint8_t* b, size_t n) {
  auto* sink = static_cast<CreationSink*>(ctx);
  sink->keyblob.assign(b, b + n);
}
void OnCert(void* ctx, const uint8_t* b, size_t n) {
  auto* sink = static_cast<CreationSink*>(ctx);
  sink->certs.emplace_back(b, b + n);
}
void OnParam(void* ctx, int32_t level, const KlParam* p) {
  auto* sink = static_cast<CreationSink*>(ctx);
  sink->chars[level].push_back(FromFfi(*p));
}

struct BeginSink {
  int64_t op_handle = 0;
  int64_t challenge = 0;
  std::vector<KeyParameter> params;
};

void OnBegin(void* ctx, int64_t op_handle, int64_t challenge) {
  auto* sink = static_cast<BeginSink*>(ctx);
  sink->op_handle = op_handle;
  sink->challenge = challenge;
}
void OnBeginParam(void* ctx, int32_t /*level*/, const KlParam* p) {
  auto* sink = static_cast<BeginSink*>(ctx);
  sink->params.push_back(FromFfi(*p));
}

ndk::ScopedAStatus ErrorStatus(int rc) {
  int32_t code = static_cast<int32_t>(ErrorCode::UNKNOWN_ERROR);
  if (rc == 3) {
    int32_t ta = kl_km_last_error();
    if (ta != 0) code = ta;
  } else if (rc == 2) {
    code = static_cast<int32_t>(ErrorCode::INVALID_ARGUMENT);
  }
  return ndk::ScopedAStatus::fromServiceSpecificError(code);
}

struct ForwardingGuard {
  ForwardingGuard() { keylens_set_forwarding(true); }
  ~ForwardingGuard() { keylens_set_forwarding(false); }
};

// ---- TEE 密钥转发 ----------------------------------------------------------
//
// 目标应用带 ATTESTATION_CHALLENGE 的 generateKey 先交给真 TEE：拿真实 TEE 的
// keyblob（后续 begin/finish 按 magic 自动回真 HAL），只把证书链换成 keybox 链。
// 任何一步失败都继续软件 TA 路径，行为与改动前完全一致。

constexpr const char* kKeymintDefault =
    "android.hardware.security.keymint.IKeyMintDevice/default";

// TEE 转发开关：文件存在才启用。没有它时行为与改动前完全一致（开关文件由
// core 写在 keystore 私有目录，hook 读不到 /data/adb）。每次只做一次 access。
constexpr const char* kTeeForwardFlag = "/data/misc/keystore/.kl-tee-forward";

bool TeeForwardEnabled() { return access(kTeeForwardFlag, F_OK) == 0; }

int64_t NowMs() {
  struct timespec ts {};
  clock_gettime(CLOCK_REALTIME, &ts);
  return static_cast<int64_t>(ts.tv_sec) * 1000 + ts.tv_nsec / 1000000;
}

// keybox 按 (路径, mtime) 缓存；解析失败 60 秒内不重试，避免每次出证都读 XML
// 并打日志。过期箱子一律当不可用：链里的 notAfter 取的就是 keybox 叶子。
std::mutex g_kb_mu;
std::string g_kb_path;
time_t g_kb_mtime = 0;
std::shared_ptr<const keylens::attest::Keybox> g_kb;
int64_t g_kb_retry_after = 0;

std::shared_ptr<const keylens::attest::Keybox> KeyboxFor(const std::string& path) {
  struct stat st {};
  const bool have = !path.empty() && stat(path.c_str(), &st) == 0;
  {
    std::lock_guard<std::mutex> lk(g_kb_mu);
    if (g_kb && have && path == g_kb_path && st.st_mtime == g_kb_mtime &&
        (g_kb->not_after_ms() == 0 || NowMs() < g_kb->not_after_ms())) {
      return g_kb;
    }
    if (NowMs() < g_kb_retry_after) return nullptr;
  }
  if (!have) return nullptr;
  std::string err;
  std::unique_ptr<keylens::attest::Keybox> kb =
      keylens::attest::Keybox::FromFile(path, &err);
  if (kb == nullptr) {
    std::lock_guard<std::mutex> lk(g_kb_mu);
    g_kb_retry_after = NowMs() + 60 * 1000;
    LOGW("tee-forward: keybox %s unusable (%s); software path", path.c_str(), err.c_str());
    return nullptr;
  }
  if (kb->not_after_ms() != 0 && NowMs() >= kb->not_after_ms()) {
    std::lock_guard<std::mutex> lk(g_kb_mu);
    g_kb_retry_after = NowMs() + 60 * 1000;
    LOGW("tee-forward: keybox %s expired at %lld; software path", path.c_str(),
         static_cast<long long>(kb->not_after_ms()));
    return nullptr;
  }
  std::lock_guard<std::mutex> lk(g_kb_mu);
  g_kb_path = path;
  g_kb_mtime = st.st_mtime;
  g_kb = std::shared_ptr<const keylens::attest::Keybox>(std::move(kb));
  LOGI("tee-forward: keybox loaded from %s", path.c_str());
  return g_kb;
}

// 调试用：把一条 DER 链按 PEM（每张一段 BEGIN/END CERTIFICATE，64 列换行）
// 落盘，便于在真机上用 openssl 逐张检查「换链前 / 换链后」到底长什么样。
// 写 /data/misc/keystore 在 HAL 域里很可能被 SELinux 拒绝；这里只做 best-effort，
// 失败记一条 LOGW 就返回，绝不影响出证。
std::string PemBlocksForChain(const std::vector<std::string>& chain) {
  static const char kB64[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string pem;
  for (const std::string& der : chain) {
    pem += "-----BEGIN CERTIFICATE-----\n";
    std::string line;
    line.reserve(64);
    for (size_t i = 0; i < der.size(); i += 3) {
      const unsigned b0 = static_cast<unsigned char>(der[i]);
      const unsigned b1 = i + 1 < der.size() ? static_cast<unsigned char>(der[i + 1]) : 0;
      const unsigned b2 = i + 2 < der.size() ? static_cast<unsigned char>(der[i + 2]) : 0;
      const unsigned v = (b0 << 16) | (b1 << 8) | b2;
      line.push_back(kB64[(v >> 18) & 0x3f]);
      line.push_back(kB64[(v >> 12) & 0x3f]);
      line.push_back(i + 1 < der.size() ? kB64[(v >> 6) & 0x3f] : '=');
      line.push_back(i + 2 < der.size() ? kB64[v & 0x3f] : '=');
      if (line.size() >= 64) {
        pem += line;
        pem += '\n';
        line.clear();
      }
    }
    if (!line.empty()) {
      pem += line;
      pem += '\n';
    }
    pem += "-----END CERTIFICATE-----\n";
  }
  return pem;
}

// kind 传 "" 得到 .kl-chain-<pid>.pem，传 "tee-" 得到 .kl-chain-tee-<pid>.pem。
// 先 unlink 再 O_TRUNC，保证不会把上一次更长的链留在文件尾部。
void DumpChainPem(const char* kind, const std::vector<std::string>& chain) {
  char path[128];
  int n = snprintf(path, sizeof(path), "/data/misc/keystore/.kl-chain-%s%u.pem", kind,
                   static_cast<unsigned>(getpid()));
  if (n <= 0 || static_cast<size_t>(n) >= sizeof(path) || chain.empty()) return;
  const std::string pem = PemBlocksForChain(chain);
  unlink(path);
  int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
  if (fd < 0) {
    LOGW("tee-forward: chain dump %s failed (open: %s)", path, strerror(errno));
    return;
  }
  size_t off = 0;
  while (off < pem.size()) {
    ssize_t w = write(fd, pem.data() + off, pem.size() - off);
    if (w <= 0) {
      LOGW("tee-forward: chain dump %s failed (write: %s)", path, strerror(errno));
      close(fd);
      return;
    }
    off += static_cast<size_t>(w);
  }
  close(fd);
  LOGI("tee-forward: chain dump %s (%zu certs, %zu B)", path, chain.size(), pem.size());
}

// TEE 返回的链 -> keybox 重签后的链。只要求非空且首张是 DER 证书：真 HAL 用
// 调用方提供的 attestation key 出证时通常只回叶子证书，不能拿长度当合规条件。
bool ChainToKeybox(const std::shared_ptr<const keylens::attest::Keybox>& kb,
                   const std::vector<Certificate>& tee_certs,
                   std::vector<std::string>* out) {
  if (tee_certs.empty()) {
    LOGW("tee-forward: TEE returned an empty certificate chain; software path");
    return false;
  }
  std::vector<std::string> chain;
  chain.reserve(tee_certs.size());
  for (size_t i = 0; i < tee_certs.size(); ++i) {
    const Certificate& c = tee_certs[i];
    if (c.encodedCertificate.size() < 4 || c.encodedCertificate[0] != 0x30) {
      LOGW("tee-forward: TEE cert[%zu] is not DER (%zu B, first=0x%02x); software path", i,
           c.encodedCertificate.size(),
           c.encodedCertificate.empty() ? 0 : c.encodedCertificate[0]);
      return false;
    }
    chain.emplace_back(reinterpret_cast<const char*>(c.encodedCertificate.data()),
                       c.encodedCertificate.size());
  }
  // 换链前：真 TEE 自己出的原始链（叶子通常由 TEE 的 attestation key 签发）。
  DumpChainPem("tee-", chain);
  std::string err;
  if (!kb->ReplaceChain(chain, out, &err)) {
    LOGW("tee-forward: ReplaceChain failed on %zu TEE certs (%s); software path", chain.size(),
         err.c_str());
    return false;
  }
  // 换链后：真正要交给 App 的 [新叶子, keybox leaf, ... root]。
  DumpChainPem("", *out);
  return true;
}

// 出证审计：只记 uid/pid/类型/证书数/密钥长度，不记密钥与 challenge。
// 文件超过 256 KiB 时滚动一份 .1，避免无限增长。
void AuditAttest(const char* kind, size_t certs, size_t keyblob) {
  constexpr const char* kPath = "/data/misc/keystore/.kl-attest.log";
  struct stat st {};
  if (stat(kPath, &st) == 0 && st.st_size > 256 * 1024) {
    rename(kPath, "/data/misc/keystore/.kl-attest.log.1");
  }
  int fd = open(kPath, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
  if (fd < 0) return;
  struct timespec ts {};
  clock_gettime(CLOCK_REALTIME, &ts);
  char line[192];
  int n = snprintf(line, sizeof(line), "%lld\t%u\t%d\t%s\t%zu\t%zu\n",
                   static_cast<long long>(ts.tv_sec), AIBinder_getCallingUid(),
                   AIBinder_getCallingPid(), kind, certs, keyblob);
  if (n > 0) {
    ssize_t w = write(fd, line, static_cast<size_t>(n));
    (void)w;
  }
  close(fd);
}

// AIDL 令牌对象 -> 扁平 C 结构。mac 指向的是调用方对象里的缓冲区，
// 只在本次 FFI 调用期间有效（同步调用，不需要拷贝）。
struct TokenRefs {
  KlAuthToken auth{};
  KlTimeStampToken ts{};
  bool has_auth = false;
  bool has_ts = false;
};

inline void fill_tokens(
    TokenRefs& out, const std::optional<HardwareAuthToken>& auth,
    const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>& ts) {
  if (auth) {
    out.auth.challenge = auth->challenge;
    out.auth.user_id = auth->userId;
    out.auth.authenticator_id = auth->authenticatorId;
    out.auth.authenticator_type = static_cast<int32_t>(auth->authenticatorType);
    out.auth.timestamp_ms = auth->timestamp.milliSeconds;
    out.auth.mac = auth->mac.data();
    out.auth.mac_len = auth->mac.size();
    out.has_auth = true;
  }
  if (ts) {
    out.ts.challenge = ts->challenge;
    out.ts.timestamp_ms = ts->timestamp.milliSeconds;
    out.ts.mac = ts->mac.data();
    out.ts.mac_len = ts->mac.size();
    out.has_ts = true;
  }
}

class KlOperation : public BnKeyMintOperation {
 public:
  KlOperation(void* ta, int64_t op_handle) : ta_(ta), op_handle_(op_handle) {}

  ndk::ScopedAStatus updateAad(
      const std::vector<uint8_t>& input,
      const std::optional<HardwareAuthToken>& authToken,
      const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>&
          timeStampToken) override {
    TokenRefs tok;
    fill_tokens(tok, authToken, timeStampToken);
    int rc = kl_km_update_aad(ta_, op_handle_, input.data(), input.size(),
                              tok.has_auth ? &tok.auth : nullptr,
                              tok.has_ts ? &tok.ts : nullptr);
    if (rc != 0) return ErrorStatus(rc);
    return ndk::ScopedAStatus::ok();
  }

  ndk::ScopedAStatus update(
      const std::vector<uint8_t>& input,
      const std::optional<HardwareAuthToken>& authToken,
      const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>&
          timeStampToken,
      std::vector<uint8_t>* out) override {
    if (out == nullptr || done_) return ErrorStatus(3);
    TokenRefs tok;
    fill_tokens(tok, authToken, timeStampToken);
    std::vector<uint8_t> result;
    auto cb = [](void* ctx, const uint8_t* b, size_t n) {
      static_cast<std::vector<uint8_t>*>(ctx)->assign(b, b + n);
    };
    int rc = kl_km_update(ta_, op_handle_, input.data(), input.size(),
                          tok.has_auth ? &tok.auth : nullptr,
                          tok.has_ts ? &tok.ts : nullptr, cb, &result);
    if (rc != 0) return ErrorStatus(rc);
    *out = std::move(result);
    return ndk::ScopedAStatus::ok();
  }

  ndk::ScopedAStatus finish(
      const std::optional<std::vector<uint8_t>>& input,
      const std::optional<std::vector<uint8_t>>& signature,
      const std::optional<HardwareAuthToken>& authToken,
      const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>&
          timestampToken,
      const std::optional<std::vector<uint8_t>>& confirmationToken,
      std::vector<uint8_t>* out) override {
    if (out == nullptr || done_) return ErrorStatus(3);
    const uint8_t* in_ptr = input ? input->data() : nullptr;
    size_t in_len = input ? input->size() : 0;
    const uint8_t* sig_ptr = signature ? signature->data() : nullptr;
    size_t sig_len = signature ? signature->size() : 0;
    const uint8_t* conf_ptr = confirmationToken ? confirmationToken->data() : nullptr;
    size_t conf_len = confirmationToken ? confirmationToken->size() : 0;
    TokenRefs tok;
    fill_tokens(tok, authToken, timestampToken);
    std::vector<uint8_t> result;
    auto cb = [](void* ctx, const uint8_t* b, size_t n) {
      static_cast<std::vector<uint8_t>*>(ctx)->assign(b, b + n);
    };
    int rc = kl_km_finish(ta_, op_handle_, in_ptr, in_len, sig_ptr, sig_len,
                          tok.has_auth ? &tok.auth : nullptr,
                          tok.has_ts ? &tok.ts : nullptr, conf_ptr, conf_len, cb, &result);
    if (rc != 0) return ErrorStatus(rc);
    done_ = true;
    *out = std::move(result);
    return ndk::ScopedAStatus::ok();
  }

  ndk::ScopedAStatus abort() override {
    if (!done_) {
      kl_km_abort(ta_, op_handle_);
      done_ = true;
    }
    return ndk::ScopedAStatus::ok();
  }

 private:
  void* ta_;
  int64_t op_handle_;
  bool done_ = false;
};

// 按 uid 选 keybox：`/data/adb/keylens/keybox-map` 每行 `<uid>\t<池内文件名>`。
// 命中且与当前 TA 用的箱子不同，就按池文件重开一个 TA（keyblob 与 KEK/KAK 都来自 seed，
// 换箱只换签名链，不动已存在的密钥）。文件不改就只 stat 一次。
// hook 跑在 keystore2 进程里（uid keystore），读不到 /data/adb，所以绑定表和
// 池文件的副本都放在 keystore 自己的私有目录里。
constexpr const char* kKeyboxMap = "/data/misc/keystore/.kl-keybox-map";
constexpr const char* kKeyboxPool = "/data/misc/keystore";
/// 默认 keybox（hook 侧 kKeyboxPath 同一文件；default_ta_ 就是用它建的）。
constexpr const char* kKeyboxDefault = "/data/misc/keystore/.kl-keybox.xml";
/// 证词 RootOfTrust 的取值文件；core 每次换 keybox/身份都会重写它。
constexpr const char* kRotPath = "/data/misc/keystore/.kl-rot";
/// 换身份/改补丁会重写这两个文件，TA 创建时读它们。
constexpr const char* kCfgStamps[] = {
  "/data/misc/keystore/.kl-hal-info",
  "/data/misc/keystore/.kl-attest-ids",
};
constexpr int kCfgStampCount = 2;
// authToken 校验策略（strict / relaxed）。core 的 `auth-token` 命令写这个文件；
// 这里只在进程启动时读一次，改完要重启 keystore2（或重启手机）才生效。
constexpr const char* kAuthMode = "/data/misc/keystore/.kl-auth-mode";
// 「设备已离开直启阶段」的标记。这个状态属于整机（一次开机只有一次），但注入层住在
// keystore2 进程里：keystore2 一重启，进程内的 bool 就丢了，而框架不会把 earlyBootEnded()
// 再调一遍。所以状态落到 keystore 私有目录：post-fs-data 清掉，boot late 与本进程的
// earlyBootEnded() 都写一次，KlDevice 构造时看到就重放。
constexpr const char* kEarlyBoot = "/data/misc/keystore/.kl-early-boot";
// 按调用者 uid 的补丁级别表：core 从 profiles/<包名>.prop 摊平成
//   # uid os_version os_patch vendor_patch boot_patch
//   default 170000 202611 20261101 20261101
//   10001 170000 202510 20251005 20251005
// 同样放 keystore 私有目录（hook 读不到 /data/adb）。每次出证前按 uid 推给 TA。
constexpr const char* kUidPatch = "/data/misc/keystore/.kl-uid-patch";

/// 把「已离开直启」落到标记文件。写失败只影响下次重启后的重放，不改当前行为。
void MarkEarlyBootEnded() {
  int fd = open(kEarlyBoot, O_WRONLY | O_CREAT | O_CLOEXEC, 0600);
  if (fd < 0) {
    LOGW("early boot: cannot write marker (%d)", errno);
    return;
  }
  const char msg[] = "ended\n";
  const ssize_t n = write(fd, msg, sizeof(msg) - 1);
  close(fd);
  if (n != static_cast<ssize_t>(sizeof(msg) - 1)) LOGW("early boot: marker write short (%zd)", n);
}

/// 标记存在 = 本次开机在更早的时候已经离开过直启阶段（早于这次 keystore2 启动）。
bool EarlyBootEndedOnDisk() { return access(kEarlyBoot, F_OK) == 0; }

/// 读一次策略文件并缓存：内容以 "relaxed" 开头就是 relaxed，其它一律 strict。
bool AuthRelaxed() {
  static std::atomic<int> cached{-1};
  int v = cached.load(std::memory_order_relaxed);
  if (v >= 0) return v == 1;
  v = 0;
  std::ifstream in(kAuthMode);
  std::string mode;
  if (in && (in >> mode) && mode.compare(0, 7, "relaxed") == 0) v = 1;
  cached.store(v, std::memory_order_relaxed);
  return v == 1;
}

std::mutex g_map_mu;
time_t g_map_mtime = 0;
/* 键有两种：uid（整数，整组生效）与包名（精确到应用）。包名那张表优先。 */
std::map<int32_t, std::string> g_map;
std::map<std::string, std::string> g_pkg_map;

std::map<int32_t, std::string> KeyboxMap() {
  std::lock_guard<std::mutex> lock(g_map_mu);
  struct stat st {};
  if (stat(kKeyboxMap, &st) != 0 || st.st_mtime == g_map_mtime) return g_map;
  g_map.clear();
  g_pkg_map.clear();
  std::ifstream in(kKeyboxMap);
  std::string line;
  while (std::getline(in, line)) {
    const size_t tab = line.find('\t');
    if (tab == std::string::npos) continue;
    std::string key = line.substr(0, tab);
    std::string name = line.substr(tab + 1);
    while (!name.empty() && (name.back() == '\r' || name.back() == ' ')) name.pop_back();
    while (!key.empty() && (key.back() == '\r' || key.back() == ' ')) key.pop_back();
    if (key.empty() || name.empty()) continue;
    const bool numeric = key.find_first_not_of("0123456789") == std::string::npos;
    if (numeric) {
      g_map[atoi(key.c_str())] = name;
    } else {
      g_pkg_map[key] = name;
    }
  }
  g_map_mtime = st.st_mtime;
  return g_map;
}

// Tag::EARLY_BOOT_ONLY 在授权列表里是 bool。AIDL 的 union 取值在 tag 不符时会抛，
// 所以先看 getTag() 再取，避免为一个「顺手查一下」的检查引入异常路径。
bool ParamBool(const std::vector<KeyParameter>& params, Tag tag) {
  for (const auto& p : params) {
    if (p.tag != tag) continue;
    if (p.value.getTag() != KeyParameterValue::Tag::boolValue) return false;
    return p.value.get<KeyParameterValue::Tag::boolValue>();
  }
  return false;
}

bool AnyLevelEarlyBootOnly(const std::vector<KeyCharacteristics>& chars) {
  for (const auto& kc : chars) {
    if (ParamBool(kc.authorizations, Tag::EARLY_BOOT_ONLY)) return true;
  }
  return false;
}

// 系统级密钥（vold 给每个用户建的 FBE storage key）必须留在真 TEE。它们的 blob 之后
// 要交给真 HAL 做 begin/finish，软件 TA 用不了；参数里还常带厂商扩展 tag（0x7000xxxx）。
// targets 里写 uid 0 是给 keystore_cli 自测用的，不能让系统级请求也落到 TA 上。
bool HasStorageKey(const std::vector<KeyParameter>& params) {
  for (const auto& p : params) {
    if (p.tag == Tag::STORAGE_KEY) return true;
  }
  return false;
}

// 错误码与 AIDL 的 ErrorCode.aidl 对齐（-73 EARLY_BOOT_ENDED，-26 KEY_USER_NOT_AUTHENTICATED）。
constexpr int kErrEarlyBootEnded = -73;

// 读 /proc/<pid>/cmdline 的第一个字符串（进程名）。isolated 进程的宿主 uid 没有算术
// 逆映射，只能从进程名反查；失败就返回 false，交给调用方决定放行还是拒绝。
bool ProcName(pid_t pid, std::string* out) {
  char path[64];
  snprintf(path, sizeof(path), "/proc/%d/cmdline", static_cast<int>(pid));
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  char buf[256];
  ssize_t n = read(fd, buf, sizeof(buf));
  close(fd);
  if (n <= 0) return false;
  const size_t len = strnlen(buf, static_cast<size_t>(n));
  if (len == 0) return false;
  out->assign(buf, len);
  return true;
}

// isolated 进程（appId 90000–99999，例如 WebView 的 sandboxed_process0）的名字形如
// "com.example.pkg:sandboxed_process0:…"；取 ':' 前那段当包名，用包目录的属主反查宿主
// uid。多用户/工作资料下先查 /data/user/<uid/100000>/<包名>，再回落 /data/data（= 用户
// 0）。两处都是真实目录（不是 /proc），stat 拿到的 st_uid 就是该用户的 app uid。
bool IsolatedHostUid(pid_t pid, uid_t caller, uid_t* host) {
  std::string name;
  if (!ProcName(pid, &name)) return false;
  const size_t colon = name.find(':');
  if (colon != std::string::npos) name.resize(colon);
  if (name.empty() || name.size() > 128 || name[0] == '.') return false;
  for (char c : name) {
    if (!(std::isalnum(static_cast<unsigned char>(c)) || c == '.' || c == '_')) return false;
  }
  struct stat st {};
  const unsigned user = static_cast<unsigned>(caller / 100000);
  if (user > 0) {
    char per_user[160];
    snprintf(per_user, sizeof(per_user), "/data/user/%u/%s", user, name.c_str());
    if (stat(per_user, &st) == 0) {
      *host = st.st_uid;
      return true;
    }
  }
  const std::string dir = "/data/data/" + name;
  if (stat(dir.c_str(), &st) != 0) return false;
  *host = st.st_uid;
  return true;
}

// 从 .kl-uid-patch 里取这个 uid 的一行；没有就取 default 行；都没有返回 false（保持 TA 现值）。
bool PatchRow(const char* path, int32_t uid, uint32_t out[4]) {
  std::ifstream in(path);
  if (!in) return false;
  bool have_default = false;
  bool found_uid = false;
  uint32_t def[4] = {0, 0, 0, 0};
  std::string line;
  while (std::getline(in, line)) {
    if (line.empty() || line[0] == '#') continue;
    std::istringstream f(line);
    std::string key;
    uint32_t v[4] = {0, 0, 0, 0};
    if (!(f >> key)) continue;
    if (key != "default" && key != std::to_string(uid)) continue;
    if (!(f >> v[0] >> v[1] >> v[2] >> v[3])) continue;
    if (key == "default") {
      std::copy(v, v + 4, def);
      have_default = true;
    } else {
      std::copy(v, v + 4, out);
      found_uid = true;
    }
  }
  if (found_uid) return true;
  if (have_default) {
    std::copy(def, def + 4, out);
    return true;
  }
  return false;
}

void ApplyPatchLevels(void* ta, int32_t uid) {
  uint32_t v[4] = {0, 0, 0, 0};
  if (!PatchRow(kUidPatch, uid, v)) return;
  kl_km_set_patch_levels(ta, v[0], v[1], v[2], v[3]);
}

// 补丁级别是 TA 上的全局状态：把「推值」和「出证」放进同一个互斥段，两个应用并发出证时
// 才不会互相串（否则 A 推完值、B 插进来又推一遍，A 的证书就用上 B 的补丁级别）。
std::mutex g_attest_mu;

class KlDevice : public BnKeyMintDevice {
 public:  KlDevice(std::shared_ptr<IKeyMintDevice> real, void* ta)
      : real_(std::move(real)), ta_(ta), default_ta_(ta) {
    // 策略是进程内全局的，第一个 KlDevice 构造时设一次；TA 侧只影响 authToken 的 MAC 校验。
    if (AuthRelaxed()) {
      static std::once_flag once;
      std::call_once(once, [] {
        kl_km_set_auth_token_relaxed(1);
        LOGW("authToken policy: relaxed (MAC not verified; the real TEE key is unavailable)");
      });
    }
    // keystore2 重启后框架不会再调一次 earlyBootEnded()，标记文件是唯一的重放来源。
    if (EarlyBootEndedOnDisk()) {
      std::lock_guard<std::mutex> lk(boot_mu_);
      early_boot_ended_ = true;
      LOGI("early boot: replayed from marker (keystore2 restarted after early boot ended)");
    }
  }

  /// 调用者进程名 = 包名（Android 上应用进程的 cmdline 就是包名；:remote 之类带后缀的
  /// 进程归属同一个包，截到第一个冒号）。不能用 uid 区分：系统里大量包共用 uid。
  static std::string CallerPackage() {
    const int32_t pid = AIBinder_getCallingPid();
    if (pid <= 0) return std::string();
    char path[64];
    snprintf(path, sizeof(path), "/proc/%d/cmdline", pid);
    std::ifstream in(path, std::ios::binary);
    std::string name;
    std::getline(in, name, '\0');
    const size_t colon = name.find(':');
    if (colon != std::string::npos) name.resize(colon);
    return name;
  }

  /// 按调用者切 TA：先认包名绑定，再退回 uid 绑定；都没有就回默认（当前生效 keybox）。
  /// keybox_path（可空）带回本次选中的 keybox 文件，TEE 转发换链时用它，保证链和
  /// 软件路径用的是同一个箱子。
  void* ta_for_call(std::string* keybox_path = nullptr) {
    std::lock_guard<std::mutex> lock(ta_mu_);
    // 证词相关配置文件（RootOfTrust / HAL 版本 / 证词标识）一变就重开 TA，
    // 这样换 keybox、切身份、改补丁级别都不用等 keystore2 重启。
    bool cfg_changed = false;
    {
      struct stat st {};
      const bool have = stat(kRotPath, &st) == 0;
      cfg_changed = have != rot_stamp_ok_
        || (have && (st.st_mtim.tv_sec != rot_stamp_.tv_sec || st.st_mtim.tv_nsec != rot_stamp_.tv_nsec));
      rot_stamp_ok_ = have;
      if (have) rot_stamp_ = st.st_mtim;
      for (int i = 0; i < kCfgStampCount; i++) {
        struct stat cs {};
        const bool ch = stat(kCfgStamps[i], &cs) == 0;
        const bool was = cfg_stamp_ok_[i];
        if (ch != was
            || (ch && (cs.st_mtim.tv_sec != cfg_stamp_[i].tv_sec
                       || cs.st_mtim.tv_nsec != cfg_stamp_[i].tv_nsec))) {
          cfg_changed = true;
        }
        cfg_stamp_ok_[i] = ch;
        if (ch) cfg_stamp_[i] = cs.st_mtim;
      }
    }
    if (cfg_changed) LOGI("attestation config changed; reopening TA");
    const auto map = KeyboxMap();
    const int32_t uid = AIBinder_getCallingUid();
    const std::string pkg = CallerPackage();
    std::string want;
    const auto pit = pkg.empty() ? g_pkg_map.end() : g_pkg_map.find(pkg);
    if (pit != g_pkg_map.end()) {
      want = pit->second;
    } else {
      const auto it = map.find(uid);
      if (it != map.end()) want = it->second;
    }
    if (want == bound_ && !cfg_changed) {
      if (keybox_path) *keybox_path = bound_path_;
      return ta_;
    }
    void* next = default_ta_;
    std::string path = kKeyboxDefault;
    if (!want.empty()) {
      path = std::string(kKeyboxPool) + "/.kl-keybox-" + want;
      std::ifstream in(path, std::ios::binary);
      std::string bytes((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
      if (!bytes.empty()) {
        void* fresh = kl_km_new(reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size());
        if (fresh) {
          if (alt_) kl_km_free(alt_);
          alt_ = fresh;
          next = fresh;
          LOGI("keybox: %s (uid=%d) -> %s", pkg.empty() ? "?" : pkg.c_str(), uid, want.c_str());
        }
      } else {
        path = kKeyboxDefault;  // 池文件缺失，实际用的还是默认箱子
      }
    }
    bound_ = want;
    bound_path_ = path;
    ta_ = next;
    if (keybox_path) *keybox_path = bound_path_;
    return ta_;
  }

  bool EarlyBootEnded() {
    std::lock_guard<std::mutex> lk(boot_mu_);
    return early_boot_ended_;
  }

  /// 这个 keyblob 是不是 EARLY_BOOT_ONLY 的：先看进程内缓存，缓存没有就问一次 TA。
  bool EarlyBootOnlyKey(const std::vector<uint8_t>& keyBlob) {
    std::vector<KeyCharacteristics> cached;
    {
      std::lock_guard<std::mutex> lk(chars_mu_);
      auto it = chars_.find(KeyblobKey(keyBlob));
      if (it != chars_.end()) cached = it->second;
    }
    if (!cached.empty()) return AnyLevelEarlyBootOnly(cached);
    CreationSink sink;
    int rc = kl_km_get_key_characteristics(ta_, keyBlob.data(), keyBlob.size(), nullptr, 0,
                                           nullptr, 0, OnParam, &sink);
    if (rc != 0) {
      // 读不出授权列表就 fail-open：真 TEE 那边自己也会拒，这里多拦反而会把
      // 直启（direct boot）里的系统应用弄坏。
      LOGW("early-boot check: cannot read characteristics (%d), allowing", rc);
      return false;
    }
    for (const auto& [level, params] : sink.chars) {
      if (ParamBool(params, Tag::EARLY_BOOT_ONLY)) return true;
    }
    return false;
  }

  ndk::ScopedAStatus getHardwareInfo(KeyMintHardwareInfo* out) override {
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->getHardwareInfo(out);
  }

  ndk::ScopedAStatus addRngEntropy(const std::vector<uint8_t>& data) override {
    if (IsTarget()) {
      int rc = kl_km_add_rng_entropy(ta_, data.data(), data.size());
      if (rc != 0) return ErrorStatus(rc);
      return ndk::ScopedAStatus::ok();
    }
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->addRngEntropy(data);
  }

  /// 真 TEE 的出口。显式用 libbinder_ndk 解析 IKeyMintDevice/default
  /// （AServiceManager_checkService 不阻塞；拿不到实例才退回 AServiceManager_waitForService）。
  /// 解析失败返回 nullptr：调用方按约定回退到现有软件 TA 路径，不借用 real_ 代理。
  std::shared_ptr<IKeyMintDevice> TeeDevice() {
    {
      std::lock_guard<std::mutex> lk(tee_mu_);
      if (tee_dev_) return tee_dev_;
      if (NowMs() < tee_retry_after_) return nullptr;
    }
    AIBinder* raw = AServiceManager_checkService(kKeymintDefault);
    if (raw == nullptr) {
      // 服务一般在（keystore2 自己就在用），但按任务要求保留
      // AServiceManager_waitForService 这条兜底路径；它只在拿不到实例时才可能阻塞，
      // 且失败后 30 秒内不再重试，不会拖慢每条出证请求。
      LOGW("tee-forward: getService(%s) returned null; waiting", kKeymintDefault);
      raw = AServiceManager_waitForService(kKeymintDefault);
    }
    if (raw == nullptr) {
      std::lock_guard<std::mutex> lk(tee_mu_);
      tee_retry_after_ = NowMs() + 30 * 1000;
      LOGW("tee-forward: %s unavailable; software path", kKeymintDefault);
      return nullptr;
    }
    ::ndk::SpAIBinder sp(raw);
    std::shared_ptr<IKeyMintDevice> dev;
    try {
      dev = IKeyMintDevice::fromBinder(sp);
    } catch (const std::exception& e) {
      std::lock_guard<std::mutex> lk(tee_mu_);
      tee_retry_after_ = NowMs() + 30 * 1000;
      LOGW("tee-forward: fromBinder(%s) threw (%s); software path", kKeymintDefault, e.what());
      return nullptr;
    } catch (...) {
      std::lock_guard<std::mutex> lk(tee_mu_);
      tee_retry_after_ = NowMs() + 30 * 1000;
      LOGW("tee-forward: fromBinder(%s) threw (unknown); software path", kKeymintDefault);
      return nullptr;
    }
    std::lock_guard<std::mutex> lk(tee_mu_);
    if (!dev) {
      tee_retry_after_ = NowMs() + 30 * 1000;
      LOGW("tee-forward: %s is not a KeyMint device; software path", kKeymintDefault);
      return nullptr;
    }
    tee_dev_ = dev;
    LOGI("tee-forward: resolved %s via libbinder_ndk", kKeymintDefault);
    return tee_dev_;
  }

  /// 换链失败时把已经造出来的 TEE 密钥删掉，别在 TEE 里留孤儿密钥。
  static void DeleteTeeKeyBestEffort(const std::shared_ptr<IKeyMintDevice>& dev,
                                     const std::vector<uint8_t>& blob) {
    if (blob.empty()) return;
    try {
      ForwardingGuard g;
      ndk::ScopedAStatus s = dev->deleteKey(blob);
      if (!s.isOk()) LOGW("tee-forward: cleanup deleteKey status=%d", s.getStatus());
    } catch (...) {
    }
  }

  /// 诊断用：把 KeyParameterValue 的类型压成一个字母（只打类型，不打内容）。
  /// i = 整数/枚举/时间（线上都是 int32/int64），b = bool，B = blob，? = 空值。
  static char ParamTypeChar(const KeyParameter& p) {
    switch (p.value.getTag()) {
      case KeyParameterValue::Tag::boolValue:
        return 'b';
      case KeyParameterValue::Tag::blob:
        return 'B';  // blob 只报类型，不打长度和内容
      case KeyParameterValue::Tag::invalid:
        return '?';
      default:
        return 'i';
    }
  }

  /// 诊断用：一行打出参数个数与每个 tag 的十六进制值 + 值类型。
  static void LogForwardParams(const std::vector<KeyParameter>& keyParams,
                               const char* prefix = "tee-forward") {
    std::string line = "params n=" + std::to_string(keyParams.size()) + " tags=";
    bool first = true;
    for (const auto& p : keyParams) {
      char buf[24];
      snprintf(buf, sizeof(buf), "0x%08x(%c)", static_cast<unsigned>(p.tag),
               ParamTypeChar(p));
      if (!first) line += ' ';
      line += buf;
      first = false;
    }
    LOGI("%s: %s", prefix, line.c_str());
  }

  /// 证词密钥的建钥参数：RSA-2048 + 指定用途。RSA 用 KEY_SIZE 而不是 EC_CURVE；
  /// 厂商 TEE 对 EC/P-256 + ATTEST_KEY 回 -81，改用 RSA 再试。
  static std::vector<KeyParameter> RsaAttestKeyParams(KeyPurpose purpose) {
    std::vector<KeyParameter> params;
    {
      KeyParameter a;
      a.tag = Tag::ALGORITHM;
      a.value.set<KeyParameterValue::Tag::algorithm>(Algorithm::RSA);
      params.push_back(std::move(a));
    }
    {
      KeyParameter s;
      s.tag = Tag::KEY_SIZE;
      s.value.set<KeyParameterValue::Tag::integer>(2048);
      params.push_back(std::move(s));
    }
    {
      KeyParameter u;
      u.tag = Tag::PURPOSE;
      u.value.set<KeyParameterValue::Tag::keyPurpose>(purpose);
      params.push_back(std::move(u));
    }
    return params;
  }

  /// 惰性引导 TEE 自己的 attestation key（只做一次，成功与否都记住）。
  /// 不带 attestationKey 调 TEE 的 generateKey 时，TEE 拿不到可用的证词密钥，只会
  /// 回落到自签、无任何 X509v3 扩展的 `CN=Android Keystore Key` 叶子，真机 App 解析
  /// 不了；所以先用 PURPOSE=ATTEST_KEY 生成一把 RSA-2048 的证词密钥（该厂商 TEE
  /// 拒绝 EC/P-256 + ATTEST_KEY，回 serviceSpecific=-81），把返回的
  /// keyBlob 缓存下来，之后每次出证都作为 AttestationKey 传给 TEE。
  /// 若 RSA/ATTEST_KEY 仍被 -81 拒绝，再用 PURPOSE=SIGN 试一次，日志可区分两种拒绝。
  /// 失败只 LOGW 并返回空，调用方照旧用 std::nullopt 转发，行为不变。
  std::vector<uint8_t> TeeAttestationKeyBlob(const std::shared_ptr<IKeyMintDevice>& dev) {
    std::lock_guard<std::mutex> lk(ak_mu_);
    if (ak_tried_) return ak_blob_;
    ak_tried_ = true;
    KeyCreationResult res;
    // 先试 RSA/ATTEST_KEY；若 TEE 明确回 -81（用途不被接受），再试一次 RSA/SIGN，
    // 用来区分「不支持 ATTEST_KEY 用途」和「根本不接受我们建钥」。
    for (int attempt = 0; attempt < 2; ++attempt) {
      const KeyPurpose purpose = attempt == 0 ? KeyPurpose::ATTEST_KEY : KeyPurpose::SIGN;
      std::vector<KeyParameter> params = RsaAttestKeyParams(purpose);
      LOGI("tee-attest-key: generating (ALGORITHM=RSA KEY_SIZE=2048 PURPOSE=%s)",
           attempt == 0 ? "ATTEST_KEY" : "SIGN");
      LogForwardParams(params, "tee-attest-key");
      try {
        ForwardingGuard g;
        ndk::ScopedAStatus st = dev->generateKey(params, std::nullopt, &res);
        if (!st.isOk()) {
          const char* msg = st.getMessage();
          LOGW("tee-attest-key: generateKey status=%d exceptionCode=%d serviceSpecific=%d "
               "message=%s description=%s; forwarding with nullopt",
               st.getStatus(), static_cast<int>(st.getExceptionCode()),
               st.getServiceSpecificError(), msg != nullptr ? msg : "(none)",
               st.getDescription().c_str());
          if (attempt == 0 && st.getServiceSpecificError() == -81) {
            LOGW("tee-attest-key: RSA/ATTEST_KEY rejected with serviceSpecific=-81; "
                 "retrying RSA/2048 with PURPOSE=SIGN");
            continue;
          }
          return {};
        }
      } catch (const std::exception& e) {
        LOGW("tee-attest-key: generateKey threw (%s); forwarding with nullopt", e.what());
        return {};
      } catch (...) {
        LOGW("tee-attest-key: generateKey threw; forwarding with nullopt");
        return {};
      }
      if (res.keyBlob.empty()) {
        LOGW("tee-attest-key: empty keyBlob (certs=%zu); forwarding with nullopt",
             res.certificateChain.size());
        return {};
      }
      break;
    }
    // 这把密钥要长期复用，不能删；它的自签证书链没有用处，直接丢弃。
    ak_blob_ = std::move(res.keyBlob);
    LOGI("tee-attest-key: ready (blob=%zu B, certs=%zu)", ak_blob_.size(),
         res.certificateChain.size());
    return ak_blob_;
  }

  /// 目标应用带 ATTESTATION_CHALLENGE 的密钥优先由真 TEE 生成：keyblob 是真的
  /// （后续 begin/finish 按 magic 走真 HAL），只把证书链换成 keybox 链。
  /// 返回 true 表示 out 已填好；任何一步失败都返回 false，调用方继续软件 TA 路径。
  bool TryTeeForward(const std::vector<KeyParameter>& keyParams,
                     const std::optional<AttestationKey>& attestationKey,
                     const std::string& keybox_path, KeyCreationResult* out) {
    if (attestationKey &&
        kl_km_is_ours(attestationKey->keyBlob.data(), attestationKey->keyBlob.size())) {
      // 调用方给的是软件 TA 造的证词密钥，真 TEE 不认识这个 blob；转发时丢掉它，
      // 改用 TEE 自己引导出来的 attestation key（见 TeeAttestationKeyBlob），
      // 证书链随后由 ChainToKeybox 换掉。
      LOGI("tee-forward: caller attestation key is a software blob; using the TEE's own");
    }
    // fromBinder 在服务异常退出时可能抛；服务解析失败一律回软件路径。
    std::shared_ptr<IKeyMintDevice> dev;
    try {
      dev = TeeDevice();
    } catch (const std::exception& e) {
      LOGW("tee-forward: service lookup threw (%s); software path", e.what());
      return false;
    } catch (...) {
      LOGW("tee-forward: service lookup threw; software path");
      return false;
    }
    if (!dev) {
      LOGW("tee-forward: TeeDevice() returned null; software path");
      return false;
    }
    auto kb = KeyboxFor(keybox_path);
    if (!kb) {
      struct stat kbst {};
      const bool exists = !keybox_path.empty() && stat(keybox_path.c_str(), &kbst) == 0;
      LOGW("tee-forward: keybox \"%s\" unavailable (exists=%d, size=%lld); software path",
           keybox_path.c_str(), exists ? 1 : 0,
           exists ? static_cast<long long>(kbst.st_size) : 0LL);
      return false;  // keybox 不可用就没法换链，别白造一把 TEE 密钥
    }
    LogForwardParams(keyParams);
    // 厂商 TEE 不接受调用方带来的 ATTESTATION_ID_* 字节段（0x900002c0–0x900002cf，
    // 这些 blob 由框架填设备标识）。转发前整段剔除，其余参数原样保留；只记条数，不记内容。
    std::vector<KeyParameter> teeParams = keyParams;
    const size_t param_count = teeParams.size();
    teeParams.erase(std::remove_if(teeParams.begin(), teeParams.end(),
                                   [](const KeyParameter& p) {
                                     const uint32_t t = static_cast<uint32_t>(p.tag);
                                     return t >= 0x900002c0u && t <= 0x900002cfu;
                                   }),
                    teeParams.end());
    const size_t dropped = param_count - teeParams.size();
    if (dropped > 0) LOGI("tee-forward: dropped %zu id tags", dropped);
    LogForwardParams(teeParams);
    // 最小密钥探测：先看服务是否接受一条最普通的 EC/P-256/SIGN 建钥请求（不带任何
    // attestation 参数），用来区分「服务通了但原参数不被接受」和「服务本身拒绝
    // 所有请求」。EC 必须带曲线，否则缺密钥长度、失败没有诊断价值。
    // 探测出来的密钥用完即删，不进任何缓存。
    {
      std::vector<KeyParameter> minimal;
      {
        KeyParameter a;
        a.tag = Tag::ALGORITHM;
        a.value.set<KeyParameterValue::Tag::algorithm>(Algorithm::EC);
        minimal.push_back(std::move(a));
      }
      {
        KeyParameter c;
        c.tag = Tag::EC_CURVE;
        c.value.set<KeyParameterValue::Tag::ecCurve>(EcCurve::P_256);
        minimal.push_back(std::move(c));
      }
      {
        KeyParameter u;
        u.tag = Tag::PURPOSE;
        u.value.set<KeyParameterValue::Tag::keyPurpose>(KeyPurpose::SIGN);
        minimal.push_back(std::move(u));
      }
      KeyCreationResult probe;
      bool probe_ok = false;
      try {
        ForwardingGuard g;
        ndk::ScopedAStatus ps = dev->generateKey(minimal, std::nullopt, &probe);
        probe_ok = ps.isOk();
        if (probe_ok) {
          LOGI("tee-forward: minimal-key probe ok (blob=%zu certs=%zu)",
               probe.keyBlob.size(), probe.certificateChain.size());
        } else {
          const char* msg = ps.getMessage();
          LOGW("tee-forward: minimal-key probe failed status=%d exceptionCode=%d "
               "serviceSpecific=%d message=%s description=%s",
               ps.getStatus(), static_cast<int>(ps.getExceptionCode()),
               ps.getServiceSpecificError(), msg != nullptr ? msg : "(none)",
               ps.getDescription().c_str());
        }
      } catch (const std::exception& e) {
        LOGW("tee-forward: minimal-key probe threw (%s)", e.what());
      } catch (...) {
        LOGW("tee-forward: minimal-key probe threw");
      }
      // 出 guard 再删：DeleteTeeKeyBestEffort 自己会再进出一次 ForwardingGuard，
      // 嵌套会把转发标记提前清掉。
      if (probe_ok) {
        LOGI("tee-forward: minimal-key probe cleanup deleteKey");
        DeleteTeeKeyBestEffort(dev, probe.keyBlob);
      }
    }
    // 出证必须带 TEE 自己的 attestation key，否则 TEE 只回自签、无扩展的叶子。
    // 第一次进来时惰性引导（只做一次）；拿不到就退回 std::nullopt。
    std::vector<uint8_t> akBlob;
    try {
      akBlob = TeeAttestationKeyBlob(dev);
    } catch (const std::exception& e) {
      LOGW("tee-attest-key: bootstrap threw (%s); forwarding with nullopt", e.what());
    } catch (...) {
      LOGW("tee-attest-key: bootstrap threw; forwarding with nullopt");
    }
    std::optional<AttestationKey> ak;
    if (!akBlob.empty()) {
      AttestationKey key;
      key.keyBlob = akBlob;
      // attestKeyParams 留空：TEE 只需 keyBlob 就能从密钥属性里推出签名算法；
      // issuerSubjectName 也留空，让 TEE 用证词密钥证书的 subject 当 issuer
      // （框架侧同样只填 keyBlob，填错反而会让 TEE 拒掉请求）。
      ak = std::move(key);
    }
    KeyCreationResult res;
    ndk::ScopedAStatus st;
    try {
      ForwardingGuard g;
      if (ak) {
        LOGI("tee-forward: generateKey with TEE attestation key (blob=%zu B)",
             ak->keyBlob.size());
      } else {
        LOGW("tee-forward: no TEE attestation key; generateKey with nullopt "
             "(TEE may return a self-signed leaf)");
      }
      st = dev->generateKey(teeParams, ak, &res);
    } catch (const std::exception& e) {
      LOGW("tee-forward: generateKey threw (%s); software path", e.what());
      return false;
    } catch (...) {
      LOGW("tee-forward: generateKey threw; software path");
      return false;
    }
    if (!st.isOk()) {
      const char* msg = st.getMessage();
      LOGW("tee-forward: generateKey status=%d exceptionCode=%d serviceSpecific=%d "
           "message=%s description=%s blob=%zu certs=%zu; software path",
           st.getStatus(), static_cast<int>(st.getExceptionCode()),
           st.getServiceSpecificError(), msg != nullptr ? msg : "(none)",
           st.getDescription().c_str(), res.keyBlob.size(), res.certificateChain.size());
      return false;
    }
    if (res.keyBlob.empty() || res.certificateChain.empty()) {
      LOGW("tee-forward: malformed result (blob=%zu certs=%zu); software path",
           res.keyBlob.size(), res.certificateChain.size());
      DeleteTeeKeyBestEffort(dev, res.keyBlob);
      return false;
    }
    std::vector<std::string> chain;
    if (!ChainToKeybox(kb, res.certificateChain, &chain)) {
      LOGW("tee-forward: keybox chain rewrite failed (keybox=%s blob=%zu certs=%zu); software path",
           keybox_path.c_str(), res.keyBlob.size(), res.certificateChain.size());
      DeleteTeeKeyBestEffort(dev, res.keyBlob);
      return false;
    }
    out->keyBlob = std::move(res.keyBlob);
    out->keyCharacteristics = std::move(res.keyCharacteristics);
    out->certificateChain.clear();
    out->certificateChain.reserve(chain.size());
    for (std::string& der : chain) {
      Certificate c;
      c.encodedCertificate.assign(reinterpret_cast<const uint8_t*>(der.data()),
                                  reinterpret_cast<const uint8_t*>(der.data()) + der.size());
      out->certificateChain.push_back(std::move(c));
    }
    LOGI("tee-forward: TEE keyblob %zu B; chain %zu -> %zu certs (keybox)",
         out->keyBlob.size(), res.certificateChain.size(), out->certificateChain.size());
    AuditAttest("tee-fwd", out->certificateChain.size(), out->keyBlob.size());
    return true;
  }

  ndk::ScopedAStatus generateKey(
      const std::vector<KeyParameter>& keyParams,
      const std::optional<AttestationKey>& attestationKey,
      KeyCreationResult* out) override {
    if (out == nullptr) return ErrorStatus(3);
    std::string keybox_path;
    ta_ = ta_for_call(&keybox_path);
    if (EarlyBootEnded() && ParamBool(keyParams, Tag::EARLY_BOOT_ONLY)) {
      LOGW("refuse EARLY_BOOT_ONLY key creation after early boot");
      return ErrorStatus(kErrEarlyBootEnded);
    }
    // 文件级加密的 storage key（vold 给每个用户建）必须留在真 TEE：它的 blob 之后要
    // 交给真 HAL 做 begin/finish，软件 TA 用不了；参数里还带厂商扩展 tag（0x7000xxxx，
    // 例如 Sony 的 FBE 标记），TA 会当 INVALID_ARGUMENT 拒掉。targets 里写 uid 0 是给
    // keystore_cli 自测用的，不能让系统级请求也落到 TA 上。
    if (HasStorageKey(keyParams)) {
      if (!real_) return ErrorStatus(3);
      LOGI("system-level key creation forwarded to the real TEE");
      ForwardingGuard g;
      return real_->generateKey(keyParams, attestationKey, out);
    }
    auto has = [&](Tag tag) {
      for (const auto& p : keyParams) {
        if (p.tag == tag) return true;
      }
      return false;
    };
    // The software TA has no biometric gate and cannot verify an authToken MAC in strict mode
    // (the key lives in the real TEE), so auth-bound keys are forwarded there.  In relaxed mode
    // we serve them ourselves and the TA checks everything except the MAC.
    const bool user_auth = has(Tag::USER_SECURE_ID) || has(Tag::USER_AUTH_TYPE);
    const bool attesting = has(Tag::ATTESTATION_CHALLENGE);
    // TEE 密钥转发：开关文件存在时，目标应用的证词密钥先试着让真 TEE 生成，链换成
    // keybox 链。失败（服务不在、抛异常、返回不合规、换链失败）就继续下面的路径，
    // 行为不变；开关文件不存在时这段完全不介入。
    const int tee_target = IsTarget() ? 1 : 0;
    const int tee_attesting = attesting ? 1 : 0;
    if (tee_target && tee_attesting) {
      const int tee_flag = TeeForwardEnabled() ? 1 : 0;
      LOGI("tee-forward: entered (target=%d attesting=%d flag=%d)", tee_target, tee_attesting,
           tee_flag);
      if (tee_flag) {
        bool forwarded = false;
        try {
          forwarded = TryTeeForward(keyParams, attestationKey, keybox_path, out);
        } catch (const std::exception& e) {
          LOGW("tee-forward: unexpected exception (%s); software path", e.what());
        } catch (...) {
          LOGW("tee-forward: unexpected exception; software path");
        }
        if (forwarded) return ndk::ScopedAStatus::ok();
      }
    }
    if (!IsTarget() || (user_auth && !AuthRelaxed())) {
      if (!real_) return ErrorStatus(3);
      ForwardingGuard g;
      return real_->generateKey(keyParams, attestationKey, out);
    }
    if (user_auth) LOGI("auth-bound key served by software TA (authToken policy: relaxed)");
    FfiParams ffi;
    ToFfi(keyParams, &ffi);
    CreationSink sink;
    int rc;
    {
      std::lock_guard<std::mutex> pl(g_attest_mu);
      ApplyPatchLevels(ta_, AIBinder_getCallingUid());
      rc = kl_km_generate_key(ta_, ffi.raw.data(), ffi.raw.size(), OnKeyblob, OnCert, OnParam,
                              &sink);
    }
    if (rc != 0) return ErrorStatus(rc);
    sink.Fill(out);
    auto kc = BuildKeyCharacteristics(keyParams, KeyOrigin::GENERATED);
    out->keyCharacteristics.assign(1, std::move(kc));
    {
      std::lock_guard<std::mutex> lk(chars_mu_);
      chars_[KeyblobKey(out->keyBlob)] = out->keyCharacteristics;
    }
    if (attesting) AuditAttest("generate", out->certificateChain.size(), out->keyBlob.size());
    return ndk::ScopedAStatus::ok();
  }

  ndk::ScopedAStatus importKey(
      const std::vector<KeyParameter>& keyParams, KeyFormat keyFormat,
      const std::vector<uint8_t>& keyData,
      const std::optional<AttestationKey>& attestationKey,
      KeyCreationResult* out) override {
    ta_ = ta_for_call();
    if (out == nullptr) return ErrorStatus(3);
    if (EarlyBootEnded() && ParamBool(keyParams, Tag::EARLY_BOOT_ONLY)) {
      LOGW("refuse EARLY_BOOT_ONLY key import after early boot");
      return ErrorStatus(kErrEarlyBootEnded);
    }
    if (HasStorageKey(keyParams)) {
      if (!real_) return ErrorStatus(3);
      LOGI("system-level key import forwarded to the real TEE");
      ForwardingGuard g;
      return real_->importKey(keyParams, keyFormat, keyData, attestationKey, out);
    }
    // 认证绑定密钥同理：strict 下软件路径验不了 authToken 的 MAC，一律交给真 TEE；
    // relaxed 下自己接，TA 只跳过 MAC，其余检查照旧。
    bool user_auth = false;
    for (const auto& p : keyParams) {
      if (p.tag == Tag::USER_SECURE_ID || p.tag == Tag::USER_AUTH_TYPE) user_auth = true;
    }
    if (!IsTarget() || (user_auth && !AuthRelaxed())) {
      if (!real_) return ErrorStatus(3);
      ForwardingGuard g;
      return real_->importKey(keyParams, keyFormat, keyData, attestationKey, out);
    }
    if (user_auth) LOGI("auth-bound imported key served by software TA (authToken policy: relaxed)");
    bool attesting = attestationKey.has_value();
    for (const auto& p : keyParams) {
      if (p.tag == Tag::ATTESTATION_CHALLENGE) attesting = true;
    }
    FfiParams ffi;
    ToFfi(keyParams, &ffi);
    CreationSink sink;
    int rc;
    {
      std::lock_guard<std::mutex> pl(g_attest_mu);
      ApplyPatchLevels(ta_, AIBinder_getCallingUid());
      rc = kl_km_import_key(ta_, ffi.raw.data(), ffi.raw.size(),
                            static_cast<int32_t>(keyFormat), keyData.data(), keyData.size(),
                            OnKeyblob, OnCert, OnParam, &sink);
    }
    if (rc != 0) {
      // 走到这里说明软件 TA 拒收这份导入材料（例如非 PKCS#8 的自定义封装）。
      // 导入的密钥不需要 keybox 证词，所以没请求证词时回落到真 TEE：应用能继续导入，
      // 真 TEE 的 keyblob 后续按 magic 判定自动走真 HAL。
      if (!attesting && real_ != nullptr) {
        char ta_err[200] = {0};
        size_t n = kl_km_last_error_text(reinterpret_cast<uint8_t*>(ta_err), sizeof(ta_err) - 1);
        LOGW("import: TA failed rc=%d (%s), forwarding to real TEE", rc, n ? ta_err : "no detail");
        ForwardingGuard g;
        return real_->importKey(keyParams, keyFormat, keyData, attestationKey, out);
      }
      return ErrorStatus(rc);
    }
    sink.Fill(out);
    LOGI("imported key served by software TA (keyblob %zu bytes, chain %zu)",
         out->keyBlob.size(), out->certificateChain.size());
    auto kc = BuildKeyCharacteristics(keyParams, KeyOrigin::IMPORTED);
    out->keyCharacteristics.assign(1, std::move(kc));
    {
      std::lock_guard<std::mutex> lk(chars_mu_);
      chars_[KeyblobKey(out->keyBlob)] = out->keyCharacteristics;
    }
    if (attesting) AuditAttest("import", out->certificateChain.size(), out->keyBlob.size());
    return ndk::ScopedAStatus::ok();
  }

  ndk::ScopedAStatus importWrappedKey(
      const std::vector<uint8_t>& wrappedKeyData,
      const std::vector<uint8_t>& wrappingKeyBlob,
      const std::vector<uint8_t>& maskingKey,
      const std::vector<KeyParameter>& unwrappingParams, int64_t passwordSid,
      int64_t biometricSid, KeyCreationResult* out) override {
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->importWrappedKey(wrappedKeyData, wrappingKeyBlob, maskingKey, unwrappingParams,
                                   passwordSid, biometricSid, out);
  }

  ndk::ScopedAStatus upgradeKey(const std::vector<uint8_t>& keyBlobToUpgrade,
                                const std::vector<KeyParameter>& upgradeParams,
                                std::vector<uint8_t>* out) override {
    ta_ = ta_for_call();
    if (out == nullptr) return ErrorStatus(3);
    if (kl_km_is_ours(keyBlobToUpgrade.data(), keyBlobToUpgrade.size())) {
      FfiParams ffi;
      ToFfi(upgradeParams, &ffi);
      std::vector<uint8_t> result;
      auto cb = [](void* ctx, const uint8_t* b, size_t n) {
        static_cast<std::vector<uint8_t>*>(ctx)->assign(b, b + n);
      };
      int rc;
      {
        std::lock_guard<std::mutex> pl(g_attest_mu);
        ApplyPatchLevels(ta_, AIBinder_getCallingUid());
        rc = kl_km_upgrade_key(ta_, keyBlobToUpgrade.data(), keyBlobToUpgrade.size(),
                               ffi.raw.data(), ffi.raw.size(), cb, &result);
      }
      if (rc != 0) return ErrorStatus(rc);
      *out = std::move(result);
      return ndk::ScopedAStatus::ok();
    }
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->upgradeKey(keyBlobToUpgrade, upgradeParams, out);
  }

  ndk::ScopedAStatus deleteKey(const std::vector<uint8_t>& keyBlob) override {
    ta_ = ta_for_call();
    if (kl_km_is_ours(keyBlob.data(), keyBlob.size())) {
      int rc = kl_km_delete_key(ta_, keyBlob.data(), keyBlob.size());
      if (rc != 0) return ErrorStatus(rc);
      return ndk::ScopedAStatus::ok();
    }
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->deleteKey(keyBlob);
  }

  ndk::ScopedAStatus deleteAllKeys() override {
    {
      std::lock_guard<std::mutex> lk(chars_mu_);
      chars_.clear();
    }
    // AIDL：没有 ROLLBACK_RESISTANCE 的密钥「可以用也可以用不了」，我们的 keyblob 都
    // 没有这个标志，所以只要清掉进程内缓存；真正的擦除在 keystore2 那边（blob 全删）。
    LOGI("deleteAllKeys: software key cache cleared");
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->deleteAllKeys();
  }

  ndk::ScopedAStatus destroyAttestationIds() override {
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->destroyAttestationIds();
  }

  ndk::ScopedAStatus begin(
      KeyPurpose purpose, const std::vector<uint8_t>& keyBlob,
      const std::vector<KeyParameter>& params,
      const std::optional<HardwareAuthToken>& authToken, BeginResult* out) override {
    ta_ = ta_for_call();
    if (out == nullptr) return ErrorStatus(3);
    if (kl_km_is_ours(keyBlob.data(), keyBlob.size())) {
      if (EarlyBootEnded() && EarlyBootOnlyKey(keyBlob)) {
        LOGW("reject EARLY_BOOT_ONLY key use after early boot");
        return ErrorStatus(kErrEarlyBootEnded);
      }
      FfiParams ffi;
      ToFfi(params, &ffi);
      BeginSink sink;
      TokenRefs tok;
      fill_tokens(tok, authToken, std::nullopt);
      int rc = kl_km_begin(ta_, static_cast<int32_t>(purpose), keyBlob.data(), keyBlob.size(),
                           ffi.raw.data(), ffi.raw.size(),
                           tok.has_auth ? &tok.auth : nullptr, OnBegin, OnBeginParam, &sink);
      if (rc != 0) return ErrorStatus(rc);
      out->challenge = sink.challenge;
      out->params = std::move(sink.params);
      out->operation = ::ndk::SharedRefBase::make<KlOperation>(ta_, sink.op_handle);
      return ndk::ScopedAStatus::ok();
    }
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->begin(purpose, keyBlob, params, authToken, out);
  }

  ndk::ScopedAStatus deviceLocked(
      bool passwordOnly,
      const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>&
          timestampToken) override {
    // Android 从不会调用这个方法：AIDL 里标了 @deprecated，理由是「设备锁状态是每个用户
    // 各自的」且弱解锁（class 1/2 生物识别、trust agent）不产生 authToken。
    // 也就是说 UNLOCKED_DEVICE_REQUIRED 的「锁屏即失效」在真机上从来不会发生——
    // 我们跟着真 TEE 的行为走（不实现门禁），实现反而与真机不一致。
    static bool logged = false;
    if (!logged) {
      logged = true;
      LOGI("deviceLocked: deprecated + never called by Android; UNLOCKED_DEVICE_REQUIRED is not gated");
    }
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->deviceLocked(passwordOnly, timestampToken);
  }

  ndk::ScopedAStatus earlyBootEnded() override {
    MarkEarlyBootEnded();
    {
      std::lock_guard<std::mutex> lk(boot_mu_);
      early_boot_ended_ = true;
    }
    LOGI("early boot ended: EARLY_BOOT_ONLY keys are now rejected");
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->earlyBootEnded();
  }

  ndk::ScopedAStatus convertStorageKeyToEphemeral(
      const std::vector<uint8_t>& storageKeyBlob,
      std::vector<uint8_t>* out) override {
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->convertStorageKeyToEphemeral(storageKeyBlob, out);
  }

  ndk::ScopedAStatus getKeyCharacteristics(
      const std::vector<uint8_t>& keyBlob, const std::vector<uint8_t>& appId,
      const std::vector<uint8_t>& appData,
      std::vector<KeyCharacteristics>* out) override {
    ta_ = ta_for_call();
    if (out == nullptr) return ErrorStatus(3);
    if (kl_km_is_ours(keyBlob.data(), keyBlob.size())) {
      std::vector<KeyCharacteristics> cached;
      {
        std::lock_guard<std::mutex> lk(chars_mu_);
        auto it = chars_.find(KeyblobKey(keyBlob));
        if (it != chars_.end()) cached = it->second;
      }
      if (!cached.empty()) {
        *out = std::move(cached);
        return ndk::ScopedAStatus::ok();
      }
      CreationSink sink;
      int rc = kl_km_get_key_characteristics(
          ta_, keyBlob.data(), keyBlob.size(), appId.data(), appId.size(), appData.data(),
          appData.size(), OnParam, &sink);
      if (rc != 0) return ErrorStatus(rc);
      out->clear();
      for (const auto& [level, params] : sink.chars) {
        KeyCharacteristics kc;
        kc.securityLevel = static_cast<SecurityLevel>(level);
        kc.authorizations = params;
        out->push_back(std::move(kc));
      }
      return ndk::ScopedAStatus::ok();
    }
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->getKeyCharacteristics(keyBlob, appId, appData, out);
  }

  ndk::ScopedAStatus getRootOfTrustChallenge(std::array<uint8_t, 16>* out) override {
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->getRootOfTrustChallenge(out);
  }

  ndk::ScopedAStatus getRootOfTrust(const std::array<uint8_t, 16>& challenge,
                                    std::vector<uint8_t>* out) override {
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->getRootOfTrust(challenge, out);
  }

  ndk::ScopedAStatus sendRootOfTrust(const std::vector<uint8_t>& rootOfTrust) override {
    if (!real_) return ErrorStatus(3);
    ForwardingGuard g;
    return real_->sendRootOfTrust(rootOfTrust);
  }

  ndk::ScopedAStatus setAdditionalAttestationInfo(
      const std::vector<KeyParameter>& info) override {
    // 框架只用这个接口下发 MODULE_HASH（Android 15+）。软件 TA 不存的话，凡是走
    // 我们这条链的证词都会是 INFO_NOT_AVAILABLE；真 TEE 那边照旧转发，失败不影响
    // 我们自己出链（真 TEE 不认识 MODULE_HASH 时会回 UNSUPPORTED_TAG）。
    ta_ = ta_for_call();
    bool stored = false;
    if (ta_ != nullptr) {
      FfiParams ffi;
      ToFfi(info, &ffi);
      const int rc = kl_km_set_additional_attestation_info(ta_, ffi.raw.data(), ffi.raw.size());
      if (rc == 0) {
        stored = true;
        LOGI("setAdditionalAttestationInfo: stored in software TA (%zu params)", info.size());
      } else {
        LOGW("setAdditionalAttestationInfo: software TA rejected (%d)", rc);
      }
    }
    if (real_ != nullptr) {
      ForwardingGuard g;
      auto s = real_->setAdditionalAttestationInfo(info);
      if (stored || ta_ == nullptr) return s;
    }
    return stored ? ndk::ScopedAStatus::ok() : ErrorStatus(3);
  }

 private:
  bool IsTarget() const {
    uid_t uid = AIBinder_getCallingUid();
    if (keylens_is_target(uid)) return true;
    // 沙箱进程的 uid 按算术映射回宿主 app，再套用宿主的目标判定。
    // 分类用 appId(uid%100000)，但 -10000/-20000 作用在完整 uid 上，多用户安全
    // （偏移 <100000）。SDK sandbox 20000-29999、PCC 30000-39999（Android 17）。
    const uid_t app = uid % 100000;
    if (app >= 20000 && app <= 29999) return keylens_is_target(uid - 10000);
    if (app >= 30000 && app <= 39999) return keylens_is_target(uid - 20000);
    // isolated 进程（app-zygote 90000-98999 + 普通 99000-99999）：宿主 uid 没有算术
    // 逆映射（AMS 动态分配），用进程名里的包名前缀反查 /data/data 的属主。
    if (app >= 90000 && app <= 99999) {
      uid_t host = 0;
      if (IsolatedHostUid(AIBinder_getCallingPid(), uid, &host)) {
        if (keylens_is_target(host)) return true;
        static std::once_flag once;
        std::call_once(once, [host] {
          __android_log_print(ANDROID_LOG_INFO, "KeyLensKeyMint",
                              "isolated caller resolved to host uid %u (not a target): "
                              "served by the real TEE",
                              static_cast<unsigned>(host));
        });
        return false;
      }
      // 解析失败仍 fail-open：DroidGuard 等跑在 isolated uid 的调用方一旦被打回真 TEE，
      // 现有的 BASIC 通路就没了；宁可多接管一些，也要保住已知能用的路径。
      return true;
    }
    return false;
  }

  std::shared_ptr<IKeyMintDevice> real_;
  void* ta_;
  void* default_ta_;
  void* alt_ = nullptr;
  std::string bound_;
  std::string bound_path_ = kKeyboxDefault;
  // .kl-rot（证词 RootOfTrust 来源）被重写过后要重开 TA，否则改动要等 keystore2 重启。
  struct timespec rot_stamp_ {};
  bool rot_stamp_ok_ = false;
  struct timespec cfg_stamp_[kCfgStampCount] {};
  bool cfg_stamp_ok_[kCfgStampCount] = {false};
  std::mutex ta_mu_;
  std::mutex chars_mu_;
  std::mutex boot_mu_;
  // TEE 转发目标：显式解析 IKeyMintDevice/default 的结果（只缓存成功的解析，
  // 解析失败 30 秒内不再重试）。real_ 是 hook 注入时经 AServiceManager_waitForService
  // 取到的同一个服务的代理，解析不出来时直接用它。
  std::shared_ptr<IKeyMintDevice> tee_dev_;
  std::mutex tee_mu_;
  int64_t tee_retry_after_ = 0;
  // TEE 自己的 attestation key：惰性生成一次后长期复用（ak_tried_ 保证只尝试一次）。
  // 空 blob 表示不可用，出证退回 std::nullopt。
  std::vector<uint8_t> ak_blob_;
  bool ak_tried_ = false;
  std::mutex ak_mu_;
  // earlyBootEnded 之后 EARLY_BOOT_ONLY 的密钥必须一律报 EARLY_BOOT_ENDED；状态以 keystore
  // 目录下的 `.kl-early-boot` 标记为准（构造时重放），进程内的 bool 只是缓存。
  bool early_boot_ended_ = false;
  std::map<std::string, std::vector<KeyCharacteristics>> chars_;
};

}  // namespace

namespace keylens {
std::shared_ptr<IKeyMintDevice> NewLocalDevice(AIBinder* real, void* ta) {
  if (real == nullptr || ta == nullptr) return nullptr;
  AIBinder_incStrong(real);
  auto proxy = IKeyMintDevice::fromBinder(::ndk::SpAIBinder(real));
  if (!proxy) return nullptr;
  return ::ndk::SharedRefBase::make<KlDevice>(proxy, ta);
}
}  // namespace keylens
