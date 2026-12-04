// T3 换链 shim：覆盖 /vendor/lib64/libqtikeymint.so，导出同名工厂。
//
// CreateKeyMintDevice() 先拿原厂（被覆盖后另存为 libqtikeymint-orig.so）的
// IKeyMintDevice，再返回一层 IKeyMintDeviceDelegator：
//   - 其余方法全部原样转发；
//   - 只在 generateKey / importKey 返回后，把 TEE 出的证词链换成 keybox 链
//     （用 keybox 叶私钥重签 leaf，拼上 keybox 证书链）。
//
// KeyMint AIDL 没有 KeyMaster 时代的 attestKey()：证词是 generateKey/importKey
// 在 keyParams 带 ATTESTATION_CHALLENGE 时随结果返回的，所以换链点在这两个方法。
//
// 换链实现在 ../keymint_local/attest_chain.cpp（纯 BoringSSL，不依赖 Rust TA
// 或 keystore2 进程状态）。keybox 路径按 attest_chain.h 里列出的顺序探测：
// 厂商 HAL 域读不到 /data/misc/keystore，需要把 keybox 放进 /vendor/etc 或
// /data/adb/keylens 且保证可读；没有 keybox 时本 shim 保持纯透传，不影响开机。

#include <dlfcn.h>
#include <android/log.h>

#include <cstdint>
#include <cstdio>
#include <ctime>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "aidl/android/hardware/security/keymint/BnKeyMintDevice.h"
#include "aidl/android/hardware/security/keymint/IKeyMintDevice.h"

#include "../keymint_local/attest_chain.h"

#define LOG_TAG "qtikeymint-shim"
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)

namespace aidl::android::hardware::security::keymint {

enum class SecurityLevel : int32_t;

using Factory = std::shared_ptr<IKeyMintDevice> (*)(SecurityLevel);

namespace {

int64_t NowMs() {
    struct timespec ts {};
    clock_gettime(CLOCK_REALTIME, &ts);
    return static_cast<int64_t>(ts.tv_sec) * 1000 + ts.tv_nsec / 1000000;
}

// Lazily loads the keybox and keeps it until it expires.  Failures are throttled
// so a missing keybox cannot spam the log once per key generation.
std::shared_ptr<const keylens::attest::Keybox> CurrentKeybox() {
    static std::mutex mu;
    static std::shared_ptr<const keylens::attest::Keybox> cached;
    static int64_t retry_after = 0;

    std::lock_guard<std::mutex> lock(mu);
    const int64_t now = NowMs();
    if (cached && (cached->not_after_ms() == 0 || now < cached->not_after_ms())) {
        return cached;
    }
    if (now < retry_after) return nullptr;

    std::string detail;
    auto fresh = keylens::attest::Keybox::FromDefaultLocations(&detail);
    if (fresh == nullptr) {
        retry_after = now + 60 * 1000;
        LOGW("no usable keybox (%s); attestation passthrough", detail.c_str());
        return nullptr;
    }
    if (fresh->not_after_ms() != 0 && now >= fresh->not_after_ms()) {
        // Never emit a chain that is already past the keybox leaf's notAfter.
        retry_after = now + 60 * 1000;
        LOGW("keybox from %s expired at %lld; attestation passthrough", detail.c_str(),
             static_cast<long long>(fresh->not_after_ms()));
        return nullptr;
    }
    cached = std::shared_ptr<const keylens::attest::Keybox>(std::move(fresh));
    LOGI("keybox loaded from %s, not_after=%lld", detail.c_str(),
         static_cast<long long>(cached->not_after_ms()));
    return cached;
}

void RewriteChain(std::vector<Certificate>* certs) {
    if (certs == nullptr || certs->size() < 2) return;  // self-signed: nothing to re-root

    std::vector<std::string> tee_chain;
    tee_chain.reserve(certs->size());
    for (const auto& c : *certs) {
        tee_chain.emplace_back(reinterpret_cast<const char*>(c.encodedCertificate.data()),
                               c.encodedCertificate.size());
    }
    if (!keylens::attest::LooksLikeCertificateChain(tee_chain)) {
        LOGE("generate/import returned a non-DER chain; passthrough");
        return;
    }

    auto kb = CurrentKeybox();
    if (!kb) return;

    std::vector<std::string> out;
    std::string err;
    if (!kb->ReplaceChain(tee_chain, &out, &err)) {
        LOGE("keybox chain rewrite failed: %s", err.c_str());
        return;
    }

    certs->clear();
    certs->reserve(out.size());
    for (auto& der : out) {
        Certificate c;
        c.encodedCertificate.assign(
            reinterpret_cast<const uint8_t*>(der.data()),
            reinterpret_cast<const uint8_t*>(der.data()) + der.size());
        certs->push_back(std::move(c));
    }
}

// Wraps the vendor device and only rewrites attestation-producing calls.
class KeyboxDevice : public IKeyMintDeviceDelegator {
  public:
    explicit KeyboxDevice(std::shared_ptr<IKeyMintDevice> impl)
        : IKeyMintDeviceDelegator(std::move(impl)) {}

    ::ndk::ScopedAStatus generateKey(
        const std::vector<KeyParameter>& keyParams,
        const std::optional<AttestationKey>& attestationKey,
        KeyCreationResult* out) override {
        auto status = IKeyMintDeviceDelegator::generateKey(keyParams, attestationKey, out);
        if (status.isOk() && out != nullptr) RewriteChain(&out->certificateChain);
        return status;
    }

    ::ndk::ScopedAStatus importKey(
        const std::vector<KeyParameter>& keyParams, KeyFormat keyFormat,
        const std::vector<uint8_t>& keyData,
        const std::optional<AttestationKey>& attestationKey,
        KeyCreationResult* out) override {
        auto status = IKeyMintDeviceDelegator::importKey(keyParams, keyFormat, keyData,
                                                         attestationKey, out);
        if (status.isOk() && out != nullptr) RewriteChain(&out->certificateChain);
        return status;
    }
};

Factory real_factory() {
    static Factory fn = []() -> Factory {
        // 原库由模块覆盖到这个名字下（内容与厂商原库逐字节一致）。
        void* h = dlopen("/vendor/lib64/libqtikeymint-orig.so", RTLD_NOW | RTLD_LOCAL);
        if (h == nullptr) {
            LOGE("open orig: %s", dlerror());
            return nullptr;
        }
        void* sym = dlsym(h, "_ZN4aidl7android8hardware8security7keymint19CreateKeyMintDeviceENS3_13SecurityLevelE");
        if (sym == nullptr) {
            LOGE("dlsym orig factory: %s", dlerror());
            return nullptr;
        }
        return reinterpret_cast<Factory>(sym);
    }();
    return fn;
}

}  // namespace

// Hidden-visibility builds must keep exactly this entry point visible: it is the
// symbol the vendor KeyMint shell looks up.
__attribute__((visibility("default")))
std::shared_ptr<IKeyMintDevice> CreateKeyMintDevice(SecurityLevel level) {
    Factory fn = real_factory();
    if (fn == nullptr) return nullptr;
    std::shared_ptr<IKeyMintDevice> real = fn(level);
    if (real == nullptr) return nullptr;
    // AIDL's SharedRefBase hides operator new, so use its factory.
    return ::ndk::SharedRefBase::make<KeyboxDevice>(std::move(real));
}

}  // namespace aidl::android::hardware::security::keymint
