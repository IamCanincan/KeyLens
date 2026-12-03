//! `app-meta`：把包名换成「显示名 + 图标」，给 WebUI 的名单页用。
//!
//! core 是静态 musl 的 Rust 程序，没有 PackageManager；WebView 里也没有包管理 API。
//! 所以借 `app_process` 跑 `bin/klapps.dex`（见 `native/klapps/src/com/keylens/KlApps.java`）：
//! 它从 ActivityThread 的系统上下文拿到 PackageManager，输出 JSON 数组。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;

/// 一次最多问 400 个包：命令行参数有上限，而且整页也用不了更多。
const MAX_PKGS: usize = 400;

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "app-meta" => app_meta(args, paths),
        other => unreachable!("appmeta::run {other}"),
    }
}

fn app_meta(args: &Args, paths: &Paths) -> Result<J> {
    let raw = args.get("pkgs").unwrap_or_else(|| "").trim();
    let raw = if raw.is_empty() { args.positional().join(",") } else { raw.to_string() };
    let mut pkgs: Vec<String> = raw
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    pkgs.sort();
    pkgs.dedup();
    if pkgs.len() > MAX_PKGS {
        pkgs.truncate(MAX_PKGS);
    }
    if pkgs.is_empty() {
        return Err(Error::Usage("app-meta 需要 pkgs=<逗号分隔的包名>".into()));
    }

    let dex = paths.file("bin_klapps");
    if !dex.exists() {
        return Err(Error::Usage(format!(
            "缺 {}（模块里的应用信息旁路工具没装）",
            dex.display()
        )));
    }

    // 设备上 app_process 的常规用法：CLASSPATH 指到 dex，第二个参数是进程名。
    // icons=0 只取显示名：首屏先要名字，图标按可视区再分批补（见 targets.js）。
    let labels_only = matches!(args.get("icons").as_deref(), Some("0") | Some("false"));
    let mut cmd = std::process::Command::new("/system/bin/app_process");
    cmd.env("CLASSPATH", &dex).arg("/system").arg("com.keylens.KlApps");
    if labels_only {
        cmd.arg("--labels");
    }
    let out = cmd
        .args(&pkgs)
        .output()
        .map_err(|e| Error::io("调 app_process 取应用信息", e))?;

    let body = String::from_utf8_lossy(&out.stdout);
    let body = body.trim();
    if !body.starts_with('[') {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(Error::Io(format!(
            "app_process 没给出应用信息（exit={:?}）：{}",
            out.status.code(),
            err.trim().chars().take(160).collect::<String>()
        )));
    }

    let mut d = J::obj();
    d.uint("count", pkgs.len() as u64).raw("apps", body);
    Ok(d)
}
