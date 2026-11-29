//! 更新：查渠道/Release、下载 ZIP、交给 ksud 安装。
//!
//! 两条来源，按顺序尝试：
//!   1. 模块自己的渠道：`module.prop` 里的 `updateJson=`（KernelSU 官方更新渠道格式）；
//!   2. GitHub Release：`releases/latest` 里的 ZIP 资产。
//!
//! 网络访问统一走 `curl`（没有时明确报错而不是静默失败）。代理由用户环境决定，这里不写死。

use std::process::Command;

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

const API: &str = "https://api.github.com/repos/IamCanincan/KeyLens/releases/latest";

fn curl(url: &str, out: Option<&std::path::Path>) -> Result<Vec<u8>> {
    let mut cmd = Command::new("curl");
    cmd.arg("-fsSL").arg("--max-time").arg("60").arg(url);
    if let Some(p) = out {
        cmd.arg("-o").arg(p);
    }
    let out = cmd
        .output()
        .map_err(|e| Error::BadState(format!("curl 不可用：{e}")))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(Error::BadState(format!("下载失败：{}", err.trim())));
    }
    Ok(out.stdout)
}

fn field<'a>(json: &'a str, key: &str) -> Option<&'a str> {
    let pat = format!("\"{key}\"");
    let start = json.find(&pat)? + pat.len();
    let rest = json[start..].trim_start();
    let rest = rest.strip_prefix(':')?;
    let rest = rest.trim_start();
    let rest = rest.strip_prefix('"')?;
    let end = rest.find('"')?;
    Some(&rest[..end])
}

fn num_field(json: &str, key: &str) -> Option<u64> {
    let pat = format!("\"{key}\"");
    let start = json.find(&pat)? + pat.len();
    let rest = json[start..].trim_start();
    let rest = rest.strip_prefix(':')?;
    let rest = rest.trim_start();
    let end = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    rest[..end].parse().ok()
}

/// 从 `module.prop` 里取 `updateJson=`，作为第一优先的更新渠道。
pub fn channel_url(paths: &Paths) -> Option<String> {
    let text = state::read_text(&paths.moddir.join("module.prop"))?;
    for line in text.lines() {
        if let Some((k, v)) = line.split_once('=') {
            if k.trim() == "updateJson" {
                let url = v.trim();
                if url.starts_with("http") || url.starts_with("file://") {
                    return Some(url.to_string());
                }
            }
        }
    }
    None
}

/// 解析渠道 JSON（KernelSU `update.json`：version / versionCode / zipUrl / sha256）。
pub struct Channel {
    pub version: String,
    pub code: u64,
    pub zip: String,
    pub sha256: String,
}

pub fn parse_channel(text: &str) -> Option<Channel> {
    let zip = field(text, "zipUrl").unwrap_or("").to_string();
    if zip.is_empty() {
        return None;
    }
    Some(Channel {
        version: field(text, "version").unwrap_or("unknown").to_string(),
        code: num_field(text, "versionCode").unwrap_or(0),
        zip,
        sha256: field(text, "sha256").unwrap_or("").to_string(),
    })
}

/// 解析 GitHub Release（tag_name / browser_download_url）。
pub struct Release {
    pub version: String,
    pub zip: String,
}

pub fn parse_release(text: &str) -> Option<Release> {
    let version = field(text, "tag_name").unwrap_or("").trim_start_matches('v').to_string();
    let zip = zip_url(text)?;
    Some(Release { version, zip })
}

/// GitHub 的 API 是「冒号后带空格」的排版，之前按 `"browser_download_url":"` 精确切，
/// 真机上永远匹配不到 → 明明有 ZIP 也报「没有 ZIP 资产」。改成先找键、再找紧跟着的 URL。
fn zip_url(text: &str) -> Option<String> {
    const KEY: &str = "\"browser_download_url\"";
    let mut rest = text;
    while let Some(i) = rest.find(KEY) {
        let after = &rest[i + KEY.len()..];
        // 跳过 `:` 与空白，URL 在下一个引号对里。
        let Some(q1) = after.find('"') else { break };
        let body = &after[q1 + 1..];
        let Some(q2) = body.find('"') else { break };
        let url = &body[..q2];
        if url.starts_with("http") && url.ends_with(".zip") {
            return Some(url.to_string());
        }
        rest = body;
    }
    None
}

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "update-fetch" => fetch(paths),
        "update-install" => install(args, paths),
        other => unreachable!("update::run {other}"),
    }
}

fn resolve(paths: &Paths) -> Result<(String, u64, String, String, &'static str)> {
    // 1) 渠道
    if let Some(url) = channel_url(paths) {
        if let Ok(body) = curl(&url, None) {
            if let Some(c) = parse_channel(&String::from_utf8_lossy(&body)) {
                return Ok((c.version, c.code, c.zip, c.sha256, "channel"));
            }
        }
    }
    // 2) GitHub Release（没有 versionCode，按版本号字符串比较）
    let body = curl(API, None)?;
    let text = String::from_utf8_lossy(&body);
    let rel = parse_release(&text).ok_or_else(|| {
        Error::BadState(
            "最新的 release 里没有 ZIP 资产：发版时要上传 dist/KeyLens-*.zip；\
             也可以把 update.json 放到 module.prop 的 updateJson 指向的位置"
                .into(),
        )
    })?;
    let code = parse_version_code(&rel.version);
    Ok((rel.version, code, rel.zip, String::new(), "release"))
}

