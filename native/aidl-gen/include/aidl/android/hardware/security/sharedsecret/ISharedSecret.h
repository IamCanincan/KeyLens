/*
 * This file is auto-generated.  DO NOT MODIFY.
 * Using: C:\\Users\\20653\\AppData\\Local\\Android\\Sdk\\build-tools\\36.0.0\\aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl -o D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\src -h D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\include D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl\\android\\hardware\\security\\sharedsecret\\ISharedSecret.aidl
 *
 * DO NOT CHECK THIS FILE INTO A CODE TREE (e.g. git, etc..).
 * ALWAYS GENERATE THIS FILE FROM UPDATED AIDL COMPILER
 * AS A BUILD INTERMEDIATE ONLY. THIS IS NOT SOURCE CODE.
 */
#pragma once

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>
#include <android/binder_interface_utils.h>
#include <aidl/android/hardware/security/sharedsecret/SharedSecretParameters.h>
#ifdef BINDER_STABILITY_SUPPORT
#include <android/binder_stability.h>
#endif  // BINDER_STABILITY_SUPPORT

namespace aidl::android::hardware::security::sharedsecret {
class SharedSecretParameters;
}  // namespace aidl::android::hardware::security::sharedsecret
namespace aidl {
namespace android {
namespace hardware {
namespace security {
namespace sharedsecret {
class ISharedSecretDelegator;

class ISharedSecret : public ::ndk::ICInterface {
public:
  typedef ISharedSecretDelegator DefaultDelegator;
  static const char* descriptor;
  ISharedSecret();
  virtual ~ISharedSecret();

  static const char* KEY_AGREEMENT_LABEL;
  static const char* KEY_CHECK_LABEL;
  static constexpr uint32_t TRANSACTION_getSharedSecretParameters = FIRST_CALL_TRANSACTION + 0;
  static constexpr uint32_t TRANSACTION_computeSharedSecret = FIRST_CALL_TRANSACTION + 1;

  static std::shared_ptr<ISharedSecret> fromBinder(const ::ndk::SpAIBinder& binder);
  static binder_status_t writeToParcel(AParcel* parcel, const std::shared_ptr<ISharedSecret>& instance);
  static binder_status_t readFromParcel(const AParcel* parcel, std::shared_ptr<ISharedSecret>* instance);
  static bool setDefaultImpl(const std::shared_ptr<ISharedSecret>& impl);
  static const std::shared_ptr<ISharedSecret>& getDefaultImpl();
  virtual ::ndk::ScopedAStatus getSharedSecretParameters(::aidl::android::hardware::security::sharedsecret::SharedSecretParameters* _aidl_return) = 0;
  virtual ::ndk::ScopedAStatus computeSharedSecret(const std::vector<::aidl::android::hardware::security::sharedsecret::SharedSecretParameters>& in_params, std::vector<uint8_t>* _aidl_return) = 0;
private:
  static std::shared_ptr<ISharedSecret> default_impl;
};
class ISharedSecretDefault : public ISharedSecret {
public:
  ::ndk::ScopedAStatus getSharedSecretParameters(::aidl::android::hardware::security::sharedsecret::SharedSecretParameters* _aidl_return) override;
  ::ndk::ScopedAStatus computeSharedSecret(const std::vector<::aidl::android::hardware::security::sharedsecret::SharedSecretParameters>& in_params, std::vector<uint8_t>* _aidl_return) override;
  ::ndk::SpAIBinder asBinder() override;
  bool isRemote() override;
};
}  // namespace sharedsecret
}  // namespace security
}  // namespace hardware
}  // namespace android
}  // namespace aidl
