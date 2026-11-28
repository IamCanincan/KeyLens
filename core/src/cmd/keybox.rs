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
            let file = args
                .get("path")
                .or_else(|| args.positional().first().map(String::as_str))
                .ok_or_else(|| Error::Usage("keybox-import 需要 path=<设备上的 XML>".into()))?;
            keybox::save_file(paths, file, args.get("name"))
        }
        "keybox-use" => keybox::use_name(paths, args.req("name")?, args.flag("force")),
        "keybox-verify" => keybox::verify(paths, args.get("name")),
        "keybox-next" => keybox::next(paths),
        "keybox-delete" => keybox::delete(paths, args.req("name")?),
        "keybox-prune" => Ok(keybox::prune_json(paths)),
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
