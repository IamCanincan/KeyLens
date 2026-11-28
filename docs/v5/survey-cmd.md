# v5 重构 · 命令层与模块脚本层现状盘点

> 只读盘点，2026-11-28。范围：`native/automation/`（v4 模块树）、`rust/`（v3 命令层 + v4 core）、`module/`（v3 模块树）、`native/webui/`（v4 界面构建源）。
> 行数用「0x0A 字节计数」（`Get-Content .Count` 在 GBK 下会少算 3 行，弃用）。未修改任何源码。

## 0. 一句话结论

v4 已经把 v3 的「多后端适配器」整体砍掉，换成「KeyLens 自有后端 + 一个 core 二进制」；但 **Rust 侧仍背着整套 v3 命令集**，且 v4 的 35 条命令里有 17 条在 shell 与 core 里各有实现。三处命令集（v3 shell 42 / Rust 42 / v4 shell 35）名字与 api 号都不一致。

| 层 | 承担 | 规模 |
| --- | --- | --- |
| v4 shell（native/automation） | 传输入口、写盘与属主/权限、keybox 池与 identity.prop 读写、doctor | 861 + 526 + 197 + 60 + 46 + 14 行 |
| v4 core（rust v4.rs / v4_backup.rs） | 只读命令与快照，零 fork | 471 + 476 行 |
| v3 shell（module/） | 三后端（teesim/tricky/omk）适配 | ≈5,900 行，**v4 不再打包**（仅 META-INF） |
| v3 Rust（read_cmds.rs 等） | 42 条命令 + preview | 6,447 + 180 行，其中 28 条 v4 无调用者 |

## 1. 文件清单

### 1.1 native/automation（v4 模块树，无 lib/、无 action.sh）

| 文件 | 行 | 职责 |
| --- | --- | --- |
| webui.sh | 861 | 命令层唯一入口；`contract` 声明 api/命令集 |
| common.sh | 526 | 24 个函数：路径常量、migrate、seed、boot.cache、keybox 原子写、targets 解析、属性表、HAL/attest-ids |
| service.sh | 197 | 开机：清旧 watchdog → props → 注入 keystore2 → binder watch → 二次 props |
| customize.sh | 60 | 安装：清运行时残留、种 identity.prop、权限 |
| post-fs-data.sh | 14 | 极早阶段种 seed + 应用 props |
| uninstall.sh | 46 | 删 keystore 侧 `.kl-*`，保留 `/data/adb/keylens` 用户数据 |
| build-module.sh | 76 | 打 zip：native/out + rust core + webui/dist + **module/META-INF（v3 树）** |
| module.prop / identity.prop / sepolicy.rule | 8 / 13 / 1 | 元数据与默认身份 |
| webroot/index.html | 748 | 打包产物（由 build.mjs 写两份） |

### 1.2 rust/

| 文件 | 行 | 职责 |
| --- | --- | --- |
| src/main.rs | 366 | 入口：COMMANDS 表、USAGE、preview_* 影子根、v4-* 分派 |
| src/read_cmds.rs | 6447 | v3 42 条命令实现（含 valid_* 校验、teesim/omk/tricky 写盘） |
| src/v4.rs | 471 | 11 条 v4-* 只读命令（`//! 一次进程、零 fork`） |
| src/v4_backup.rs | 476 | 快照 create/restore/delete（`Shell owns the Android refresh`） |
| src/json_flat.rs | 256 | `json_flat_set.awk` 的等价实现 |
| src/keybox.rs | 357 | `keybox_check.awk` 的等价实现 |
| src/backend.rs / ov_valid.rs / payload.rs / b64.rs / lock.rs | 201 / 51 / 63 / 87 / 107 | v3 后端探测、overrides 校验、base64 载荷、目录锁 |
| Cargo.toml / build-release.sh / parity.sh | 17 / 55 / 2233 | 零依赖；nightly musl strip；对拍 |

### 1.3 module/（v3 树，仅 META-INF 仍被 v4 打包）

