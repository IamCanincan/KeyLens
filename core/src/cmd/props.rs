//! 属性伪装命令：查现状、重新应用、开关，都走同一条 `props`。
//!
//! 以前是四条命令（`props` / `props-apply` / `props-on` / `props-off`），
//! 同一件事开了四个入口；现在只有 `props`，动作放在 `mode=` 里：
//! 省略 = 只读，`on` / `off` = 开关，`apply` = 重新应用。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::props;

pub fn run(_name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match args.get("mode").as_deref() {
        None => props::show(paths),
        Some("apply") => props::apply(paths),
        Some("on") => props::set_masking(paths, true),
        Some("off") => props::set_masking(paths, false),
        Some(other) => Err(Error::Usage(format!(
            "props 的 mode 只能是 on / off / apply，收到 {other}"
        ))),
    }
}
