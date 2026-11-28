//! 属性伪装四命令：查询现状、重新应用、开关。

use crate::cmd::Args;
use crate::error::Result;
use crate::json::J;
use crate::paths::Paths;
use crate::props;

pub fn run(name: &str, _args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "props" => props::show(paths),
        "props-apply" => props::apply(paths),
        "props-on" => props::set_masking(paths, true),
        "props-off" => props::set_masking(paths, false),
        other => unreachable!("props::run {other}"),
    }
}

/// 给 doctor 用：17 项里有没有不一致的。
pub fn mismatches(paths: &Paths) -> Vec<String> {
    props::rows(paths)
        .into_iter()
        .filter(|r| r.status() != "ok")
        .map(|r| format!("{}={}", r.name, r.status()))
        .collect()
}