`webui.sh` 1700、`lib/write.sh` 1183、`lib/backend.sh` 767、`lib/props.sh` 504、`lib/applist.sh` 292、`lib/core.sh` 215、`lib/lock.sh` 81、`lib/tools.sh` 81、`lib/watch.sh` 29、`lib/common.sh` 24、`backends/tricky.sh` 51、`action.sh` 85、`service.sh` 270、`post-fs-data.sh` 50、`customize.sh` 125、`uninstall.sh` 100、`webroot/index.html` 1546 —— 合计 ≈ 5,900 行，**共 91 个 shell 函数**。

## 2. 命令表

### 2.1 v4 webui.sh：contract 声明 35 条（`webui.sh:653-656`）

| 命令 | 实现 | 读 | 写 |
| --- | --- | --- | --- |
| contract | 653 | — | — |
| env | 657 → core `env` | getprop、模块目录 | `env.cache` |
| status | 671 → `v4-status` ‖ `status_line()`:126 | `.kl-status` `.kl-keybox.xml` `.kl-seed` `boot.cache` `/proc/<pid>/maps` | — |
| backend-info | 674 → `backend_info()`:206（纯 shell） | keybox 全量 stat/sha | — |
| targets | 675 → `v4-targets` ‖ `sort -u $LIST` | `targets` | — |
| target-meta | 679 → `v4-target-meta` ‖ awk join | `targets`、`packages.list` | — |
| apps / icons / log | 693 → core 同名 ‖ `pm list` / `tail` | 系统、`keylens.log` | — |
| update-fetch / install | 724 | 只 core | 只 core |
| clear-log | 732 | — | `: > keylens.log` |
| restore-apps | 739 | `targets` | `targets`、`ever`、`.kl-target-uids` |
| remove-apps | 750 | `targets` | `targets`、`.kl-target-uids` |
| autosync-on / off | 760 | — | 删/建 `autosync_off` |
| props | 762 → `v4-props` ‖ `props_rows()`:229 | `boot.cache`、getprop | — |
| props-apply | 769 | — | `resetprop`、`.kl-seed` |
| props-on / off | 779 | — | 删/建 `props_off` |
| boot-hash | 781 → `v4-boot-hash` ‖ `kl_derive` | `boot.cache` | — |
| identity | 796 → `v4-identity` ‖ awk 抽 12 键 | `identity.prop` | — |
| identity-save | 815 → `identity_save()`:573 | 旧 `identity.prop` | `identity.prop`(+`.bak`)、`.kl-hal-info`、`.kl-attest-ids`、老路径；kill GMS |
| attest-log | 816 | `.kl-attest.log`、`packages.list` | — |
| keybox-pool | 828 → `v4-keybox-pool` ‖ 读 manifest | `keyboxes/manifest.tsv` | — |
| keybox-save | 845 → `keybox_save()`:467 | 旧 keybox | `.kl-keybox.xml`、`.kl-status`、`keyboxes/*.xml`、`manifest.tsv`、`selected` |
| keybox-read | 846 | `keyboxes/<name>` | — |
| keybox-use / next | 852 / 853 | `manifest.tsv` | `.kl-keybox.xml`、`selected` |
| keybox-delete | 854 | `manifest.tsv` | `manifest.tsv`、删池文件 |
| backups / -create / -restore / -delete | 855-858 | `backups/` | `backups/`；restore 另写 `.kl-hal-info` `.kl-attest-ids` `.kl-target-uids` |
| doctor | 859 → `doctor_rows()`:249 | 全局（含 `keylens-km-selftest`） | — |
| 未知 | 860 | — | `exit 2` |

17 条走「core 优先 + shell 兜底」：`env status targets target-meta apps icons log update-fetch update-install props boot-hash identity keybox-pool backups backup-create backup-restore backup-delete`；其余 18 条只有 shell。

### 2.2 Rust：`COMMANDS` 42 条（`main.rs:30-40`，注释误写 41 条）

v4 有调用者的 14 条：`status env targets target-meta apps icons log props boot-hash contract backups backup-restore update-fetch update-install`。
**v4 无任何调用者的 28 条**：`clear-log props-apply props-on props-off props-boot-hash restore-app restore-apps remove-apps set-mode backend-info teesim-save omk-save-injector omk-save-config tricky-save-patch tricky-drop-patch keybox-save sync help excluded teesim-profiles tee-status tricky-patches omk-restart teesim-overrides teesim-save-overrides teesim-profile-new teesim-profile-del doctor backup-create backup-delete`。

