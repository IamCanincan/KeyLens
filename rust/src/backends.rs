//! 多后端探测（重构 P1）。
//!
//! 与 `backend::detect()` 的区别：那个只返回「当前生效的那一个」，这里把**所有装着的后端**
//! 都列出来，并附带能力表。P1 只读、不改写路径；写路径的适配在 P3 接入。
//!
//! 探测规则沿用 `lib/backend.sh`：
//!   - 模块目录存在且没有 `disable` / `remove` → `active`
//!   - 模块目录存在但有标记 → `disabled`
//!   - 没有模块目录、只有配置文件 → `config-only`（兼容手动安装/迁移残留）
//!
//! 顺序固定为 tricky → teesim → omk，方便界面与快照稳定；「谁在实际接管 KeyMint」用
//! `primary()`，仍是 teesim > tricky > omk（与 `backend::detect()` 一致）。

use std::path::{Path, PathBuf};

use crate::backend::{state, BackendId, Paths, Root};

/// 能力表：界面只看这个，不再按后端名字分支。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Caps {
    /// 能读写目标名单。
    pub targets: bool,
    /// 能读/写 keybox。
    pub keybox: bool,
    /// 能读写补丁级别（security patch / os patch）。
    pub patches: bool,
    /// 能写机型、品牌、序列号等身份字段。
    pub identity: bool,
    /// 支持按应用细分（Tricky 的按包补丁段、TEESim 的 profile、OMK 的 scoop）。
    pub per_app: bool,
    /// 有一类写操作能不重启 keymint 直接生效。
    pub hot_apply: bool,
    /// 有逐方法拦截开关（目前只有 OMK）。
    pub intercept: bool,
}

impl Caps {
    pub fn of(id: BackendId) -> Caps {
        match id {
            BackendId::Tricky => Caps {
                targets: true,
                keybox: true,
                patches: true,
                identity: false,
                per_app: true,
                hot_apply: false,
                intercept: false,
            },
            BackendId::Teesim => Caps {
                targets: true,
                keybox: true,
                patches: true,
                identity: true,
                per_app: true,
                hot_apply: true,
                intercept: false,
            },
            BackendId::Omk => Caps {
                targets: true,
                keybox: true,
                patches: true,
                identity: true,
                per_app: true,
                hot_apply: true,
                intercept: true,
            },
        }
    }
}

/// 一个被探测到的后端。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Detected {
    pub id: BackendId,
    /// 后端自己的模块目录（`/data/adb/modules/…`）。
    pub module_dir: PathBuf,
    /// `active` / `disabled` / `config-only` / `absent`（`absent` 只出现在 `fallback()`）。
    pub state: &'static str,
    /// 后端模块 `module.prop` 里的 `version=`，取不到就是空串。
    pub version: String,
    /// 运行期数据目录（配置所在的目录）。
    pub dir: PathBuf,
    /// 目标名单文件（OMK 是 injector.toml，TEESim 是 config.json）。
    pub target: PathBuf,
    /// keybox 的实际路径（TEESim 以 config.json 的 `default_keybox` 为准）。
    pub keybox: PathBuf,
    pub caps: Caps,
}

impl Detected {
    pub fn active(&self) -> bool {
        self.state == "active"
    }
}

/// 列出所有装着的后端；顺序固定 tricky → teesim → omk。
pub fn detect_all(p: &Paths) -> Vec<Detected> {
    [probe_tricky(p), probe_teesim(p), probe_omk(p)]
        .into_iter()
        .flatten()
        .collect()
}

/// 「谁在实际接管」：先看 active，再看 config-only；都没有时返回 `None`。
pub fn primary(p: &Paths) -> Option<Detected> {
    let all = detect_all(p);
    let rank = |d: &Detected| match (d.state, d.id) {
        ("active", BackendId::Teesim) => 0,
        ("active", BackendId::Tricky) => 1,
        ("active", BackendId::Omk) => 2,
        ("config-only", BackendId::Teesim) => 3,
        ("config-only", BackendId::Omk) => 4,
        _ => 9,
    };
    all.into_iter().min_by_key(rank)
}

/// 旧命令的兜底：什么都没装时仍给一个指向 Tricky 路径的适配器（与
/// `backend::detect()` 的默认分支一致），状态标成 `absent`。
pub fn fallback(p: &Paths) -> Detected {
    let mut d = probe_tricky(p).unwrap_or_else(|| tricky_detected(p, "absent"));
    d.state = "absent";
    d
}

