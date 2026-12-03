//! 目标名单相关命令。名单语义见 `crate::targets`，这里只做输入输出。

use std::collections::BTreeMap;

use crate::cmd::Args;
use crate::error::Result;
use crate::json::J;
use crate::paths::Paths;
use crate::state;
use crate::targets;

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "targets" => targets_cmd(args, paths),
        "apps" => apps(args),
        "restore-apps" => mutate(args, paths, true),
        "remove-apps" => mutate(args, paths, false),
        "deny-apps" => deny_apps(args, paths),
        other => unreachable!("targets::run {other}"),
    }
}

/// 包名 → uid：优先读 packages.list（一次读表，约 20ms），读不到才 fork `pm`。
fn installed_map() -> BTreeMap<String, i32> {
    if let Some(table) = crate::sys::packages_index() {
        return table.iter().map(|(k, v)| (k.clone(), *v)).collect();
    }
    targets::installed(false)
        .unwrap_or_default()
        .into_iter()
        .collect()
}

/// 名单 + 解析后的 uid 快照。UI 用 `rows` 渲染，脚本用 `packages`/`uids`。
fn targets_cmd(args: &Args, paths: &Paths) -> Result<J> {
    let mut refresh = "";
    // v4 的界面传 `targets refresh`（位置参数），v5 的脚本传 `refresh=1`；两者都认。
    let asked = args.flag("refresh") || args.positional().iter().any(|p| p == "refresh");
    if asked {
        refresh = targets::refresh(paths)?;
    }
    let list = targets::read_list(paths);
    let deny = targets::read_deny(paths);
    let installed: BTreeMap<String, i32> = installed_map();
    let uids: Vec<i64> = state::read_text(&paths.file("target_uids"))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| l.trim().parse::<i64>().ok())
        .collect();
    let mut d = J::obj();
    d.uint("count", list.len() as u64)
        .uint("denied", deny.len() as u64)
        .boolean("root", uids.contains(&0))
        .boolean("autosync", !paths.file("autosync_off").exists())
        .str("refresh", refresh);
    d.arr_str("packages", &list);
    d.arr_str("deny", &deny);
    d.arr_int("uids", &uids);
    d.arr_with("rows", |arr| {
        for pkg in &list {
            let mut o = J::obj();
            o.str("pkg", pkg)
                .opt_int("uid", installed.get(pkg).map(|u| *u as i64))
                .boolean("installed", installed.contains_key(pkg))
                .boolean("fixed", targets::FIXED.contains(&pkg.as_str()))
                .boolean("denied", deny.iter().any(|p| p == pkg));
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

/// 排除名单：`deny-apps` 只读；`deny-apps add|del pkg1,pkg2` 改动（加入时同时移出 targets）。
/// 位置参数既接受 `add pkg1 pkg2`，也接受 WebUI 拼好的 `add,pkg1,pkg2`。
fn deny_apps(args: &Args, paths: &Paths) -> Result<J> {
    let raw = args.positional().join(",");
    let (mut action, mut rest) = match raw.split_once(',') {
        Some((a, r)) => (a.trim().to_string(), r.to_string()),
        None => (raw.trim().to_string(), String::new()),
    };
    // 不带参数就是 list（`keylens-core deny-apps` 直接可用）；也接受 action=/pkg= 形式。
    if action.is_empty() {
        action = args.get("action").unwrap_or("list").trim().to_string();
    }
    if rest.is_empty() {
        if let Some(pkg) = args.get("pkg") {
            rest = pkg.to_string();
        }
    }
    if action == "list" {
        let deny = targets::read_deny(paths);
        let mut d = J::obj();
        d.uint("count", deny.len() as u64);
        d.arr_str("deny", &deny);
        return Ok(d);
    }
    if action != "add" && action != "del" {
        return Err(crate::error::Error::Usage("deny-apps 的动作只能是 list / add / del".into()));
    }
    let on = action == "add";
    let mut changed = Vec::new();
    let mut any = false;
    for pkg in rest.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        any = true;
        if targets::set_deny(paths, pkg, on)? {
            changed.push(pkg.to_string());
        }
    }
    if !any {
        return Err(crate::error::Error::Usage(format!(
            "deny-apps {action} 后面要跟包名（逗号分隔）"
        )));
    }
    let resolved = targets::resolve_uids(paths)?;
    let deny = targets::read_deny(paths);
    let mut d = J::obj();
    d.str("action", &action)
        .uint("count", deny.len() as u64)
        .str("resolve", resolved);
    d.arr_str("changed", &changed);
    d.arr_str("deny", &deny);
    Ok(d)
}

fn apps(args: &Args) -> Result<J> {
    let mode = args.get("mode").unwrap_or("user");
    if !matches!(mode, "user" | "system" | "all") {
        return Err(crate::error::Error::Usage(format!(
            "mode 只能是 user / system / all，收到 {mode:?}"
        )));
    }
    let q = args.get("q");
    /* mode=all 走 packages.list（进程内缓存）拿全表，再补一次 pm list packages -s 定「系统」
       那一档 —— uid 数不出来（systemui / launcher3 这类系统应用 uid 也在 1 万以上）。
       两条加起来比界面分别问 user + system 少一次进程。 */
    let system_set: std::collections::HashSet<String> = if mode == "all" {
        targets::installed_mode("system").unwrap_or_default().into_iter().map(|(p, _)| p).collect()
    } else {
        std::collections::HashSet::new()
    };
    let mut pairs: Vec<(String, i32)> = if mode == "all" {
        targets::installed_index().unwrap_or_else(|| targets::installed_mode(mode).unwrap_or_default())
    } else {
        targets::installed_mode(mode).unwrap_or_default()
    };
    if let Some(q) = q {
        let q = q.to_lowercase();
        pairs.retain(|(p, _)| p.to_lowercase().contains(&q));
    }
    pairs.sort_by(|a, b| a.0.cmp(&b.0));
    pairs.dedup_by(|a, b| a.0 == b.0);
    let list: Vec<String> = pairs.iter().map(|(p, _)| p.clone()).collect();
    let mut d = J::obj();
    d.str("mode", mode).uint("count", list.len() as u64);
    d.arr_str("packages", &list);
    /* `rows` 带 uid：按应用绑定 keybox 要用 uid 下命令，界面又不想为一屏列表再查一遍 targets。 */
    d.arr_with("rows", |arr| {
        for (pkg, uid) in &pairs {
            let mut o = J::obj();
            let sys = if mode == "all" { system_set.contains(pkg) } else { targets::is_system_uid(*uid) };
            o.str("pkg", pkg).int("uid", *uid as i64).boolean("system", sys);
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

/// restore-apps / remove-apps：位置参数是逗号分隔的包名（与 v4 一致）。
fn mutate(args: &Args, paths: &Paths, add: bool) -> Result<J> {
    let raw = args.positional().join(",");
    let req: Vec<String> = raw
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    let mut list = targets::read_list(paths);
    let mut touched = Vec::new();
    for pkg in &req {
        if add {
            if !list.iter().any(|p| p == pkg) {
                list.push(pkg.to_string());
                touched.push(pkg.to_string());
            }
        } else if let Some(pos) = list.iter().position(|p| p == pkg) {
            list.remove(pos);
            touched.push(pkg.to_string());
        }
    }
    list.sort();
    let body = format!("{}\n", list.join("\n"));
    state::write_atomic(&paths.file("targets"), body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| crate::error::Error::io("写 targets", e))?;
    // 「加入名单」与「排除」互斥：加回来时把排除标记撤掉，否则用户会看到
    // 勾了却仍走真 TEE（deny 优先）。
    if add {
        for pkg in &req {
            targets::set_deny(paths, pkg, false)?;
        }
    }
    let resolved = targets::resolve_uids(paths)?;
    let mut d = J::obj();
    if add {
        d.uint("restored", touched.len() as u64);
    } else {
        d.uint("removed", touched.len() as u64);
    }
    d.str("resolve", resolved);
    d.arr_str("changed", &touched);
    Ok(d)
}