另有 v4 私有 11 条（`main.rs:287-297` 起）：`v4-status v4-identity v4-targets v4-target-meta v4-props v4-keybox-pool v4-boot-hash v4-backups v4-backup-create v4-backup-restore v4-backup-delete`，其中 7 条 `v4.rs` 与 shell 兜底**逐字节对拍**（`v4.rs:1` 自述）。

### 2.3 三处命令集差异

| 项 | v3 shell | Rust | v4 shell |
| --- | --- | --- | --- |
| 条数 | 42（`webui.sh:94-98`） | 42（`main.rs:30-40`） | 35（`webui.sh:653-656`） |
| api 号 | `KL_API=4`（webui.sh:93） | `KL_API="4"`（main.rs:27） | **`kv api 1`**（webui.sh:654） |
| 只有它有的 | set-mode、restore-app、props-boot-hash、全部 teesim/omk/tricky/excluded/tee-status/sync/help | preview-* 9 条 | identity、attest-log、keybox-read、autosync、backups 族、doctor |

## 3. WebUI 后端协议

- **不是 HTTP 服务、不是 CGI**：管理器（KernelSU/APatch/Magisk WebView）加载 `webroot/index.html` 并注入 JS 接口；`native/webui/src/bridge.js` 用 `BRIDGE_CANDIDATES=['bridge','kernelsu','apatch','Magisk','magisk','ksu']` 探测带 `exec` 的全局对象，ksu 分支 `exec(cmd, opts, cbName)` + `window[cb]=(errno,stdout,stderr)`，其他管理器 `exec(cmd, cb)`。
- **调用形态**：`sh $MODDIR/webui.sh <命令> [单参数]`（`SH='sh '+MODDIR+'/webui.sh'`；MODDIR 取自 `location.search` 的 `mod=`，默认 `/data/adb/modules/keylens`）；只读命令先直连 `$MODDIR/bin/keylens-core v4-*`，失败才回落 `sh webui.sh`。
- **响应**：`key=value\n` 或 TSV，无 JSON 信封；`contract` 是唯一自描述入口（`api=` + `commands=` 空格分隔）。`bridge.js` 用 `KV_REQUIRED` 按命令校验必填键，缺键或返回「未知命令」则置 `contract.bad` 并**拒绝所有写命令**。
- **退出码语义（三处不一致）**：0 成功 / 1 非法或写入失败 / **2 = 「这条还没迁移」**（`main.rs:358`）vs **2 = 「未知命令」**（`webui.sh:860`）；超时由 UI 造 `errno=124`（update-fetch 180s、keybox-save/use 60s、其余 30s）。
- **鉴权**：无。能执行 `sh webui.sh` 的进程即 root 全权（`kl_is_root` 只在 v3 检查）。
- **并发**：无锁。见 §6 P4。

## 4. 状态与配置存储

| 路径 | 格式 | 写者 | 读者 | 原子/锁 |
| --- | --- | --- | --- | --- |
| `/data/misc/keystore/.kl-keybox.xml` | XML 原样 | `common.sh:140 kl_write_keybox` | libkeylens hook、`keylens-km-selftest` | mktemp→chown→chmod→chcon→`mv`；**无锁** |
| `.kl-status` | kv | hook | `status_line()` | 无 |
| `.kl-target-uids` | uid 行 | `common.sh:255` | hook（inotify `IN_MOVED_TO`） | 先 chown 再 mv；无锁 |
| `.kl-seed` | 32B 二进制 | `ensure_seed` | `kl_derive`、hook | `dd` 直写 |
| `.kl-hal-info` / `.kl-attest-ids` | kv / kv 多行 | `common.sh:409` / `:489` | hook | 直写 + chown/chmod |
| `.kl-attest.log` | TSV | hook 追加 | `attest-log`、doctor | 追加 |
| `/data/adb/keylens/boot.cache` | kv | `common.sh:130` | status/props/doctor | **`} >` 截断重写，非原子** |
| `identity.prop` | shell kv | `webui.sh:573`、customize | service/post-fs-data/webui | `cp .bak` + `mv` 后才 chown/chmod；无锁 |
| `targets` | 包名行 | `webui.sh:65/79`、autosync、`common.sh:230` | targets/target-meta/doctor | `>>` 追加 + `sort -u` + `mv`（**读-改-写竞态**） |
| `ever` / `installed-last` | 包名行 | `common.sh:305` | autosync | `cp` 覆盖 |
| `autosync_off` / `props_off` | 空标记 | `webui.sh:760/779` | `kl_autosync_disabled` / `kl_props_disabled` | `: >` 截断 |
| `keylens.log` | 文本 | 全层 | log / clear-log | 追加 |
| `env.cache` | kv | core `env` | webui env | 无 |
| `watchdog.pid` | pid | service.sh | status/doctor | 覆盖 |
| `keyboxes/manifest.tsv` | TSV `sha\tafter\tname` | `webui.sh:496` | keybox-pool/next | awk→`$T`→`mv` 后 chmod；无锁 |
| `keyboxes/selected` | 文件名 | `common.sh:151` | `select_keybox` | mktemp + `mv` |
| `backups/<name>/` | 目录 | `v4_backup.rs` | backups/restore | rust 内 temp+replace |
| `module.prop` | ini | 安装器 | `mod_version` | v4 **不再刷新 description**（v3 有 `read_cmds::refresh_desc:3584`） |

