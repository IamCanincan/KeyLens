//! 命令分发与参数解析。命令名与元数据在 `registry`，实现按组拆在子模块里。

pub mod attest;
pub mod audit;
pub mod backups;
pub mod contract;
pub mod diag;
pub mod env;
pub mod identity;
pub mod keybox;
pub mod meta;
pub mod profile;
pub mod store;
pub mod props;
pub mod rkp;
pub mod settings;
pub mod status;
pub mod targets;
pub mod update;

use std::collections::BTreeMap;

use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::registry;

#[derive(Debug, Default)]
pub struct Args {
    positional: Vec<String>,
    kv: BTreeMap<String, String>,
}

impl Args {
    pub fn parse(raw: &[String]) -> Args {
        let mut a = Args::default();
        for item in raw {
            match item.split_once('=') {
                Some((k, v)) if !k.is_empty() => {
                    a.kv.insert(k.to_string(), v.to_string());
                }
                _ => a.positional.push(item.clone()),
            }
        }
        a
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.kv.get(key).map(String::as_str)
    }

    pub fn req(&self, key: &str) -> Result<&str> {
        self.get(key)
            .ok_or_else(|| Error::Usage(format!("缺少参数 {key}（用法见 keylens-core contract）")))
    }

    pub fn flag(&self, key: &str) -> bool {
        matches!(self.get(key), Some("1") | Some("true") | Some("yes"))
    }

    pub fn int_or(&self, key: &str, default: i64) -> Result<i64> {
        match self.get(key) {
            None => Ok(default),
            Some(v) => v
                .parse::<i64>()
                .map_err(|_| Error::Usage(format!("{key} 需要整数，收到 {v:?}"))),
        }
    }

    pub fn positional(&self) -> &[String] {
        &self.positional
    }

    /// 把位置参数按契约里声明的顺序绑成命名参数。
    ///
    /// v4 的界面/脚本是 `webui.sh target-meta com.foo` 这种位置传法；v5 契约是
    /// `keylens-core target-meta pkg=com.foo`。两者都认，但命名参数优先。
    pub fn bind_positional(&mut self, cmd: Option<&'static registry::Cmd>) {
        let Some(cmd) = cmd else { return };
        for (i, name) in cmd.args.iter().enumerate() {
            if let Some(v) = self.positional.get(i) {
                if !self.kv.contains_key(name.name) {
                    self.kv.insert(name.name.to_string(), v.clone());
                }
            }
        }
    }

    /// 全部 `k=v`（按 key 排序，便于构造确定性 payload）。
    pub fn kv_pairs(&self) -> impl Iterator<Item = (&str, &str)> {
        self.kv.iter().map(|(k, v)| (k.as_str(), v.as_str()))
    }
}

pub fn dispatch(name: &str, mut args: Args, paths: &Paths) -> Result<J> {
    // 不在契约里的内部命令（boot）单独走，不暴露给 WebUI。
    // boot 会写身份/keybox/名单/库，跟界面写命令抢同一批文件；拿锁但只等一会儿，
    // 免得被正在下载更新的写命令拖住（那时宁可先跑完，各写入都是幂等的）。
    if name == "boot" {
        let _guard = crate::state::Lock::acquire_bounded(&paths.file("lock"), 10_000)
            .map_err(|e| Error::io("获取模块锁", e))?;
        if _guard.is_none() {
            let _ = crate::boot::log(paths, "boot: lock busy >10s, running anyway");
        }
        return crate::boot::run(&args, paths);
    }
    args.bind_positional(registry::find(name));
    let args = &args;
    // 写命令统一持锁；读命令不拿锁（status 在锁被占用时也要能答）。
    // 锁只等 5 秒：keybox 热换要等 hook 回写状态、update-fetch 要等网络，这些命令
    // 持锁几十秒，后来的写命令不该跟着挂住。等不到就照常跑（写盘都是 tmp+rename）。
    let _guard = match registry::find(name) {
        Some(c) if !c.writes.is_empty() => {
            let guard = crate::state::Lock::acquire_bounded(&paths.file("lock"), 5_000)
                .map_err(|e| Error::io("获取模块锁", e))?;
            if guard.is_none() {
                let _ = crate::boot::log(paths, &format!("{name}: lock busy >5s, running anyway"));
            }
            guard
        }
        _ => None,
    };
    match name {
        "contract" => contract::run(),
        "status" => status::run(paths),
        "env" => env::run(paths),
        "backend-info" => meta::backend_info(paths),
        "targets" | "target-meta" | "apps" | "icons" | "restore-apps" | "remove-apps" => {
            targets::run(name, args, paths)
        }
        "identity" | "identity-save" | "identity-scope" | "identity-refresh" => {
            identity::run(name, args, paths)
        }
        n if n.starts_with("profile-") => profile::run(name, args, paths),
        "props" | "props-apply" | "props-on" | "props-off" => props::run(name, args, paths),
        n if n.starts_with("keybox-") => keybox::run(name, args, paths),
        "log" | "clear-log" | "doctor" | "compat" | "auth-token" | "boot-source" => diag::run(name, args, paths),
        "store-check" => crate::cmd::store::run(paths),
        "pi" => crate::pi::run(paths),
        "keys" => {
            if args.flag("all") {
                return crate::keys::resign_targets(
                    paths,
                    args.flag("dry_run"),
                    args.flag("restore"),
                );
            }
            let uid = args
                .int_or("uid", 0)
                .map_err(|_| crate::error::Error::Usage("uid 必须是数字".into()))?;
            if uid <= 0 {
                return Err(crate::error::Error::Usage(
                    "用法：keys uid=<应用 uid> [alias=<别名>] [dry_run=1]，或 keys all=1".into(),
                ));
            }
            crate::keys::resign(
                paths,
                uid,
                args.get("alias"),
                args.flag("dry_run"),
                args.flag("restore"),
            )
        }
        "rkp" => rkp::run(paths),
        "audit" => audit::run(paths, args),
        "attest-log" | "boot-hash" => attest::run(name, args, paths),
        n if n == "backups" || n.starts_with("backup-") => backups::run(name, args, paths),
        "autosync-on" | "autosync-off" => settings::run(name, args, paths),
        "update-fetch" | "update-install" => update::run(name, args, paths),
        other => match registry::find(other) {
            // 已登记但还没迁移：返回 3，壳据此回落到 legacy 实现。
            Some(_) => Err(Error::NotImplemented(format!("{other} 尚未迁移到 v5 核心"))),
            None => Err(Error::Unknown(format!("未知命令 {other}"))),
        },
    }
}