fn tricky_detected(p: &Paths, state: &'static str) -> Detected {
    Detected {
        id: BackendId::Tricky,
        module_dir: p.tricky_module.clone(),
        state,
        version: version_of(&p.tricky_module),
        dir: p.tstore_dir.clone(),
        target: p.tstore_dir.join("target.txt"),
        keybox: p.tstore_dir.join("keybox.xml"),
        caps: Caps::of(BackendId::Tricky),
    }
}

fn teesim_detected(p: &Paths, state: &'static str) -> Detected {
    Detected {
        id: BackendId::Teesim,
        module_dir: p.teesim_module.clone(),
        state,
        version: version_of(&p.teesim_module),
        dir: p.teesim_dir.clone(),
        target: p.teesim_config.clone(),
        keybox: teesim_keybox(p),
        caps: Caps::of(BackendId::Teesim),
    }
}

fn omk_detected(p: &Paths, state: &'static str) -> Detected {
    Detected {
        id: BackendId::Omk,
        module_dir: p.omk_module.clone(),
        state,
        version: version_of(&p.omk_module),
        dir: p.omk_dir.clone(),
        target: p.omk_injector.clone(),
        keybox: p.omk_dir.join("keybox.xml"),
        caps: Caps::of(BackendId::Omk),
    }
}

fn probe_tricky(p: &Paths) -> Option<Detected> {
    let st = state(&p.tricky_module);
    match st {
        "active" | "disabled" => Some(tricky_detected(p, st)),
        _ => None,
    }
}

fn probe_teesim(p: &Paths) -> Option<Detected> {
    let st = state(&p.teesim_module);
    match st {
        "active" | "disabled" => Some(teesim_detected(p, st)),
        // 没有模块目录但配置文件还在：迁移残留或手动安装，按 config-only 报。
        _ if !p.teesim_module.is_dir() && p.teesim_config.is_file() => {
            Some(teesim_detected(p, "config-only"))
        }
        _ => None,
    }
}

fn probe_omk(p: &Paths) -> Option<Detected> {
    let st = state(&p.omk_module);
    match st {
        "active" | "disabled" => Some(omk_detected(p, st)),
        _ if !p.omk_module.is_dir() && p.omk_injector.is_file() => Some(omk_detected(p, "config-only")),
        _ => None,
    }
}

/// TEESim 的 keybox 由 `config.json` 的 `default_keybox` 指定（相对名拼到 `teesim_dir`）；
/// 读不到时退回 `teesim_dir/keybox.xml`，至少让界面有个路径可显示。
fn teesim_keybox(p: &Paths) -> PathBuf {
    let fallback = p.teesim_dir.join("keybox.xml");
    let Ok(text) = std::fs::read(&p.teesim_config) else { return fallback };
    let Some((_, start, end)) = crate::backend_config::json_member(&text, "default_keybox") else {
        return fallback;
    };
    let raw = String::from_utf8_lossy(&text[start..end]);
    let name = raw.trim().trim_matches('"').trim();
    if name.is_empty() {
        return fallback;
    }
    let path = Path::new(name);
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        p.teesim_dir.join(path)
    }
}

fn version_of(module_dir: &Path) -> String {
    let Ok(text) = std::fs::read_to_string(module_dir.join("module.prop")) else { return String::new() };
    text.lines()
        .find_map(|line| line.strip_prefix("version="))
        .map(|v| v.trim().to_string())
        .unwrap_or_default()
}

/// 命令层用的稳定名字（与 shell 侧 `cmd_backends` 一致）。
pub fn id_str(id: BackendId) -> &'static str {
    match id {
        BackendId::Tricky => "tricky",
        BackendId::Teesim => "teesim",
        BackendId::Omk => "omk",
    }
}

/// 能力表压成逗号串，顺序固定——界面按它渲染，对拍也按它逐字节比。
pub fn caps_csv(c: Caps) -> String {
    let mut names: Vec<&str> = Vec::new();
    if c.targets {
        names.push("targets");
    }
    if c.keybox {
        names.push("keybox");
    }
    if c.patches {
        names.push("patches");
    }
    if c.identity {
        names.push("identity");
    }
    if c.per_app {
        names.push("per_app");
    }
    if c.hot_apply {
        names.push("hot_apply");
    }
    if c.intercept {
        names.push("intercept");
    }
    names.join(",")
}

/// `backends` 命令的输出：首行 `count=N`，其余每行 `id<TAB>state<TAB>version<TAB>caps`。
pub fn listing(p: &Paths) -> String {
    let all = detect_all(p);
    let mut out = format!("count={}\n", all.len());
    for d in &all {
        let ver = if d.version.is_empty() { "-" } else { d.version.as_str() };
        out.push_str(&format!(
            "{}\t{}\t{}\t{}\n",
            id_str(d.id),
            d.state,
            ver,
            caps_csv(d.caps)
        ));
    }
    out
}

