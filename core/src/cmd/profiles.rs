//! profile：按应用身份覆盖的读 / 写 / 删。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::profiles;

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "profile" => profile(args, paths),
        other => unreachable!("profiles::run {other}"),
    }
}

fn quote(s: &str) -> String {
    let mut out = String::from("\"");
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

fn pairs_json(pairs: &[(String, String)]) -> String {
    let items: Vec<String> = pairs
        .iter()
        .map(|(k, v)| format!("{{\"key\":{},\"value\":{}}}", quote(k), quote(v)))
        .collect();
    format!("[{}]", items.join(","))
}

fn items_json(items: &[(String, Vec<(String, String)>)]) -> String {
    let rows: Vec<String> = items
        .iter()
        .map(|(pkg, pairs)| format!("{{\"pkg\":{},\"fields\":{}}}", quote(pkg), pairs_json(pairs)))
        .collect();
    format!("[{}]", rows.join(","))
}

fn profile(args: &Args, paths: &Paths) -> Result<J> {
    let pkg = args
        .get("pkg")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(pkg) = pkg {
        if args.flag("del") {
            let removed = profiles::remove(paths, &pkg)?;
            let _ = crate::identity::write_uid_patch(paths);
            let mut d = J::obj();
            d.str("pkg", &pkg)
                .boolean("removed", removed)
                .str("note", "新启动的应用立即按全局身份走");
            return Ok(d);
        }
        let payload = args
            .get("data")
            .or_else(|| args.positional().first().map(String::as_str));
        if let Some(b64) = payload {
            let decoded = crate::b64::decode(b64)
                .ok_or_else(|| Error::Usage("profile 的 data 不是合法 base64".into()))?;
            let text = String::from_utf8(decoded)
                .map_err(|_| Error::Usage("profile 的 data 不是 UTF-8".into()))?;
            let count = profiles::save(paths, &pkg, &text)?;
            let _ = crate::identity::write_uid_patch(paths);
            let mut d = J::obj();
            d.str("pkg", &pkg)
                .boolean("saved", true)
                .uint("fields", count as u64)
                .str("note", "新启动的应用立即按这个覆盖走；只影响它自己，不动证词");
            return Ok(d);
        }
        if !profiles::valid_pkg(&pkg) {
            return Err(Error::Usage(format!("包名不合法：{pkg:?}")));
        }
        let pairs = profiles::get(paths, &pkg);
        let mut d = J::obj();
        if pairs.is_empty() {
            d.uint("count", 0).str("pkg", &pkg).raw("profiles", "[]");
        } else {
            d.uint("count", 1)
                .str("pkg", &pkg)
                .raw("profiles", &items_json(&[(pkg.clone(), pairs)]));
        }
        return Ok(d);
    }

    let items = profiles::list(paths);
    let mut d = J::obj();
    d.uint("count", items.len() as u64)
        .raw("profiles", &items_json(&items));
    Ok(d)
}
