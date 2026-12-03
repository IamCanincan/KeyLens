//! `app-meta`：把包名换成「显示名 + 图标」，给 WebUI 的名单页用。
//!
//! core 是静态 musl 的 Rust 程序，没有 PackageManager；WebView 里也没有包管理 API。
//! 所以借 `app_process` 跑 `bin/klapps.dex`（见 `native/klapps/src/com/keylens/KlApps.java`）：
//! 它从 ActivityThread 的系统上下文拿到 PackageManager，输出 JSON 数组。
//!
//! 每次起 `app_process` 都要付一次框架冷启动（真机实测 1.9s），所以结果落盘缓存：
//! 命中就不再起进程，只读文件。图标不会天天变，缓存 30 天。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// 一次最多问 400 个包：命令行参数有上限，而且整页也用不了更多。
const MAX_PKGS: usize = 400;

/// 一个包的信息留 30 天：应用换图标是罕见事件，过期的代价只是多起一次进程。
const TTL: Duration = Duration::from_secs(30 * 24 * 3600);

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

    // icons=0 只取显示名：首屏先要名字，图标按可视区再分批补（见 targets.js）。
    let labels_only = matches!(args.get("icons").as_deref(), Some("0") | Some("false"));

    // 先看盘上有没有：命中就不必起 app_process。
    let want_icon = !labels_only;
    let mut cache = load_cache(paths);
    let mut rows: Vec<Meta> = Vec::with_capacity(pkgs.len());
    let mut missing: Vec<&str> = Vec::new();
    for pkg in &pkgs {
        match cache.get(pkg) {
            Some(m) if !want_icon || m.icon_ok => rows.push(m.clone()),
            _ => missing.push(pkg),
        }
    }

    if !missing.is_empty() {
        let now = now_secs();
        for m in fetch(&dex, &missing, labels_only, paths)? {
            let mut m = m;
            m.icon_ok = want_icon;
            m.at = now;
            cache.insert(m.pkg.clone(), m.clone());
            rows.push(m);
        }
        rows.sort_by(|a, b| a.pkg.cmp(&b.pkg));
        write_cache(paths, &cache);
    }

    let mut arr = String::from("[");
    for (i, m) in rows.iter().enumerate() {
        if i > 0 {
            arr.push(',');
        }
        arr.push_str(&m.to_json(labels_only));
    }
    arr.push(']');

    let mut d = J::obj();
    d.uint("count", rows.len() as u64).raw("apps", &arr);
    Ok(d)
}

#[derive(Clone)]
struct Meta {
    pkg: String,
    label: String,
    icon: String,
    /// 图标这次真的问过（`--labels` 模式下拿不到图标，不能当成「已缓存」）。
    icon_ok: bool,
    /// 写入时间（秒），过期的条目重新问。
    at: u64,
}

