/*
 * This file is auto-generated.  DO NOT MODIFY.
 * Using: C:\\Users\\20653\\AppData\\Local\\Android\\Sdk\\build-tools\\36.0.0\\aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl -o D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\src -h D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\include D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl\\android\\hardware\\security\\secureclock\\ISecureClock.aidl
 *
 * DO NOT CHECK THIS FILE INTO A CODE TREE (e.g. git, etc..).
 * ALWAYS GENERATE THIS FILE FROM UPDATED AIDL COMPILER
 * AS A BUILD INTERMEDIATE ONLY. THIS IS NOT SOURCE CODE.
 */
#pragma once

#include "aidl/android/hardware/security/secureclock/ISecureClock.h"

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
namespace secureclock {
class BnSecureClock : public ::ndk::BnCInterface<ISecureClock> {
public:
  BnSecureClock();
  virtual ~BnSecureClock();
protected:
  ::ndk::SpAIBinder createBinder() override;
private:
};
class ISecureClockDelegator : public BnSecureClock {
public:
  explicit ISecureClockDelegator(const std::shared_ptr<ISecureClock> &impl) : _impl(impl) {
  }

  ::ndk::ScopedAStatus generateTimeStamp(int64_t in_challenge, ::aidl::android::hardware::security::secureclock::TimeStampToken* _aidl_return) override {
    return _impl->generateTimeStamp(in_challenge, _aidl_return);
  }
protected:
private:
  std::shared_ptr<ISecureClock> _impl;
};

}  // namespace secureclock
}  // namespace security
}  // namespace hardware
}  // namespace android
}  // namespace aidl
