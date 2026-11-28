#pragma once

#include <memory>

#include <android/binder_ibinder.h>
#include <aidl/android/hardware/security/keymint/IKeyMintDevice.h>

namespace keylens {
std::shared_ptr<::aidl::android::hardware::security::keymint::IKeyMintDevice>
NewLocalDevice(AIBinder* real, void* ta);
}

extern "C" bool keylens_is_target(uid_t uid);
extern "C" void keylens_set_forwarding(bool forwarding);
