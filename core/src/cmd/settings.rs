//! 设置类命令：自动同步开关。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

pub fn run(name: &str, _args: &Args, paths: &Paths) -> Result<J> {
    let flag = paths.file("autosync_off");
    let on = match name {
        "autosync-on" => true,
        "autosync-off" => false,
        other => unreachable!("settings::run {other}"),
    };
    if on {
        let _ = std::fs::remove_file(&flag);
    } else if !flag.exists() {
        state::write_atomic(&flag, b"1\n", "root:root", 0o600, None)
            .map_err(|e| Error::io("写 autosync_off", e))?;
    }
    let mut d = J::obj();
    d.str("autosync", if on { "on" } else { "off" });
    Ok(d)
}