## 5. v3 ↔ v4 对应关系与死代码

| 职责 | v3（module/） | v4（native/automation/） | 变化 |
| --- | --- | --- | --- |
| 命令层 | webui.sh 1700 | webui.sh 861 | 瘦一半，重活挪进 core |
| 公共库 | lib/*.sh 1,969（91 函数） | common.sh 526（24 函数） | **重写，无一同名** |
| 三后端适配 | lib/backend.sh + backends/ + 19 份 awk 参照 | 无 | 整体删除 |
| 写命令 | lib/write.sh 1183（`KL_WRITE_CMDS` 22 条懒加载） | 无（写逻辑内联在 shell 命令） | 机制消失 |
| 开机 | service.sh 270（监听 packages.list + 防抖） | service.sh 197（注入 keystore2 + binder watch） | 目标从「改清单」变「保活注入」 |
| 操作按钮 | action.sh 85 | **缺失** | 功能回退 |
| 界面 | webroot/index.html 1546 | webroot/index.html 748（构建产物） | 重写 |

死代码 / 重复：
1. `module/` 整棵 v3 树（≈5,900 行）已不打包，仅 `META-INF` 被 `build-module.sh` 取用。
2. Rust 42 条里 28 条 v4 无调用者（≈`read_cmds.rs` 的四分之三，含全部 teesim/omk/tricky 写盘与 `sync`/`excluded`/`set-mode`）。
3. `main.rs:82-286` preview 机制（≈180 行 + 9 条 PREVIEWABLE）只服务 v3 界面的 `preview-*`；v4 `src/*.js` 中 `preview-` 零命中。
4. shell 兜底与 core 双实现：`status_line`/`props_rows`/`backend_info`/`doctor_rows`/`identity`/`boot-hash` 在 core 存在时**永不执行**，却必须与 core 逐字节同步。
5. 双份 UI 产物：`build.mjs` 同时写 `native/webui/dist/index.html` 与 `native/automation/webroot/index.html`。

## 6. 五个最痛的问题

**P1 · 用 awk/grep 当解析器（无 schema、无转义）**
- 同一份扁平 JSON 有两套实现：`module/lib/write.sh:808-887` 用 `json_flat_set.awk` 定点替换 `overrides.json`（缺 awk 就 `未找到 awk，写不了 overrides.json`，write.sh:810），`rust/src/json_flat.rs:1` 自述「`json_flat_set.awk` 的等价」；`backend.sh:560-566` 再用 `backends/teesim.awk` 改 `config.json`。
- keybox XML「校验」只是 `webui.sh:472-474` 的 `grep -q '<Key' / '<PrivateKey' / '<CertificateChain'` 三次；`rust/src/keybox.rs:1` 又写一遍。
- `webui.sh:802-809` 用 `awk -F=` 判断 identity.prop 哪些键会被覆盖，值里含 `=` 只能靠 `substr($0,index($0,"=")+1)` 兜。

**P2 · 错误被吞 / 伪成功**
- `webui.sh:641` `kl_resolve_target_uids "$TARGETS" >/dev/null 2>&1`：restore 之后清单刷新失败被吞，界面照样报 `restored=N`，hook 侧仍是旧 uid。
- `webui.sh:677` `[ -f "$LIST" ] && sort -u "$LIST" || true`：文件缺失时静默返回空表。
- `webui.sh:783 / 798` `core_run v4-* || true`：core 崩了输出空，界面把它当「无数据」。
- `webui.sh:636` 用 `case "$result" in *'refresh_identity=write')` 子串匹配 core 的结构化输出。
- 退出码 2 的三种含义（§3）让「管理器不支持」与「命令未迁移」无法区分。

**P3 · 全局变量，函数不可重入**
- `webui.sh` 861 行里 **`local` 出现 0 次**：`keybox_save`(467) 与 `keybox_use`(509) 共用 `src/had/not_after`；`keybox_wait_status:451` 的 `i` 是全局；`T` 是全局临时目录，`prepare_tmp` 在 468/513/574 各调一次；`kv` 直接依赖全局。后果：无法并发、无法单测、`trap` 清理范围含糊。

**P4 · 并发写无锁**
- v4 shell 全层 **零锁**（`lock|flock` 只命中属性表文案）；Rust 侧 `lock::acquire` 出现在 `read_cmds.rs` **20 处**写路径（1720/1981/2059/2464/2526/2632/2761/3452/3560/3807/4165/4675/4844/6152）。
- 于是 WebUI 连点、`service.sh:refresh_targets`、`customize.sh` 会同时读-改-写 `targets`（`webui.sh:70` 的 `>>` 追加 + `sort -u` 重写）与 `manifest.tsv`（`webui.sh:496-499`），靠 `mv` 原子性掩盖「丢更新」。
- 锁有两份实现：`module/lib/lock.sh:16` 与 `rust/src/lock.rs:1`，后者注释复述同一个历史 bug（超时就 `rmdir` 别人的锁）。

**P5 · 难测试：逻辑与文件行号绑死**
- v3 对拍靠 `parity.sh`（2233 行）从 1700 行脚本里 `sed -n '/^cmd_doctor() {/,/^}/p'` 抽函数；`cmd_doctor` 因此把约 200 行逻辑内联在 `module/webui.sh:1429-1633`，注释明写「对拍 harness 只 sed 抽本函数」。
- v4 没有任何对拍：shell 兜底与 core 之间无断言，`contract` 的 api 号已经三处不一致而无人发现（§2.3）。

## 7. v5 建议（单一命令层形态）

1. **一条命令、一个进程、一份实现**：`keylens-core <命令> [k=v…]` 为唯一实现，输出统一 `k=v` + 可选 TSV 表；shell 只保留 `exec core "$@"` 的 15 行垫片（manager 兼容），删除全部 `*_rows` 兜底双实现。
2. **命令注册表即契约**：`COMMANDS: &[Cmd{name,args,reads,writes,atomic}]` 单一数组，`contract` 由它生成，api 号与命令集永不可能漂移；同时用它生成 `KV_REQUIRED` 与文档。
3. **存储收敛为三种**：扁平 JSON（serde 或只留一份 `json_flat`）、raw XML（keybox 原样，校验交 `keybox.rs`）、「目录即锁」的 `.lock`。所有写盘走 `write_atomic(target, bytes, owner, mode, selinux)` 一个原语（含 chown→chmod→chcon→rename 顺序与 `IN_MOVED_TO` 约束）。
4. **并发用一把可重入锁**：`keylens-core` 内部 `KL_LOCK_HELD` 接力（已在 `read_cmds.rs:6148` 验证可行），shell 侧不再各自 `acquire`；锁超时必须先证明持有者已死才接管。
5. **删掉 v3 命令集与 preview**：42 条里的 teesim/omk/tricky 全部移出命令层（v4 无调用者），preview 用「dry-run 输出 diff」替代影子根重跑；`module/` 只留 `META-INF` 并迁到 `native/` 下。
6. **测试从「抽函数」变成「喂输入」**：core 接受 `KEYLENS_ROOT` 夹具根（`backend.rs:1` 已支持），每条命令一组 fixture 目录 + 期望 stdout；`parity.sh` 的 2233 行 sed 抽取可整体删除。