fn parse_version_code(v: &str) -> u64 {
    // v5.0.0 → 5_000_000；只用主次修订三段，够比较新旧
    let mut parts = v.split('.');
    let major: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let patch: u64 = parts
        .next()
        .and_then(|s| s.split('-').next())
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    major * 1_000_000 + minor * 1_000 + patch
}

fn fetch(paths: &Paths) -> Result<J> {
    let (version, code, url, sha, source) = resolve(paths)?;
    let (installed_version, installed_code) = crate::cmd::status::module_version(paths);
    let available = code > installed_code;
    let mut d = J::obj();
    d.str("source", source)
        .str("version", &version)
        .uint("version_code", code)
        .str("url", &url)
        .str("sha256", &sha)
        .str("installed_version", &installed_version)
        .uint("installed_code", installed_code)
        .boolean("available", available);
    if !available {
        return Ok(d);
    }
    let dest = paths.file("update_cache");
    if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let body = curl(&url, None)?;
    state::write_atomic(&dest, &body, "root:root", 0o600, None)
        .map_err(|e| Error::io("写更新缓存", e))?;
    d.str("saved", &dest.to_string_lossy())
        .uint("bytes", body.len() as u64);
    Ok(d)
}

fn install(args: &Args, paths: &Paths) -> Result<J> {
    let dest = paths.file("update_cache");
    if let Some(url) = args.get("url") {
        let body = curl(url, None)?;
        state::write_atomic(&dest, &body, "root:root", 0o600, None)
            .map_err(|e| Error::io("写更新缓存", e))?;
    }
    if !dest.exists() {
        // 缓存没了就自己下一次（用户可能清过 /data/local/tmp 或换过机）
        let (_, _, url, _, _) = resolve(paths)?;
        let body = curl(&url, None)?;
        state::write_atomic(&dest, &body, "root:root", 0o600, None)
            .map_err(|e| Error::io("写更新缓存", e))?;
    }
    let out = Command::new("ksud")
        .arg("module")
        .arg("install")
        .arg(&dest)
        .output()
        .map_err(|e| Error::BadState(format!("ksud 不可用：{e}")))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(Error::BadState(format!("安装失败：{}", err.trim())));
    }
    let mut d = J::obj();
    d.boolean("installed", true)
        .str("zip", &dest.to_string_lossy())
        .str("how", "ksud");
    Ok(d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_channel() {
        let text = r#"{"version":"v5.0.0","versionCode":2026112800,"zipUrl":"https://x/KeyLens-v5.0.0.zip","sha256":"ab"}"#;
        let c = parse_channel(text).expect("channel");
        assert_eq!(c.version, "v5.0.0");
        assert_eq!(c.code, 2026112800);
        assert_eq!(c.zip, "https://x/KeyLens-v5.0.0.zip");
        assert_eq!(c.sha256, "ab");
    }

    #[test]
    fn parses_pretty_printed_channel() {
        // build.sh 写 update.json 时是 indent=2，冒号后带空格；解析必须容忍空白。
        let text = "{\n  \"version\": \"v5.0.0\",\n  \"versionCode\": 2026112800,\n  \"zipUrl\": \"https://x/a.zip\"\n}";
        let c = parse_channel(text).expect("channel");
        assert_eq!(c.version, "v5.0.0");
        assert_eq!(c.code, 2026112800);
        assert_eq!(c.zip, "https://x/a.zip");
    }

    #[test]
    fn rejects_channel_without_zip() {
        assert!(parse_channel(r#"{"version":"v5"}"#).is_none());
    }

    #[test]
    fn parses_release_zip_asset() {
        let text = r#"{"tag_name":"v5.0.0","assets":[{"browser_download_url":"https://x/a.zip"}]}"#;
        let r = parse_release(text).expect("release");
        assert_eq!(r.version, "5.0.0");
        assert_eq!(r.zip, "https://x/a.zip");
    }

    #[test]
    fn version_code_ordering() {
        assert!(parse_version_code("5.0.0") > parse_version_code("4.0.0"));
        assert!(parse_version_code("5.1.0") > parse_version_code("5.0.9"));
        assert_eq!(parse_version_code("5.0.0"), 5_000_000);
        assert_eq!(parse_version_code("5.0.0-beta"), 5_000_000);
    }

    #[test]
    fn channel_url_from_module_prop() {
        let dir = std::env::temp_dir().join(format!("kl-upd-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("mod")).unwrap();
        std::fs::write(
            dir.join("mod/module.prop"),
            "id=keylens\nupdateJson=https://raw.githubusercontent.com/x/y/main/update.json\n",
        )
        .unwrap();
        let paths = Paths {
            moddir: dir.join("mod"),
            home: dir.join("home"),
            ks: dir.join("ks"),
        };
        assert_eq!(
            channel_url(&paths).as_deref(),
            Some("https://raw.githubusercontent.com/x/y/main/update.json")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn parses_pretty_printed_release_with_spaces() {
        // GitHub API 实际返回是带空格与换行的排版，不是紧凑 JSON。
        let text = r#"{
  "tag_name": "v5.0.1",
  "assets": [
    {
      "browser_download_url": "https://github.com/IamCanincan/KeyLens/releases/download/v5.0.1/KeyLens-v5.0.1.zip"
    }
  ]
}"#;
        let r = parse_release(text).expect("release");
        assert_eq!(r.version, "5.0.1");
        assert!(r.zip.ends_with("KeyLens-v5.0.1.zip"), "zip={}", r.zip);
    }
}