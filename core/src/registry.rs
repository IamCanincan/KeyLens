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

    Cmd { name: "targets", group: "targets", summary: "目标名单（uid 与包名）", args: &[arg("refresh", false, "1=先按当前安装状态刷新")], writes: &[], page: "targets" },
    Cmd { name: "apps", group: "targets", summary: "已安装应用列表（可带关键词）", args: &[arg("mode", false, "user / system / all，缺省 user"), arg("q", false, "包名关键词")], writes: &[], page: "apps" },
    Cmd { name: "restore-apps", group: "targets", summary: "把新装应用补进名单", args: &[arg("pkgs", false, "逗号分隔的包名（位置参数也接受）")], writes: &["targets", "installed_last"], page: "targets" },
    Cmd { name: "remove-apps", group: "targets", summary: "把已卸载应用移出名单", args: &[arg("pkgs", false, "逗号分隔的包名（位置参数也接受）")], writes: &["targets", "installed_last"], page: "targets" },
    Cmd { name: "deny-apps", group: "targets", summary: "排除名单：强制这些应用走真 TEE，优先于固定目标与自动同步", args: &[arg("action", true, "list / add / del"), arg("pkgs", false, "逗号分隔的包名（位置参数也接受）")], writes: &["deny", "targets"], page: "targets" },
    Cmd { name: "app-meta", group: "targets", summary: "按包名取应用显示名与图标（界面显示用）", args: &[arg("pkgs", false, "逗号分隔的包名，一次最多 400 个")], writes: &[], page: "targets" },

    Cmd { name: "identity", group: "identity", summary: "当前伪装身份（brand/device/…）", args: &[], writes: &[], page: "identity" },
    Cmd { name: "identity-save", group: "identity", summary: "保存身份并应用到证词与属性", args: &[arg("data", false, "b64 的 KEY=VALUE；也可直接 FINGERPRINT=… MODEL=…")], writes: &["identity", "hal_info", "attest_ids"], page: "identity" },
    Cmd { name: "identity-refresh", group: "identity", summary: "从指纹源拉候选并更新身份（补丁最新优先，失败退回缓存）", args: &[arg("url", false, "单个来源，缺省读 IDENTITY_REFRESH_URL；再缺省读设备上的 PIF / PIFork 清单"), arg("file", false, "设备上的 pif.json / pif.prop / build.prop 路径"), arg("data", false, "b64 的清单内容（界面从文件选择后传这个）"), arg("force", false, "忽略缓存立刻拉"), arg("dry_run", false, "1 = 只选不写")], writes: &["identity", "hal_info", "attest_ids", "identity_cache"], page: "identity" },
    Cmd { name: "import-ts", group: "targets", summary: "一次性导入 TrickyStore 的 target.txt 与 keybox.xml（只拷贝，不共用路径）", args: &[arg("dir", false, "TrickyStore 目录，默认 /data/adb/tricky_store"), arg("apply", false, "1 = 真正写入；省略只预览"), arg("keybox", false, "0 = 只导名单，不导 keybox"), arg("use", false, "1 = 导入的 keybox 立刻切换")], writes: &["targets", "ever", "pool_dir"], page: "targets" },
    Cmd { name: "profile", group: "identity", summary: "按应用身份覆盖：只给一个应用换机型/指纹/补丁级别，不动证词", args: &[arg("pkg", false, "包名；省略则列出全部覆盖"), arg("data", false, "b64 的 KEY=VALUE 行（写入）"), arg("del", false, "1 = 删除该应用的覆盖")], writes: &["profiles_dir", "uid_patch"], page: "identity" },

    Cmd { name: "keybox-pool", group: "keybox", summary: "keybox 池（选中/启用/到期）", args: &[], writes: &[], page: "keybox" },
    Cmd { name: "keybox-save", group: "keybox", summary: "导入 keybox（data=b64 / path=<XML> / url=<https> 三选一）", args: &[arg("data", false, "b64 的 keybox XML"), arg("path", false, "设备上的 keybox XML 路径"), arg("url", false, "https 链接，模块下载后导入"), arg("name", false, "池内名字（默认 sha 前 16 位）"), arg("activate", false, "1=导入后立即启用；缺省只在池里没有生效箱时启用")], writes: &["pool_dir", "keybox"], page: "keybox" },
    Cmd { name: "keybox-use", group: "keybox", summary: "切换到指定 keybox 并热换（过期的需 force=1）", args: &[arg("name", true, "池内名字"), arg("force", false, "允许启用已过期的 keybox"), arg("resign", false, "1=当场重签目标应用的旧链（真机上半分钟级）")], writes: &["keybox", "pool_dir"], page: "keybox" },
    Cmd { name: "keybox-next", group: "keybox", summary: "启用下一份可用 keybox", args: &[], writes: &["keybox", "pool_dir"], page: "keybox" },
    Cmd { name: "keybox-delete", group: "keybox", summary: "从池里删除一份 keybox", args: &[arg("name", true, "池内名字")], writes: &["pool_dir"], page: "keybox" },
    Cmd { name: "keybox-bind", group: "keybox", summary: "给某个 uid 绑定池里的 keybox（按应用用不同箱子）", args: &[
            arg("pkg", false, "包名（精确到应用；与 uid 二选一）"),
            arg("uid", false, "应用 uid（同 uid 的包一起生效）"),
            arg("name", false, "池内文件名；省略=解除绑定"),
        ], writes: &["keybox_map"], page: "evidence" },
    Cmd { name: "keybox-bind-list", group: "keybox", summary: "看当前的按应用 keybox 绑定", args: &[], writes: &[], page: "evidence" },
    Cmd { name: "keybox-verify", group: "keybox", summary: "体检一份 keybox 的证书链（根是否 Google）", args: &[arg("name", false, "池内名字，缺省为当前生效")], writes: &[], page: "keybox" },
    Cmd { name: "keybox-prune", group: "keybox", summary: "把池里已过期的条目挪进 expired/", args: &[], writes: &["pool_dir"], page: "keybox" },
    Cmd { name: "keybox-revoke-check", group: "keybox", summary: "对照 Google 吊销名单隔离已作废的 keybox", args: &[arg("force", false, "忽略缓存重新拉名单")], writes: &["pool_dir", "revoke_cache"], page: "keybox" },

    Cmd { name: "doctor", group: "diag", summary: "体检（23 项，含 bad/warn 计数）", args: &[], writes: &[], page: "doctor" },
  Cmd { name: "auth-token", group: "diag", summary: "authToken 校验策略：strict 转发真 TEE，relaxed 让认证绑定密钥也走软件 TA", args: &[arg("mode", false, "strict / relaxed；不带就只读")], writes: &["auth_mode"], page: "doctor" },
  Cmd { name: "boot-source", group: "diag", summary: "证词 RootOfTrust 来源：keybox 扩展 / 本机真实 vbmeta / 安装种子", args: &[arg("mode", false, "keybox / system / seed / manual；不带就只读"), arg("vb_key", false, "manual 档：64 位十六进制 vbmeta 公钥摘要"), arg("vb_hash", false, "manual 档：64 位十六进制 vbmeta 摘要"), arg("state", false, "manual 档：verified boot 状态 0-3 或 green/yellow/orange/red"), arg("device_locked", false, "manual 档：1 / 0")], writes: &["boot_source", "rot"], page: "doctor" },
    Cmd { name: "pi", group: "diag", summary: "判定前置条件自检：链/到期/吊销/TA/名单", args: &[], writes: &[], page: "doctor" },
    Cmd { name: "keys", group: "keybox", summary: "旧链重签：用当前 keybox 给已存在的密钥重签证书链", args: &[arg("uid", false, "目标应用 uid"), arg("all", false, "1 = 处理名单里所有应用"), arg("alias", false, "只处理这个别名"), arg("dry_run", false, "1 = 只签发不写回"), arg("restore", false, "1 = 用备份的旧链写回"), arg("cursor", false, "从名单第几条开始（分批用）"), arg("batch", false, "这一批处理多少个应用（0=全部）"), arg("start", false, "1 = 起后台进程跑完整份名单，立刻返回"), arg("progress", false, "1 = 读后台进度"), arg("resign_bg", false, "内部：后台进程本体")], writes: &[], page: "evidence" },
    Cmd { name: "log", group: "diag", summary: "模块日志尾部", args: &[arg("lines", false, "默认 200")], writes: &[], page: "logs" },
    Cmd { name: "clear-log", group: "diag", summary: "清空模块日志", args: &[], writes: &["log"], page: "logs" },


    Cmd { name: "autosync", group: "settings", summary: "自动同步：不带 mode 只读，mode=on/off 开关", args: &[arg("mode", false, "on / off；省略=只读")], writes: &["autosync_off"], page: "settings" },
    Cmd { name: "theme", group: "settings", summary: "系统动态取色（Material You）：读系统颜色覆盖层的角色色，供界面跟随壁纸", args: &[], writes: &[], page: "settings" },
];

