//! 联网只有一个出口：调系统的 curl（设备上没有 HTTP 客户端库）。
//!
//! 安卓自带的 curl 是 BoringSSL 版，在这台机器上偶尔会撞到
//! `curl: (35) TLS connect error ... OPENSSL_internal:invalid library`：
//! 真机实测同一分钟内一次失败、下一分钟又 200，是假 IP / 代理那一层在抖。
//! 一次失败就退回缓存，用户看到的就是「没联网」，所以统一带上重试参数，
//! 让 curl 自己把连接级失败（含 TLS 握手失败）再试两次。

use std::process::Command;

/// 统一的 curl 参数前缀：静默 + 失败退出码 + 5 秒连接超时 + 两次重试（含握手失败）。
pub fn command() -> Command {
    let mut c = Command::new("curl");
    c.args([
        "-fsSL",
        "--connect-timeout",
        "5",
        "--retry",
        "2",
        "--retry-delay",
        "1",
        "--retry-all-errors",
    ]);
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_flags_are_present() {
        let c = command();
        let args: Vec<String> = c
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(args.iter().any(|a| a == "--retry-all-errors"));
        assert!(args.windows(2).any(|w| w[0] == "--retry" && w[1] == "2"));
    }
}
