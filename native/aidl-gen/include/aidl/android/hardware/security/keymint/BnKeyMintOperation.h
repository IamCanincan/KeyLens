/*
 * This file is auto-generated.  DO NOT MODIFY.
 * Using: C:\\Users\\20653\\AppData\\Local\\Android\\Sdk\\build-tools\\36.0.0\\aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl -o D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\src -h D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\include D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl\\android\\hardware\\security\\keymint\\IKeyMintOperation.aidl
 *
 * DO NOT CHECK THIS FILE INTO A CODE TREE (e.g. git, etc..).
 * ALWAYS GENERATE THIS FILE FROM UPDATED AIDL COMPILER
 * AS A BUILD INTERMEDIATE ONLY. THIS IS NOT SOURCE CODE.
 */
#pragma once

#include "aidl/android/hardware/security/keymint/IKeyMintOperation.h"

#include <android/binder_ibinder.h>
#include <cassert>

#ifndef __BIONIC__
#ifndef __assert2
#define __assert2(a,b,c,d) ((void)0)
#endif
#endif

namespace aidl {
namespace android {
namespace hardware {
namespace security {
namespace keymint {
class BnKeyMintOperation : public ::ndk::BnCInterface<IKeyMintOperation> {
public:
  BnKeyMintOperation();
  virtual ~BnKeyMintOperation();
protected:
  ::ndk::SpAIBinder createBinder() override;
private:
};
class IKeyMintOperationDelegator : public BnKeyMintOperation {
public:
  explicit IKeyMintOperationDelegator(const std::shared_ptr<IKeyMintOperation> &impl) : _impl(impl) {
  }

  ::ndk::ScopedAStatus updateAad(const std::vector<uint8_t>& in_input, const std::optional<::aidl::android::hardware::security::keymint::HardwareAuthToken>& in_authToken, const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>& in_timeStampToken) override {
    return _impl->updateAad(in_input, in_authToken, in_timeStampToken);
  }
  ::ndk::ScopedAStatus update(const std::vector<uint8_t>& in_input, const std::optional<::aidl::android::hardware::security::keymint::HardwareAuthToken>& in_authToken, const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>& in_timeStampToken, std::vector<uint8_t>* _aidl_return) override {
    return _impl->update(in_input, in_authToken, in_timeStampToken, _aidl_return);
  }
  ::ndk::ScopedAStatus finish(const std::optional<std::vector<uint8_t>>& in_input, const std::optional<std::vector<uint8_t>>& in_signature, const std::optional<::aidl::android::hardware::security::keymint::HardwareAuthToken>& in_authToken, const std::optional<::aidl::android::hardware::security::secureclock::TimeStampToken>& in_timestampToken, const std::optional<std::vector<uint8_t>>& in_confirmationToken, std::vector<uint8_t>* _aidl_return) override {
    return _impl->finish(in_input, in_signature, in_authToken, in_timestampToken, in_confirmationToken, _aidl_return);
  }
  ::ndk::ScopedAStatus abort() override {
    return _impl->abort();
  }
protected:
private:
  std::shared_ptr<IKeyMintOperation> _impl;
};

}  // namespace keymint
}  // namespace security
}  // namespace hardware
}  // namespace android
}  // namespace aidl
