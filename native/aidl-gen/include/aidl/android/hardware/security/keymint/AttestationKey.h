/*
 * This file is auto-generated.  DO NOT MODIFY.
 * Using: C:\\Users\\20653\\AppData\\Local\\Android\\Sdk\\build-tools\\36.0.0\\aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\secureclock\\aidl -I D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\sharedsecret\\aidl -o D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\src -h D:\\Github\\ Repositories\\KeyLens\\native\\out\\aidl-gen\\include D:\\Github\\ Repositories\\KeyLens\\native\\third_party\\interfaces\\security\\keymint\\aidl\\android\\hardware\\security\\keymint\\AttestationKey.aidl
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
#include <aidl/android/hardware/security/keymint/KeyParameter.h>
#ifdef BINDER_STABILITY_SUPPORT
#include <android/binder_stability.h>
#endif  // BINDER_STABILITY_SUPPORT

namespace aidl::android::hardware::security::keymint {
class KeyParameter;
}  // namespace aidl::android::hardware::security::keymint
namespace aidl {
namespace android {
namespace hardware {
namespace security {
namespace keymint {
class AttestationKey {
public:
  typedef std::false_type fixed_size;
  static const char* descriptor;

  std::vector<uint8_t> keyBlob;
  std::vector<::aidl::android::hardware::security::keymint::KeyParameter> attestKeyParams;
  std::vector<uint8_t> issuerSubjectName;

  binder_status_t readFromParcel(const AParcel* parcel);
  binder_status_t writeToParcel(AParcel* parcel) const;

  inline bool operator==(const AttestationKey& _rhs) const {
    return std::tie(keyBlob, attestKeyParams, issuerSubjectName) == std::tie(_rhs.keyBlob, _rhs.attestKeyParams, _rhs.issuerSubjectName);
  }
  inline bool operator<(const AttestationKey& _rhs) const {
    return std::tie(keyBlob, attestKeyParams, issuerSubjectName) < std::tie(_rhs.keyBlob, _rhs.attestKeyParams, _rhs.issuerSubjectName);
  }
  inline bool operator!=(const AttestationKey& _rhs) const {
    return !(*this == _rhs);
  }
  inline bool operator>(const AttestationKey& _rhs) const {
    return _rhs < *this;
  }
  inline bool operator>=(const AttestationKey& _rhs) const {
    return !(*this < _rhs);
  }
  inline bool operator<=(const AttestationKey& _rhs) const {
    return !(_rhs < *this);
  }

  static const ::ndk::parcelable_stability_t _aidl_stability = ::ndk::STABILITY_VINTF;
  inline std::string toString() const {
    std::ostringstream _aidl_os;
    _aidl_os << "AttestationKey{";
    _aidl_os << "keyBlob: " << ::android::internal::ToString(keyBlob);
    _aidl_os << ", attestKeyParams: " << ::android::internal::ToString(attestKeyParams);
    _aidl_os << ", issuerSubjectName: " << ::android::internal::ToString(issuerSubjectName);
    _aidl_os << "}";
    return _aidl_os.str();
  }
};
}  // namespace keymint
}  // namespace security
}  // namespace hardware
}  // namespace android
}  // namespace aidl
