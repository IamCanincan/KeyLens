//! 命令注册表：**唯一真源**。`contract` 输出、文档、WebUI 表单都从这里生成，
//! 不再出现「shell 声明 35 条、Rust 声明 42 条、UI 期望 1 条」的三方漂移。
//!
//! 加命令只改这里 + `cmd/` 里的实现；跑 `node tools/gen.mjs --contract` 刷新文档与前端常量。

pub const API: u32 = 5;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Clone, Copy)]
pub struct Arg {
    pub name: &'static str,
    pub required: bool,
    pub what: &'static str,
}

#[derive(Clone, Copy)]
pub struct Cmd {
    pub name: &'static str,
    pub group: &'static str,
    pub summary: &'static str,
    pub args: &'static [Arg],
    /// 写命令会改动的文件 id（见 schema/paths.json）；只读命令为空。
    pub writes: &'static [&'static str],
    pub page: &'static str,
}

const fn arg(name: &'static str, required: bool, what: &'static str) -> Arg {
    Arg { name, required, what }
}

pub const COMMANDS: &[Cmd] = &[
    Cmd { name: "contract", group: "meta", summary: "输出本契约（api/命令/参数/写入）", args: &[], writes: &[], page: "" },
    Cmd { name: "status", group: "status", summary: "核心状态：keystore/注入/watchdog/名单/keybox/证词", args: &[], writes: &[], page: "home" },
    Cmd { name: "env", group: "status", summary: "环境：路径、设备、SDK、SELinux、架构", args: &[], writes: &[], page: "home" },
    Cmd { name: "backend-info", group: "status", summary: "KeyMint HAL 版本与 attest 配置", args: &[], writes: &[], page: "about" },

    Cmd { name: "targets", group: "targets", summary: "目标名单（uid 与包名）", args: &[arg("refresh", false, "1=先按当前安装状态刷新")], writes: &[], page: "targets" },
    Cmd { name: "target-meta", group: "targets", summary: "单个应用：安装态/选中态/uid", args: &[arg("pkg", true, "包名")], writes: &[], page: "targets" },
    Cmd { name: "apps", group: "targets", summary: "已安装应用列表（可带关键词）", args: &[arg("q", false, "关键词")], writes: &[], page: "apps" },
    Cmd { name: "icons", group: "targets", summary: "应用图标索引", args: &[], writes: &[], page: "apps" },
    Cmd { name: "restore-apps", group: "targets", summary: "把新装应用补进名单", args: &[], writes: &["targets", "installed_last"], page: "targets" },
    Cmd { name: "remove-apps", group: "targets", summary: "把已卸载应用移出名单", args: &[], writes: &["targets", "installed_last"], page: "targets" },

    Cmd { name: "identity", group: "identity", summary: "当前伪装身份（brand/device/…）", args: &[], writes: &[], page: "identity" },
    Cmd { name: "identity-save", group: "identity", summary: "保存身份并应用到证词与属性", args: &[arg("data", false, "b64 的 KEY=VALUE；也可直接 FINGERPRINT=… MODEL=…")], writes: &["identity", "hal_info", "attest_ids"], page: "identity" },
    Cmd { name: "props", group: "props", summary: "17 项属性伪装的当前值", args: &[], writes: &[], page: "props" },
    Cmd { name: "props-apply", group: "props", summary: "重新应用属性伪装", args: &[], writes: &[], page: "props" },
    Cmd { name: "props-on", group: "props", summary: "打开属性伪装", args: &[], writes: &["props_off"], page: "props" },
    Cmd { name: "props-off", group: "props", summary: "关闭属性伪装", args: &[], writes: &["props_off"], page: "props" },

    Cmd { name: "keybox-pool", group: "keybox", summary: "keybox 池（选中/启用/到期）", args: &[], writes: &[], page: "keybox" },
    Cmd { name: "keybox-save", group: "keybox", summary: "导入 keybox（data=b64 的 XML）", args: &[arg("data", true, "b64 的 keybox XML"), arg("name", false, "池内名字（默认 sha 前 16 位）")], writes: &["pool_dir", "keybox"], page: "keybox" },
    Cmd { name: "keybox-read", group: "keybox", summary: "读 keybox 原文与解析结果", args: &[arg("name", false, "默认当前选中")], writes: &[], page: "keybox" },
    Cmd { name: "keybox-use", group: "keybox", summary: "切换到指定 keybox 并热换（过期的需 force=1）", args: &[arg("name", true, "池内名字"), arg("force", false, "允许启用已过期的 keybox")], writes: &["keybox", "pool_dir"], page: "keybox" },
    Cmd { name: "keybox-next", group: "keybox", summary: "启用下一份可用 keybox", args: &[], writes: &["keybox", "pool_dir"], page: "keybox" },
    Cmd { name: "keybox-delete", group: "keybox", summary: "从池里删除一份 keybox", args: &[arg("name", true, "池内名字")], writes: &["pool_dir"], page: "keybox" },
    Cmd { name: "keybox-verify", group: "keybox", summary: "体检一份 keybox 的证书链（根是否 Google）", args: &[arg("name", false, "池内名字，缺省为当前生效")], writes: &[], page: "keybox" },
    Cmd { name: "keybox-prune", group: "keybox", summary: "把池里已过期的条目挪进 expired/", args: &[], writes: &["pool_dir"], page: "keybox" },
    Cmd { name: "keybox-revoke-check", group: "keybox", summary: "对照 Google 吊销名单隔离已作废的 keybox", args: &[arg("force", false, "忽略缓存重新拉名单")], writes: &["pool_dir", "revoke_cache"], page: "keybox" },

    Cmd { name: "attest-log", group: "attest", summary: "出证审计（最近 N 条）", args: &[arg("limit", false, "默认 50")], writes: &[], page: "logs" },
    Cmd { name: "boot-hash", group: "attest", summary: "verified boot key/hash 来源与取值", args: &[], writes: &[], page: "attest" },
    Cmd { name: "doctor", group: "diag", summary: "体检（21 项，含 bad/warn 计数）", args: &[], writes: &[], page: "doctor" },
    Cmd { name: "audit", group: "diag", summary: "环境隐藏自查：模块是否有其他应用可读的文件/属性", args: &[], writes: &[], page: "doctor" },
    Cmd { name: "log", group: "diag", summary: "模块日志尾部", args: &[arg("lines", false, "默认 200")], writes: &[], page: "logs" },
    Cmd { name: "clear-log", group: "diag", summary: "清空模块日志", args: &[], writes: &["log"], page: "logs" },

    Cmd { name: "backups", group: "backup", summary: "备份列表", args: &[], writes: &[], page: "backups" },
    Cmd { name: "backup-create", group: "backup", summary: "创建备份（name=可选）", args: &[arg("name", false, "")], writes: &["backups_dir"], page: "backups" },
    Cmd { name: "backup-restore", group: "backup", summary: "恢复备份", args: &[arg("name", true, "")], writes: &[], page: "backups" },
    Cmd { name: "backup-delete", group: "backup", summary: "删除备份", args: &[arg("name", true, "")], writes: &["backups_dir"], page: "backups" },

    Cmd { name: "autosync-on", group: "settings", summary: "打开自动同步", args: &[], writes: &["autosync_off"], page: "settings" },
    Cmd { name: "autosync-off", group: "settings", summary: "关闭自动同步", args: &[], writes: &["autosync_off"], page: "settings" },
    Cmd { name: "update-fetch", group: "update", summary: "检查更新（GitHub release）", args: &[], writes: &[], page: "update" },
    Cmd { name: "update-install", group: "update", summary: "下载并安装更新", args: &[arg("url", false, "")], writes: &[], page: "update" },
];