/// 命令入口：从环境变量取根目录。
pub fn listing_from_env() -> String {
    listing(&Paths::new(&Root::from_env()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::{Paths, Root};
    use std::fs;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("keylens-backends-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn paths(root: &Path) -> Paths {
        Paths::new(&Root::at(root.to_path_buf()))
    }

    fn module(root: &Path, name: &str, version: &str) -> PathBuf {
        let dir = root.join("data/adb/modules").join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("module.prop"), format!("id={name}\nversion={version}\n")).unwrap();
        dir
    }

    #[test]
    fn lists_all_installed_backends_in_stable_order() {
        let root = tmp("all");
        module(&root, "tricky_store", "v1.9.0");
        module(&root, "teesim", "v2.1.0");
        module(&root, "oh_my_keymint", "v0.9.2");
        let p = paths(&root);
        let all = detect_all(&p);
        let ids: Vec<_> = all.iter().map(|d| d.id).collect();
        assert_eq!(ids, [BackendId::Tricky, BackendId::Teesim, BackendId::Omk]);
        assert_eq!(all[0].version, "v1.9.0");
        assert_eq!(all[1].state, "active");
        assert_eq!(all[2].caps.intercept, true);
        assert_eq!(all[0].caps.identity, false);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn disabled_backend_is_listed_but_not_primary() {
        let root = tmp("disabled");
        let t = module(&root, "tricky_store", "v1.9.0");
        fs::write(t.join("disable"), "").unwrap();
        module(&root, "teesim", "v2.1.0");
        let p = paths(&root);
        let all = detect_all(&p);
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].state, "disabled");
        assert_eq!(primary(&p).unwrap().id, BackendId::Teesim);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn config_only_backends_are_detected() {
        let root = tmp("config-only");
        let p = paths(&root);
        fs::create_dir_all(&p.teesim_dir).unwrap();
        fs::write(&p.teesim_config, "{}").unwrap();
        fs::create_dir_all(&p.omk_dir).unwrap();
        fs::write(&p.omk_injector, "scoop = []\n").unwrap();
        let all = detect_all(&p);
        assert_eq!(all.len(), 2);
        assert!(all.iter().all(|d| d.state == "config-only"));
        assert_eq!(all[0].id, BackendId::Teesim);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn teesim_keybox_follows_default_keybox_member() {
        let root = tmp("teesim-keybox");
        let p = paths(&root);
        fs::create_dir_all(&p.teesim_dir).unwrap();
        fs::write(
            &p.teesim_config,
            "{\"version\": 1, \"default_keybox\": \"boxes/new.xml\", \"profiles\": {}}",
        )
        .unwrap();
        let d = probe_teesim(&p).unwrap();
        assert_eq!(d.keybox, p.teesim_dir.join("boxes/new.xml"));
        // 绝对路径原样使用。
        fs::write(&p.teesim_config, "{\"default_keybox\": \"/sdcard/kb.xml\"}").unwrap();
        assert_eq!(probe_teesim(&p).unwrap().keybox, PathBuf::from("/sdcard/kb.xml"));
        // 缺这个键时退回约定路径。
        fs::write(&p.teesim_config, "{\"version\": 1}").unwrap();
        assert_eq!(probe_teesim(&p).unwrap().keybox, p.teesim_dir.join("keybox.xml"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn listing_has_header_and_tab_separated_rows() {
        let root = tmp("listing");
        module(&root, "tricky_store", "v1.9.0");
        module(&root, "teesim", "v2.1.0");
        let p = paths(&root);
        let text = listing(&p);
        let mut lines = text.lines();
        assert_eq!(lines.next(), Some("count=2"));
        assert_eq!(
            lines.next(),
            Some("tricky\tactive\tv1.9.0\ttargets,keybox,patches,per_app")
        );
        assert_eq!(
            lines.next(),
            Some("teesim\tactive\tv2.1.0\ttargets,keybox,patches,identity,per_app,hot_apply")
        );
        assert_eq!(lines.next(), None);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn nothing_installed_falls_back_to_tricky_paths() {
        let root = tmp("empty");
        let p = paths(&root);
        assert!(detect_all(&p).is_empty());
        let d = fallback(&p);
        assert_eq!(d.id, BackendId::Tricky);
        assert_eq!(d.state, "absent");
        assert_eq!(d.target, p.tstore_dir.join("target.txt"));
        let _ = fs::remove_dir_all(&root);
    }
}
