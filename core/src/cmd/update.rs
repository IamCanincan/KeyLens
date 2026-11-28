//! 更新：查 GitHub release、下载 ZIP、交给 ksud 安装。
//!
//! 网络访问统一走 `curl`（设备上 toybox 自带 curl 的不多，但 KernelSU 环境通常有；
//! 没有时明确报错而不是静默失败）。代理由用户自己的环境决定，这里不写死。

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
    let pat = format!("\"{key}\":\"");
    let start = json.find(&pat)? + pat.len();
    let rest = &json[start..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "update-fetch" => fetch(paths),
        "update-install" => install(args, paths),
        other => unreachable!("update::run {other}"),
    }
}

fn fetch(paths: &Paths) -> Result<J> {
    let body = curl(API, None)?;
    let text = String::from_utf8_lossy(&body).to_string();
    let tag = field(&text, "tag_name").unwrap_or_default().to_string();
    let url = text
        .split("\"browser_download_url\":\"")
        .filter_map(|s| s.split('"').next())
        .find(|u| u.ends_with(".zip"))
        .unwrap_or("")
        .to_string();
    if tag.is_empty() || url.is_empty() {
        return Err(Error::BadState("release 里没有 ZIP 资产".into()));
    }
    let dest = paths.file("update_cache");
    if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let body = curl(&url, None)?;
    state::write_atomic(&dest, &body, "root:root", 0o600, None)
        .map_err(|e| Error::io("写更新缓存", e))?;
    let mut d = J::obj();
    d.str("version", &tag)
        .str("url", &url)
        .str("saved", &dest.to_string_lossy())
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
        return Err(Error::NotFound("没有可安装的更新包，先运行 update-fetch".into()));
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