impl Meta {
    fn to_json(&self, labels_only: bool) -> String {
        format!(
            "{{\"pkg\":{},\"label\":{},\"icon\":\"{}\"}}",
            esc(&self.pkg),
            esc(&self.label),
            if labels_only { "" } else { &self.icon }
        )
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 缓存是一张表，不是每包一个文件：363 个包写 363 次 create+rename，慢在元数据操作上
/// （真机实测冷启动 6.1s，其中一多半耗在这）。整表读写各一次，冷启动回到 app_process 本身的耗时。
///
/// 一行一个包：`pkg<TAB>at<TAB>LI|L<TAB>label<TAB>icon`。label 里的换行/制表符在写入时压平。
fn cache_file(paths: &Paths) -> PathBuf {
    paths.moddir.join("cache").join("appmeta.tsv")
}

fn load_cache(paths: &Paths) -> std::collections::HashMap<String, Meta> {
    let mut out = std::collections::HashMap::new();
    let text = fs::read_to_string(cache_file(paths)).unwrap_or_default();
    let now = now_secs();
    for line in text.lines() {
        let mut it = line.split('\t');
        let pkg = match it.next() {
            Some(p) if !p.is_empty() => p,
            _ => continue,
        };
        let at: u64 = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
        if now.saturating_sub(at) > TTL.as_secs() {
            continue;
        }
        let flags = it.next().unwrap_or("");
        let label = it.next().unwrap_or("").to_string();
        let icon = it.next().unwrap_or("").to_string();
        out.insert(
            pkg.to_string(),
            Meta { pkg: pkg.to_string(), label, icon, icon_ok: flags.contains('I'), at },
        );
    }
    out
}

fn write_cache(paths: &Paths, map: &std::collections::HashMap<String, Meta>) {
    let path = cache_file(paths);
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let mut body = String::with_capacity(map.len() * 400);
    let mut keys: Vec<&String> = map.keys().collect();
    keys.sort();
    for k in keys {
        let m = &map[k];
        let label = m.label.replace(['\t', '\n', '\r'], " ");
        body.push_str(&format!(
            "{}\t{}\t{}\t{}\t{}\n",
            m.pkg,
            m.at,
            if m.icon_ok { "LI" } else { "L" },
            label,
            m.icon
        ));
    }
    let tmp = path.with_extension("tmp");
    if fs::write(&tmp, body).is_ok() {
        let _ = fs::rename(&tmp, &path);
    }
}

fn fetch(dex: &Path, pkgs: &[&str], labels_only: bool, paths: &Paths) -> Result<Vec<Meta>> {
    let _ = paths;
    // 设备上 app_process 的常规用法：CLASSPATH 指到 dex，第二个参数是进程名。
    let mut cmd = std::process::Command::new("/system/bin/app_process");
    cmd.env("CLASSPATH", dex).arg("/system").arg("com.keylens.KlApps");
    if labels_only {
        cmd.arg("--labels");
    }
    let out = cmd
        .args(pkgs)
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
    parse_meta(body)
}

/// `KlApps` 只吐这一个形状：`[{"pkg":"..","label":"..","icon":".."}, ...]`。
/// 为这点结构引入 JSON 解析器不值当，按字段手扫即可。
fn parse_meta(s: &str) -> Result<Vec<Meta>> {
    let b = s.as_bytes();
    let mut i = 0usize;
    let mut out = Vec::new();
    while i < b.len() {
        if b[i] != b'{' {
            i += 1;
            continue;
        }
        i += 1;
        let mut m = Meta { pkg: String::new(), label: String::new(), icon: String::new(), icon_ok: false, at: 0 };
        loop {
            while i < b.len() && b[i] != b'"' && b[i] != b'}' {
                i += 1;
            }
            if i >= b.len() || b[i] == b'}' {
                i += 1;
                break;
            }
            let (key, ni) = read_str(b, i)?;
            i = ni;
            while i < b.len() && b[i] != b':' {
                i += 1;
            }
            i += 1;
            while i < b.len() && b[i].is_ascii_whitespace() {
                i += 1;
            }
            if i >= b.len() || b[i] != b'"' {
                break;
            }
            let (val, ni) = read_str(b, i)?;
            i = ni;
            match key.as_str() {
                "pkg" => m.pkg = val,
                "label" => m.label = val,
                "icon" => m.icon = val,
                _ => {}
            }
            while i < b.len() && b[i] != b',' && b[i] != b'}' {
                i += 1;
            }
            if i < b.len() && b[i] == b'}' {
                i += 1;
                break;
            }
            if i < b.len() {
                i += 1;
            }
        }
        if !m.pkg.is_empty() {
            out.push(m);
        }
    }
    Ok(out)
}

fn read_str(b: &[u8], start: usize) -> Result<(String, usize)> {
    let mut i = start + 1;
    let mut s = String::new();
    while i < b.len() {
        match b[i] {
            b'"' => return Ok((s, i + 1)),
            b'\\' => {
                i += 1;
                if i >= b.len() {
                    break;
                }
                match b[i] {
                    b'n' => s.push('\n'),
                    b'r' => s.push('\r'),
                    b't' => s.push('\t'),
                    b'u' => {
                        if i + 4 >= b.len() {
                            break;
                        }
                        let hex = std::str::from_utf8(&b[i + 1..i + 5]).unwrap_or("");
                        if let Ok(v) = u32::from_str_radix(hex, 16) {
                            if let Some(ch) = char::from_u32(v) {
                                s.push(ch);
                            }
                        }
                        i += 4;
                    }
                    other => s.push(other as char),
                }
                i += 1;
            }
            c => {
                // 非 ASCII 的 UTF-8 直接按字节搬，最后统一从 &str 复制更省事。
                let ch_len = utf8_len(c);
                if i + ch_len <= b.len() {
                    if let Ok(part) = std::str::from_utf8(&b[i..i + ch_len]) {
                        s.push_str(part);
                        i += ch_len;
                        continue;
                    }
                }
                s.push(c as char);
                i += 1;
            }
        }
    }
    Err(Error::Io("app_process 输出的应用信息不是合法 JSON".into()))
}

fn utf8_len(b: u8) -> usize {
    match b {
        0x00..=0x7f => 1,
        0xc0..=0xdf => 2,
        0xe0..=0xef => 3,
        _ => 4,
    }
}

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}
