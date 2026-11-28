/*
 * This file is auto-generated.  DO NOT MODIFY.
 * Using: C:\\Users\\20653\\AppData\\Local\\Android\\Sdk\\build-tools\\36.0.0\\aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl -o D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\src -h D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\include D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl\\android\\hardware\\security\\sharedsecret\\ISharedSecret.aidl
 *
 * DO NOT CHECK THIS FILE INTO A CODE TREE (e.g. git, etc..).
 * ALWAYS GENERATE THIS FILE FROM UPDATED AIDL COMPILER
 * AS A BUILD INTERMEDIATE ONLY. THIS IS NOT SOURCE CODE.
 */
#pragma once

#include "aidl/android/hardware/security/sharedsecret/ISharedSecret.h"

#include <android/binder_ibinder.h>

namespace aidl {
namespace android {
namespace hardware {
namespace security {
namespace sharedsecret {
class BpSharedSecret : public ::ndk::BpCInterface<ISharedSecret> {
public:
  explicit BpSharedSecret(const ::ndk::SpAIBinder& binder);
  virtual ~BpSharedSecret();

  ::ndk::ScopedAStatus getSharedSecretParameters(::aidl::android::hardware::security::sharedsecret::SharedSecretParameters* _aidl_return) override;
  ::ndk::ScopedAStatus computeSharedSecret(const std::vector<::aidl::android::hardware::security::sharedsecret::SharedSecretParameters>& in_params, std::vector<uint8_t>* _aidl_return) override;
};
}  // namespace sharedsecret
}  // namespace security
}  // namespace hardware
}  // namespace android
}  // namespace aidl
