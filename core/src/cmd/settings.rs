//! 设置类命令：自动同步开关（单命令 + `mode=`）。
//!
//! 以前只有 `autosync-on` / `autosync-off`，想看当前状态得靠猜或翻文件；
//! 现在 `autosync` 不带参数就是读，带 `mode=on|off` 才写。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

pub fn run(_name: &str, args: &Args, paths: &Paths) -> Result<J> {
    let flag = paths.file("autosync_off");
    let mut d = J::obj();
    match args.get("mode").as_deref() {
        None => {
            d.str("autosync", if flag.exists() { "off" } else { "on" });
            Ok(d)
        }
        Some("on") => {
            let _ = std::fs::remove_file(&flag);
            d.str("autosync", "on");
            Ok(d)
        }
        Some("off") => {
            if !flag.exists() {
                state::write_atomic(&flag, b"1\n", "root:root", 0o600, None)
                    .map_err(|e| Error::io("写 autosync_off", e))?;
            }
            d.str("autosync", "off");
            Ok(d)
        }
        Some(other) => Err(Error::Usage(format!(
            "autosync 的 mode 只能是 on / off，收到 {other}"
        ))),
    }
}
