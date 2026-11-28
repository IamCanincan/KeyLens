//! `env`：给排障用的环境快照。与 status 分开：status 关心「模块对不对」，
//! env 关心「这台机器长什么样」。全部只读。

use std::fs;

use crate::error::Result;
use crate::json::J;
use crate::paths::Paths;
use crate::sys;

pub fn run(paths: &Paths) -> Result<J> {
    let mut d = J::obj();

    d.obj_with("self", |o| {
        o.opt_int("uid", sys::self_uid().map(|u| u as i64))
            .int("pid", std::process::id() as i64);
        o.str("core_version", env!("CARGO_PKG_VERSION"));
    });

    d.obj_with("paths", |o| {
        o.str("moddir", &paths.moddir.to_string_lossy())
            .str("home", &paths.home.to_string_lossy())
            .str("keystore", &paths.ks.to_string_lossy());
        o.boolean("home_writable", paths.home.exists())
            .boolean("keystore_dir", paths.ks.is_dir());
    });

    let build_prop = "/system/build.prop";
    d.obj_with("system", |o| {
        o.str("android", prop(build_prop, "ro.build.version.release").as_deref().unwrap_or(""));
        o.int(
            "sdk",
            prop(build_prop, "ro.build.version.sdk")
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0),
        );
        o.str("model", prop(build_prop, "ro.product.model").as_deref().unwrap_or(""));
        o.str("device", prop(build_prop, "ro.product.device").as_deref().unwrap_or(""));
        o.str("kernel", &sys::kernel_version().unwrap_or_default());
        o.boolean("selinux", sys::selinux_enforcing().unwrap_or(false));
    });

    d.obj_with("tools", |o| {
        o.boolean("toybox", which("/system/bin/toybox"))
            .boolean("sh", which("/system/bin/sh"))
            .boolean("urandom", fs::metadata("/dev/urandom").is_ok());
    });

    d.boolean("lock_held", std::env::var_os("KL_LOCK_HELD").is_some());
    Ok(d)
}

fn prop(file: &str, key: &str) -> Option<String> {
    sys::read_prop_file(file, key).filter(|s| !s.is_empty())
}

fn which(path: &str) -> bool {
    fs::metadata(path).is_ok()
}
