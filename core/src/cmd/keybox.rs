//! keybox 六命令：池查询、导入、读原文、热换、轮换、删除。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::keybox;
use crate::paths::Paths;

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "keybox-pool" => keybox::show(paths),
        "keybox-save" => {
            let data = args
                .get("data")
                .or_else(|| args.positional().first().map(String::as_str))
                .ok_or_else(|| Error::Usage("keybox-save 需要 data=<b64 的 XML>".into()))?;
            keybox::save(paths, data, args.get("name"))
        }
        "keybox-read" => {
            let name = args
                .get("name")
                .ok_or_else(|| Error::Usage("keybox-read 需要 name=<池内文件名>".into()))?;
            read(name, paths)
        }
        "keybox-import" => {
            // 两种来源：path=<设备上已有文件>，或 url=<https>（模块自己下载到 home 再导入）。
            if let Some(url) = args.get("url") {
                let tmp = paths.home.join(".keybox.download");
                let _ = std::fs::remove_file(&tmp);
                let out = crate::net::command()
                    .arg("--max-time")
                    .arg("45")
                    .arg("-o")
                    .arg(&tmp)
                    .arg(url)
                    .output()
                    .map_err(|e| Error::BadState(format!("curl 不可用：{e}")))?;
                if !out.status.success() {
                    let _ = std::fs::remove_file(&tmp);
                    let err = String::from_utf8_lossy(&out.stderr);
                    return Err(Error::BadState(format!("下载失败：{}", err.trim())));
                }
                let res = keybox::save_file(paths, &tmp.to_string_lossy(), args.get("name"));
                let _ = std::fs::remove_file(&tmp);
                let mut d = res?;
                d.str("source", url);
                return Ok(d);
            }
            let file = args
                .get("path")
                .or_else(|| args.positional().first().map(String::as_str))
                .ok_or_else(|| {
                    Error::Usage("keybox-import 需要 path=<设备上的 XML> 或 url=<https 链接>".into())
                })?;
            keybox::save_file(paths, file, args.get("name"))
        }
        "keybox-use" => keybox::use_name(paths, args.req("name")?, args.flag("force")),
        "keybox-verify" => keybox::verify(paths, args.get("name")),
        "keybox-fetch" => keybox::fetch_sources(paths, args.get("url")),
        "keybox-sources" => match args.get("data") {
            Some(data) => keybox::save_sources(paths, data),
            None => Ok(keybox::show_sources(paths)),
        },
        "keybox-next" => keybox::next(paths),
        "keybox-delete" => keybox::delete(paths, args.req("name")?),
        "keybox-prune" => Ok(keybox::prune_json(paths)),
        "keybox-bind" => {
            let uid = args.int_or("uid", 0).unwrap_or(0);
            keybox::bind(paths, uid, args.get("name"))
        }
        "keybox-bind-list" => keybox::bind_list(paths),
        "keybox-revoke-check" => crate::revoke::run(paths, args.flag("force")),
        other => unreachable!("keybox::run {other}"),
    }
}

/// 原文按 UTF-8 文本返回；不是合法 UTF-8 时退回 base64，避免污染 JSON。
fn read(name: &str, paths: &Paths) -> Result<J> {
    let bytes = keybox::read(paths, name)?;
    let mut d = J::obj();
    d.str("name", name).uint("bytes", bytes.len() as u64);
    match String::from_utf8(bytes.clone()) {
        Ok(text) => {
            d.str("encoding", "utf8").str("keybox", &text);
        }
        Err(_) => {
            d.str("encoding", "base64").str("keybox", &crate::b64::encode(&bytes));
        }
    }
    Ok(d)
}
