/*
 * This file is auto-generated.  DO NOT MODIFY.
 * Using: C:\\Users\\20653\\AppData\\Local\\Android\\Sdk\\build-tools\\36.0.0\\aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl -o D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\src -h D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\include D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl\\android\\hardware\\security\\secureclock\\ISecureClock.aidl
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
#include <aidl/android/hardware/security/secureclock/TimeStampToken.h>
#ifdef BINDER_STABILITY_SUPPORT
#include <android/binder_stability.h>
#endif  // BINDER_STABILITY_SUPPORT

namespace aidl::android::hardware::security::secureclock {
class TimeStampToken;
}  // namespace aidl::android::hardware::security::secureclock
namespace aidl {
namespace android {
namespace hardware {
namespace security {
namespace secureclock {
class ISecureClockDelegator;

class ISecureClock : public ::ndk::ICInterface {
public:
  typedef ISecureClockDelegator DefaultDelegator;
  static const char* descriptor;
  ISecureClock();
  virtual ~ISecureClock();

  static const char* TIME_STAMP_MAC_LABEL;
  static constexpr uint32_t TRANSACTION_generateTimeStamp = FIRST_CALL_TRANSACTION + 0;

  static std::shared_ptr<ISecureClock> fromBinder(const ::ndk::SpAIBinder& binder);
  static binder_status_t writeToParcel(AParcel* parcel, const std::shared_ptr<ISecureClock>& instance);
  static binder_status_t readFromParcel(const AParcel* parcel, std::shared_ptr<ISecureClock>* instance);
  static bool setDefaultImpl(const std::shared_ptr<ISecureClock>& impl);
  static const std::shared_ptr<ISecureClock>& getDefaultImpl();
  virtual ::ndk::ScopedAStatus generateTimeStamp(int64_t in_challenge, ::aidl::android::hardware::security::secureclock::TimeStampToken* _aidl_return) = 0;
private:
  static std::shared_ptr<ISecureClock> default_impl;
};
class ISecureClockDefault : public ISecureClock {
public:
  ::ndk::ScopedAStatus generateTimeStamp(int64_t in_challenge, ::aidl::android::hardware::security::secureclock::TimeStampToken* _aidl_return) override;
  ::ndk::SpAIBinder asBinder() override;
  bool isRemote() override;
};
}  // namespace secureclock
}  // namespace security
}  // namespace hardware
}  // namespace android
}  // namespace aidl
