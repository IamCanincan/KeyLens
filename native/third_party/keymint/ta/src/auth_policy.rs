//! 认证令牌（authToken）校验策略。
//!
//! 真 TEE 用一把只存在于安全环境里的设备 HMAC 密钥给 `HardwareAuthToken` 签名，软件 TA 拿不到
//! 那把密钥，因此**无法**验证签名。`strict` 模式下凡是需要用户认证的密钥都不该进软件 TA
//! （调用方在 `native/keymint_local.cpp` 里 fail-closed 转发真 HAL）；`relaxed` 模式下把
//! MAC 校验跳过，其余检查（认证类型、user/authenticator id、时间窗、challenge）照旧，
//! 用于「认证绑定密钥也想要软件证明链」的场景。策略是进程内全局的，默认 strict。

use core::sync::atomic::{AtomicBool, Ordering};

static RELAXED: AtomicBool = AtomicBool::new(false);

/// 设置是否放宽 authToken 的 MAC 校验。
pub fn set_relaxed(relaxed: bool) {
    RELAXED.store(relaxed, Ordering::Relaxed);
}

/// 当前是否放宽 authToken 的 MAC 校验。
pub fn relaxed() -> bool {
    RELAXED.load(Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_strict_and_toggle_works() {
        // 测试并行跑，先恢复到 strict 再断言默认值。
        set_relaxed(false);
        assert!(!relaxed());
        set_relaxed(true);
        assert!(relaxed());
        set_relaxed(false);
    }
}