pub fn find(name: &str) -> Option<&'static Cmd> {
    COMMANDS.iter().find(|c| c.name == name)
}

/// 写命令集合（供壳与测试快速枚举）。
pub fn write_commands() -> impl Iterator<Item = &'static Cmd> {
    COMMANDS.iter().filter(|c| !c.writes.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_unique_and_sorted_groups() {
        let mut seen = std::collections::BTreeSet::new();
        for c in COMMANDS {
            assert!(seen.insert(c.name), "重复命令 {}", c.name);
            assert!(!c.summary.is_empty());
        }
        assert_eq!(COMMANDS.len(), 39, "契约仍是 39 条");
    }

    #[test]
    fn every_write_id_exists_in_schema() {
        for c in write_commands() {
            for id in c.writes {
                assert!(crate::paths::spec(id).is_some(), "{} 写了未知文件 id {}", c.name, id);
            }
        }
    }

    #[test]
    fn required_args_have_names() {
        for c in COMMANDS {
            for a in c.args {
                assert!(!a.name.is_empty());
            }
        }
    }

    fn webui_dir() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../native/webui/src")
    }

    /// 界面的 `call('x')` 必须都在注册表里：两边任何一方改名都要当场红。
    #[test]
    fn ui_calls_are_declared() {
        let dir = webui_dir();
        let mut checked = 0;
        for entry in std::fs::read_dir(&dir).expect("读不到 native/webui/src") {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("js") {
                continue;
            }
            let src = std::fs::read_to_string(&path).unwrap();
            for part in src.split("call('").skip(1) {
                let name: String = part.chars().take_while(|c| c.is_ascii_lowercase() || *c == '-').collect();
                if name.is_empty() {
                    continue;
                }
                assert!(
                    COMMANDS.iter().any(|c| c.name == name),
                    "{} 调用了未声明的命令 {}",
                    path.display(),
                    name
                );
                checked += 1;
            }
        }
        assert!(checked > 10, "只扫到 {checked} 处 call()，检查扫描逻辑");
    }

    /// bridge.js 的 EXPECT_API 与 KV_REQUIRED 必须和契约一致。
    #[test]
    fn bridge_expects_current_api() {
        let bridge = std::fs::read_to_string(webui_dir().join("bridge.js")).expect("读不到 bridge.js");
        let expect = bridge
            .lines()
            .find(|l| l.contains("EXPECT_API") && l.contains('='))
            .and_then(|l| l.split('=').nth(1))
            .map(|s| s.trim().trim_end_matches(';').trim().to_string())
            .unwrap_or_default();
        assert_eq!(expect, API.to_string(), "bridge.js 的 EXPECT_API 落后于契约（读到 {expect:?}）");

        if let Some(block) = bridge.split("KV_REQUIRED").nth(1) {
            for line in block.split("};").next().unwrap_or("").lines() {
                let t = line.trim();
                if !t.starts_with('\'') {
                    continue;
                }
                let name: String = t.trim_start_matches('\'').chars().take_while(|c| *c != '\'').collect();
                assert!(
                    COMMANDS.iter().any(|c| c.name == name),
                    "KV_REQUIRED 里的 {name} 不在注册表"
                );
            }
        }
    }
}
