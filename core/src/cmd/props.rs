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