pub fn find(name: &str) -> Option<&'static Cmd> {
    COMMANDS.iter().find(|c| c.name == name)
}

/// 写命令集合（供壳与测试快速枚举）。
#[allow(dead_code)] // 目前只有测试在用；保留它是为了壳/文档将来不必重写一遍筛选。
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
        assert_eq!(COMMANDS.len(), 32, "命令数变了就同步这行（WebUI/文档按它核对）");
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
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../webui/src")
    }

    fn js_files(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    js_files(&p, out);
                } else if p.extension().and_then(|x| x.to_str()) == Some("js") {
                    out.push(p);
                }
            }
        }
    }

    /// 界面的 `load('x')` / `write('x')` 必须都在注册表里：两边任何一方改名都要当场红。
    #[test]
    fn ui_calls_are_declared() {
        let mut files = Vec::new();
        js_files(&webui_dir(), &mut files);
        assert!(files.len() > 4, "只找到 {} 个界面 js 文件，检查 webui/src", files.len());
        let mut checked = 0;
        for path in files {
            let src = std::fs::read_to_string(&path).unwrap();
            for pat in ["load('", "write('"] {
                for part in src.split(pat).skip(1) {
                    let name: String = part
                        .chars()
                        .take_while(|c| c.is_ascii_lowercase() || *c == '-')
                        .collect();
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
        }
        assert!(checked > 20, "只扫到 {checked} 处 load()/write()，检查扫描逻辑");
    }

    /// api.js 的 API_EXPECTED 必须与契约一致。
    #[test]
    fn ui_expects_current_api() {
        let api = std::fs::read_to_string(webui_dir().join("api.js")).expect("读不到 webui/src/api.js");
        let expect = api
            .lines()
            .find(|l| l.contains("API_EXPECTED") && l.contains('='))
            .and_then(|l| l.split('=').nth(1))
            .map(|s| s.trim().trim_end_matches(';').trim().to_string())
            .unwrap_or_default();
        assert_eq!(expect, API.to_string(), "api.js 的 API_EXPECTED 落后于契约（读到 {expect:?}）");
    }
}
