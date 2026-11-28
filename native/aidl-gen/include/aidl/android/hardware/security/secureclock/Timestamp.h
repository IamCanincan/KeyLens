/*
 * This file is auto-generated.  DO NOT MODIFY.
 * Using: C:\\Users\\20653\\AppData\\Local\\Android\\Sdk\\build-tools\\36.0.0\\aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl -o D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\src -h D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\include D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl\\android\\hardware\\security\\secureclock\\Timestamp.aidl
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
#include <android/binder_parcelable_utils.h>
#include <android/binder_to_string.h>
#ifdef BINDER_STABILITY_SUPPORT
#include <android/binder_stability.h>
#endif  // BINDER_STABILITY_SUPPORT

namespace aidl {
namespace android {
namespace hardware {
namespace security {
namespace secureclock {
class Timestamp {
public:
  typedef std::false_type fixed_size;
  static const char* descriptor;

  int64_t milliSeconds = 0L;

  binder_status_t readFromParcel(const AParcel* parcel);
  binder_status_t writeToParcel(AParcel* parcel) const;

  inline bool operator==(const Timestamp& _rhs) const {
    return std::tie(milliSeconds) == std::tie(_rhs.milliSeconds);
  }
  inline bool operator<(const Timestamp& _rhs) const {
    return std::tie(milliSeconds) < std::tie(_rhs.milliSeconds);
  }
  inline bool operator!=(const Timestamp& _rhs) const {
    return !(*this == _rhs);
  }
  inline bool operator>(const Timestamp& _rhs) const {
    return _rhs < *this;
  }
  inline bool operator>=(const Timestamp& _rhs) const {
    return !(*this < _rhs);
  }
  inline bool operator<=(const Timestamp& _rhs) const {
    return !(_rhs < *this);
  }

  static const ::ndk::parcelable_stability_t _aidl_stability = ::ndk::STABILITY_VINTF;
  inline std::string toString() const {
    std::ostringstream _aidl_os;
    _aidl_os << "Timestamp{";
    _aidl_os << "milliSeconds: " << ::android::internal::ToString(milliSeconds);
    _aidl_os << "}";
    return _aidl_os.str();
  }
};
}  // namespace secureclock
}  // namespace security
}  // namespace hardware
}  // namespace android
}  // namespace aidl
