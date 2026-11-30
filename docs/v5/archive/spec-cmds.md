# KeyLens v5 — WebUI ↔ 模块命令契约与启动时序（Rust 重写实现规格）

> 只读提取自 `native/automation/{webui.sh,common.sh,service.sh,post-fs-data.sh}`、`native/webui/src/{bridge.js,screens.js,app.js}`、`rust/src/{v4.rs,v4_backup.rs,read_cmds.rs}`。文中 `webui.sh:653` 之类均为 `路径:行号` 简写；未标注文件名的行号默认指 `native/automation/webui.sh`。凡源码未给出的事实标「未确认」。

## 1. 传输层契约

- 唯一入口：`sh /data/adb/modules/keylens/webui.sh <cmd> [arg…]`（`bridge.js:5`）。所有参数都是**位置参数**，无 `key=value` 形式；多于一个参数时只有 `$1` 被消费（`webui.sh:649-650` 先 `cmd=${1:-}` 再 `shift || true`）。
- 无子命令命中：`echo "未知命令：$cmd" >&2; exit 2`（`webui.sh:860`）。UI 依赖 stderr 里的「未知命令」判定契约漂移（`bridge.js:283`）。
- 输出只有三种形状：**kv**（`k=v` 每行一个，`kv()` 见 `webui.sh:36`）、**tsv**（制表符分隔、无表头）、**raw**（原始 XML / 日志行 / 包名行）。**没有任何 JSON 输出**。
- `contract`（`webui.sh:653-656`）输出两行：`api=1`、`commands=<空格分隔的 35 条命令>`；它**不**触发 home 迁移（`webui.sh:12`：`[ "${1:-}" = contract ] || kl_migrate_home`）。
- 35 条命令（源码顺序）：contract status env targets target-meta apps icons log clear-log props props-apply props-on props-off boot-hash restore-apps remove-apps backend-info identity identity-save attest-log keybox-pool keybox-save keybox-read keybox-use keybox-next keybox-delete autosync-on autosync-off backups backup-create backup-restore backup-delete doctor update-fetch update-install。
- 注意：`sync` 不在 contract 里，但出现在 `WRITE_CMDS` 与 `KV_REQUIRED`（`bridge.js:18,36`），且 Rust core 仍实现（`read_cmds.rs:6136-6193`）——属遗留面，Rust 重写需保留兼容或明确删除（删除会让 `WRITE_CMDS` 失效，见 §4）。
- 8 条只读命令由 WebUI 直连 core（一次进程，失败回落 shell）：status→`v4-status`、identity→`v4-identity`、targets→`v4-targets`、target-meta→`v4-target-meta`、props→`v4-props`、backups→`v4-backups`、keybox-pool→`v4-keybox-pool`、boot-hash→`v4-boot-hash`（`bridge.js:8-12`、`webui.sh:672,676,680,764,783,798,832,855`）。回落条件是 `errno!==0 && !timeout && cmd!=='backups'`（`bridge.js:258-263`）。
- 调用超时：默认 30000ms，`keybox-save`/`keybox-use` 60000ms，`update-fetch` 180000ms；超时转 `{errno:124,stderr:'命令超时',timeout:true}`（`bridge.js:221-248`）。

## 2. 命令契约总表（读/写列：— 表示不碰）

| 命令 | 参数 | 读 | 写 | 输出形状 | UI 页面 |
|---|---|---|---|---|---|
| contract | 无 | —（顶层 `:12` 外仍需 `common.sh` 常量） | — | kv×2 | 启动闸门（`app.js:447-479`） |
| status | 无 | `.kl-status` `.kl-keybox.xml` `.kl-seed` `/proc/*/maps` `module.prop` | — | kv×24 | 主页 hero（`screens.js:308-335`） |
| env | 无 | 属性、`settings` | `env.cache` | kv×20 | 主页/设置 |
| targets | 无 | `targets` | — | 每行包名 | 目标名单页 |
| target-meta | 无 | `targets`、`/data/system/packages.list` | — | tsv 4 列 | 目标名单页 |
| apps | `system\|launchable\|<空>` | `pm`/`cmd package` | — | 每行包名 | 目标页「添加应用」选择器 |
| icons | 逗号包名列表 | 图标缓存库 | `webroot/icons/*.png`、`index.tsv`、`.dbmtime` | tsv 3 列 | 目标页/主页图标 |
| log | 行数（默认 60，1..400） | `keylens.log` 或 `logcat` | — | raw 行 | 日志页 |
| clear-log | 无 | — | 截断 `keylens.log` | kv×1 | 日志页 |
| props | 无 | `boot.cache`、`getprop` | — | tsv 17 行 | 属性页 |
| props-apply | 无 | 同 props | 属性（resetprop） | kv×2 | 属性页「立即应用」 |
| props-on | 无 | — | 删 `props_off` | kv×1 | 属性页开关 |
| props-off | 无 | — | 建 `props_off` | kv×1 | 属性页开关 |
| boot-hash | 无 | `boot.cache`、`ro.boot.vbmeta.digest` | — | kv×6 | 属性页 boot 区块 |
| restore-apps | 逗号包名 | `targets` `ever` | `targets` `ever` `.kl-target-uids` | kv×1 | 目标页「加入」 |
| remove-apps | 逗号包名 | `targets` | `targets` `.kl-target-uids` | kv×1 | 目标页「移出」 |
| backend-info | 无 | `module.prop`、`targets`、keybox | — | kv×14 | 配置页/keybox 页后端卡片 |
| identity | 无 | `identity.prop` | — | kv×13 | 身份配置页 |
| identity-save | base64(答案行) | `identity.prop` | `identity.prop`(+`.bak`)、`.kl-hal-info`、`.kl-attest-ids` | kv×3 | 身份页保存 |
| attest-log | 行数（默认 80） | `.kl-attest.log`、`packages.list` | — | tsv 6~7 列 | 证明记录页 |
| keybox-pool | 无 | `keyboxes/manifest.tsv`、`.kl-keybox.xml` | — | tsv 5 列 | keybox 页 |
| keybox-save | base64(XML) | 旧 `.kl-keybox.xml`、`.kl-status` | `.kl-keybox.xml`、`keyboxes/*.xml`、`manifest.tsv`、`selected`、`.kl-status` | kv×4 | keybox 页「安装」 |
| keybox-read | 池文件名 | `keyboxes/<name>` | — | raw XML | keybox 页详情 |
| keybox-use | 池文件名 | 池条目、`.kl-status` | `.kl-keybox.xml`、`selected`、`.kl-status` | kv×3 | keybox 页「切换」 |
| keybox-next | 无 | `manifest.tsv`、`.kl-status` | 同 keybox-use | kv×3 | keybox 页「换一份」 |
| keybox-delete | 池文件名 | `manifest.tsv`、`.kl-keybox.xml` | `keyboxes/<name>`、`manifest.tsv` | kv×2 | keybox 页「删除」 |
| autosync-on | 无 | — | 删 `autosync_off` | kv×1 | 设置页开关 |
| autosync-off | 无 | — | 建 `autosync_off` | kv×1 | 设置页开关 |
| backups | 无 | `backups/` | — | tsv 3 列 | 设置页备份列表 |
| backup-create | 无 | 4 个配置项 | `backups/snapshot-*` | kv×3 | 设置页「创建」 |
| backup-restore | 快照名 | 快照、当前配置 | 4 个配置项、`backups/snapshot-*-pre-restore` | kv×4 | 设置页「恢复」 |
| backup-delete | 快照名 | `backups/` | 删快照目录 | kv×2 | 设置页「删除」 |
| doctor | 无 | 见 §3 | — | kv×4 + tsv 4 列（混排） | 体检页 |
| update-fetch | URL 或绝对路径 | 网络 | `<moddir>/update.zip` | kv×2 | 更新页「下载」 |
| update-install | 无 | `<moddir>/update.zip` | 删 update.zip | kv×3 | 更新页「安装」 |

## 3. 每命令输出键

kv 命令按**源码输出顺序**列出（顺序即契约，Rust 实现必须逐字一致）：

- `contract`：`api`、`commands`（`webui.sh:654-655`）。
- `status`（`webui.sh:126-204`，core 版 `v4.rs:211-296` 同序）：`state` `backend`(=keylens) `backend_name`(=KeyMint) `mod_id`(=keylens) `mod_version` `target_file` `target_exists`(=1) `target_entries` `keybox_file` `keybox_exists` `keybox_not_after` `keybox_days` `keystore_pid` `injected` `lib_state`(match/stale/missing) `seed_bytes` `watchdog`(alive/down) `daemon_alive` `pif`(present/absent) `props_masking`(on/off) `autosync`(on/off) `props_ok` `log_file` `description`。
  - `state` 判定（`webui.sh:171-175`）：`bad` 当 keystore_pid 空 ∨ injected=0 ∨ 无 `.kl-keybox.xml` ∨ 无 `.kl-seed`；否则 `warn` 当 lib_state≠match ∨ watchdog≠alive ∨ (props_masking=on ∧ props_ok=0)；否则 `warn` 当 keybox_days 非空且 ≤7；否则 `ok`。
  - `keybox_days`=（`webui.sh:142-144`）`.kl-status` 的 `not_after=` 为 13 位时取前 10 位，(sec−now)/86400 向下取整。
  - `description`=`KeyLens · 已注入|未注入 · keybox {days 或 ?} 天`（`webui.sh:203`）。
  - ⚠ core 版**不**输出 `target_writable`/`keybox_bytes`/`zygisk`/`log_bytes`/`log_lines`，而 `bridge.js:175` 的 demo 数据里有——UI 只按上述 24 键取值，这 5 个是死键。
- `env`（core 版 `read_cmds.rs:5706-5997`，20 键）：`sys_dark` `sys_dark_src`(mComputedNightMode/mCurUiMode/none) `sys_frro`(仅非空) `sys_frro_src` `sys_seed_raw` `sys_seed_src`(theme_custom_color/wallpaper_color0/none) `resetprop` `awk` `base64` `inotify_mode`(inotifywait/inotifyd/off) `inotify_cmd` `root_user` `webui_sh` `device`(=ro.product.model) `brand`(=ro.product.brand) `android` `sdk` `build_type` `vbstate` `sys_statusbar_dp`(仅非空)。shell 兜底只有 8 键：`resetprop` `awk` `root_user` `device`(⚠ ro.product.device) `android` `sdk` `build_type` `sys_dark`（`webui.sh:661-668`）。
- `targets`：每行一个包名，排序去重（`v4.rs:326-333` 用 BTreeSet；兜底 `sort -u`）。
- `target-meta`：4 列 `name \t name \t plain \t uid`，按 `targets` 文件顺序（含重复行），未安装 uid 为空（`v4.rs:335-391`、`webui.sh:684-689`）。
- `apps`：每行一个包名（`read_cmds.rs:467-480`）。
- `icons`：3 列 `包名 \t 显示名 \t icons/<包名>.png`，最多 120 个缺包名（`read_cmds.rs:6196-6398`）。
- `log`：raw 行（`read_cmds.rs:47-70`，clamp 1..400，默认 60）。
- `clear-log`：`cleared`（`webui.sh:737`）。
- `props`：17 行 4 列 `name \t cur \t want \t status`，status∈{missing,ok,diff}；want 顺序 `v4.rs:393-427`（15 条 boot 属性 + `ro.build.type=user` + `ro.build.tags=release-keys`，见 `webui.sh:229-247`）。
- `props-apply`：`applied`（写入行数）、`mismatch`（status≠ok 的行数）（`webui.sh:774-777`）。
- `props-on`/`props-off`：`props_masking`=on/off（`webui.sh:779-780`）。
- `boot-hash`：`mode`(=auto) `source`(=seed) `configured`(空) `effective` `current` `status`(ok/diff)（`webui.sh:788-793`、`v4.rs:458-471`）。
- `restore-apps`：`restored`；`remove-apps`：`removed`（成功计数，`webui.sh:739-759`）。
- `backend-info`（14 键，`webui.sh:206-227`）：`backend` `backend_name` `module_dir` `module_version` `target_file` `target_entries` `keybox_file` `keybox_exists` `keybox_bytes` `keybox_mtime` `keybox_hash_algo`(=sha256) `keybox_hash` `keybox_not_after` `keybox_days`。
- `identity`（13 键，`webui.sh:800-811`、`v4.rs:298-320`）：`FINGERPRINT` `MANUFACTURER` `MODEL` `SECURITY_PATCH` `OS_VERSION` `OS_PATCH` `VENDOR_PATCH` `BOOT_PATCH` `DEVICE_INITIAL_SDK_INT` `PROP_OVERRIDES` `spoofBuild` `spoofProps` `spoofVendingBuild`；文件中出现者按文件顺序先出（重复键取第一份），缺失键补空值。
- `identity-save`：`saved`(=1) `fields`(提交键数) `restarted`(被 kill 的 GMS 包名，空格分隔，可为空)（`webui.sh:573-627`）。
- `attest-log`：TSV 6 列 `ts \t uid \t pid \t kind \t certs \t keyblob_bytes`，能读 `packages.list` 时追加第 7 列 `pkg`（`webui.sh:816-827`；写入端 `native/keymint_local.cpp:317-330`）。
- `keybox-pool`：5 列 `file \t after \t days \t active(0|1) \t status(valid|expired)`（`webui.sh:834-843`、`v4.rs:429-456`）。
- `keybox-save`：`saved`(=1) `keybox_file`(=池内 sha16.xml) `keybox_bytes` `keybox_not_after`；`keybox-use`/`keybox-next`：`used`(=1) `file` `keybox_not_after`；`keybox-delete`：`deleted`(=1) `file`；`keybox-read`：raw XML（`webui.sh:467-571,845-854`）。
- `autosync-on`/`autosync-off`：`autosync`=on/off（`webui.sh:760-761`）。
- `backups`：每行 3 列 `name \t mtime_secs \t files`（files=非 `.` 开头条目数，按 mtime 降序）；`backup-create`：`created`(=1) `name` `files`；`backup-restore`：`restored`(=1) `name` `pre_restore` `refresh_identity`(write/clear/keep)；`backup-delete`：`deleted`(=1) `name`（`v4_backup.rs:138-300`）。
- `doctor`：**同一条 stdout 混排**——先 4 行 kv `checks` `bad` `warn` `skip`（`webui.sh:443-446`），再每行 4 列 `id \t status \t detail \t action`（`webui.sh:253`）。计数（`webui.sh:440-442`）：checks=TSV 行数，bad/warn/skip=第 2 列等于该词的行数。21 个检查项 id（源码顺序）：`权限` `模块身份` `种子` `软件库` `证词版本` `设备标识` `keystore2` `旧名残留` `keybox` `keybox链` `标识校验` `旧链` `keybox池` `目标名单` `属性` `身份一致性` `补丁时效` `审计` `watchdog` `zygisk` `版本`（`webui.sh:255-439`；后 4 项中 `标识校验`/`旧链` 为条件性添加）。
- `update-fetch`：`saved`(绝对路径) `bytes`；`update-install`：`installed`(=1) `zip` `how`(=ksud)（`read_cmds.rs:3680-3775`）。
- 遗留 `sync`：`rc` `count` `description`（`read_cmds.rs:6136-6193`）。

## 4. KV_REQUIRED 与 contract.bad

`bridge.js:20-44` 逐字（命令 → 必需键，缺一即失败）：

```
status          state backend backend_name mod_version target_file target_entries keybox_file keybox_exists injected lib_state
env             resetprop awk root_user
contract        api commands
backend-info    backend backend_name target_file target_entries keybox_file keybox_exists
restore-apps    restored
remove-apps     removed
identity-save   saved fields
props-apply     applied mismatch
props-on        props_masking
props-off       props_masking
autosync-on     autosync
autosync-off    autosync
keybox-save     saved keybox_file keybox_bytes
keybox-use      used
keybox-delete   deleted
sync            rc count description
clear-log       cleared
doctor          checks bad warn
update-fetch    saved bytes
update-install  installed
backup-create   created name files
backup-restore  restored name
backup-delete   deleted name
```

`contract.bad` 的三处判定（`bridge.js:273-308`）：

1. **API 号**：`checkContract()` 调 `contract`，`S.contract.bad = (S.contract.api !== String(EXPECT_API))`，`EXPECT_API = 1`（`bridge.js:14,298-308`）。
2. **未知命令**：任意命令的 stdout+stderr 含「未知命令」→ `bad=true`，`shape='命令层不认识「<cmd>」—— 界面与命令层不是同一版'`（`bridge.js:281-284`）。
3. **缺键**：命令 `errno==0` 但 `KV_REQUIRED[cmd]` 有键缺失 → `ok=false`、`shape=true`、`text='命令层返回格式不一致（<cmd> 缺少 <k、k>）'`、`bad=true`（`bridge.js:266-272,285-291`）。

`bad` 生效后：所有 `WRITE_CMDS`（20 条，`bridge.js:16-18`）在 `call()` 入口被拒（`reject(S.contract.shape || '命令层契约不匹配，已拒绝写入')`，`bridge.js:274-276`），只读命令仍可用。命令名匹配用 `(' '+commands+' ').indexOf(' '+name+' ')>=0`（`bridge.js:101-103`），因此 `commands` 必须空格分隔且首尾可有空格、不能有重复分隔符。

## 5. 状态文件与目录

| 路径 | 属主/权限 | 格式 | 生产者 → 消费者 |
|---|---|---|---|
| `/data/misc/keystore/` | keystore:keystore（目录权限未确认） | 目录 | keystore2 / hook |
| `.kl-keybox.xml` | keystore:keystore 0600 `keystore_data_file` | XML（keybox） | `kl_write_keybox`（`common.sh:140-148`）→ hook |
| `.kl-seed` | keystore:keystore 0600 `keystore_data_file` | 32 字节随机 | `ensure_seed`（`common.sh:110-120`）→ `kl_derive` |
| `.kl-hal-info` | keystore:keystore 0600 `keystore_data_file` | kv 5 行：`os_version` `os_patch` `vendor_patch` `boot_patch` `attest_version` | `kl_write_hal_info`（`common.sh:409-435`）→ hook |
| `.kl-attest-ids` | keystore:keystore 0600 `keystore_data_file` | kv 9 行：`brand` `device` `product` `manufacturer` `model` `serial` `imei` `imei2` `meid`（缺则缺行） | `kl_attest_ids_rows`（`common.sh:489-526`）→ hook |
| `.kl-status` | keystore:keystore 0600 `keystore_data_file`（`schema/paths.json:28`） | kv：`not_after`(ms) `attest_version` `attest_ids` `pid` | hook 写 → `status_line`/`doctor` 读 |
| `.kl-attest.log` | keystore:keystore 0600（`schema/paths.json:30`） | TSV 6 列 `ts uid pid kind certs keyblob_bytes`，>256 KiB 轮转 `.1` | hook 追加（`native/keymint_local.cpp:317-330`）→ `attest-log`/`doctor` |
| `.kl-target-uids` | keystore:keystore 0600 `keystore_data_file` | 每行一个 UID（含前置 `0`） | `kl_resolve_target_uids`（`common.sh:255-287`）→ hook |
| `.kl-keylens.so` | keystore:keystore 0600 `keystore_data_file` | ELF | `ensure_lib`（`service.sh:80-92`）→ keystore2 映射 |
| `.kl-keymint.so` | — | 旧版遗留 | `service.sh:193-196` 删除 |
| `/data/adb/keylens/` | 0700 | 目录 | `kl_migrate_home` |
| `keylens/identity.prop` | root:root 0600 | kv 13 键 | `identity_save` → `kl_identity_get`/`kl_write_hal_info` |
| `keylens/targets` | root:root 0600 | 每行包名 | `target_add`/`kl_autosync_targets` → `v4-targets` |
| `keylens/ever` | root:root 0600 | 每行包名 | 同上（历史并集） |
| `keylens/installed-last` | root:root 0600 | 每行包名 | `kl_autosync_targets` 差集基线 |
| `keylens/autosync_off` | 0600 | 空文件（存在即禁用） | `autosync-off` |
| `keylens/props_off` | 0600 | 空文件（存在即禁用） | `props-off` |
| `keylens/keyboxes/` | 0700 | 目录 | 池 |
| `keylens/keyboxes/manifest.tsv` | 0600（未确认） | 每行 `sha \t not_after_ms \t name` | `keybox_save`/`keybox_delete` → `keybox-pool` |
| `keylens/keyboxes/selected` | 0600 | 池文件名 | `kl_keybox_remember` → `select_keybox` |
| `keylens/backups/` | 0700 | 目录 | `v4_backup` |
| `keylens/backups/.lock` | 0600 | 空（flock） | `v4_backup` 独占 |
| `keylens/backups/snapshot-<secs>-<nanos>` | 0700 | 目录（4 个配置项） | `backup-create` |
| `keylens/keylens.log` | 0600 | 文本 | `service.sh:27`（`exec >>`）→ `log` |
| `keylens/env.cache` | 0600 | TSV 19 行 `k \t v` | `read_cmds.rs:5956-5996`（`.tmp` + rename） |
| `keylens/watchdog.pid` | 0600 | 单个 PID | `service.sh:127-160` |
| `/data/local/tmp/keylens-*` | 由 `mktemp -d` | 临时目录 | `prepare_tmp`，`trap 'rm -rf $T' 0`（`webui.sh:29-34`） |
| `/data/adb/keylens-*`（13 个旧路径） | — | — | 一次性迁移，`common.sh:28-108` |

## 6. 启动时序

### 6.1 `post-fs-data.sh`（14 行，early boot，无日志重定向、无锁、无重试）

1. `MODDIR=${0%/*}`（:6）；`. common.sh || exit 0`（:7）。
2. `kl_migrate_home`（:8）：建 `/data/adb/keylens` 0700，迁移 13 个旧路径，修 0600/0700（可移：纯文件操作，Rust 可做；必须留 shell 的部分为零，但**必须与 service 共用同一份路径常量**）。
3. `ensure_seed || exit 0`（:10）：`/dev/urandom` 32 字节 + chown keystore + chcon（**必须留 shell**：需要 `chcon` 的 SELinux 上下文，Rust 无标准库等价物，须调 `libselinux` 或 `setxattr`）。
4. `kl_props_disabled && exit 0`（:11-13）。
5. `kl_apply_props`（:14）：`resetprop -n` 逐项写 15 条属性 + 通配 `ro.*.build.tags`/`ro.*.build.type`（**必须留 shell**：resetprop 是外部二进制，且需要在 post-fs-data 早期执行）。

### 6.2 `service.sh`（197 行，late boot；:27 起 stdout 全部进 `keylens.log`）

| # | 步骤 | 位置 | 依赖 | 超时/重试 | 可移性 |
|---|---|---|---|---|---|
| 1 | 收旧 pid + 按名杀 `keylens-watch`/`keyelens-watch` | `:11-22` | — | 无 | 可移（读 pid 文件 + `kill`） |
| 2 | `kl_migrate_home` | `:24` | 目录 | 无 | 可移 |
| 3 | `exec >>"$LOG" 2>&1` | `:27` | 日志目录 | — | **必须留 shell**（进程级重定向；Rust 需自建日志封装） |
| 4 | 清 `/data/local/tmp/{kl-inject,keylens-inject,keyelens-inject}` | `:32` | — | 无 | 可移 |
| 5 | `ensure_seed` | `:34` | 种子 | 无 | 同 6.1.3 |
| 6 | `kl_boot_cache_write`（吞错 `>/dev/null 2>&1`） | `:35` | 种子 | 无 | 可移 |
| 7 | `wait_boot_completed` | `:43-49` | `sys.boot_completed` | **180×1s 上限** | 可移（轮询） |
| 8 | 主流程：`kl_apply_props`（未禁用时） | `:162-164` | — | 无 | 见 6.1.5 |
| 9 | 种 `identity.prop`（`cp` + chown root:root + chmod 600） | `:166-171` | 模块内 `identity.prop` | 无 | 可移 |
| 10 | `kl_write_hal_info` | `:172` | identity、vintf manifest、bootconfig | 无 | 可移（纯解析 + 写文件 + chcon） |
| 11 | `apply_keybox_selection`（失败仅告警） | `:175` | 池 manifest | 无 | 可移 |
| 12 | keybox 缺失告警 | `:176-178` | — | 无 | 可移 |
| 13 | `.kl-target-uids` 缺失时 `refresh_targets` | `:180` | `pm` | 无 | 可移（需 `pm list packages -U`） |
| 14 | `try_inject`（失败仅告警，等 watchdog） | `:182-184` | keystore2、`libkeylens.so` | **3 次 × sleep 2** | **必须留 shell**（`pidof` + 执行 injector + 读 `/proc/<pid>/maps`） |
| 15 | `start_binder_watch` | `:185` | `watchdog.pid` | 存活则跳过 | 可移（spawn 子进程 + pid 文件） |
| 16 | `wait_boot_completed`（再次等待） | `:187` | — | 180×1s | 可移 |
| 17 | `cleanup_legacy_identity` | `:188` | `ps -A`、库 mtime | 无 | 可移（但依赖 `ps -o ELAPSED=` 解析） |
| 18 | 再 `kl_apply_props` | `:189-191` | — | 无 | 见 6.1.5 |
| 19 | `refresh_targets` | `:192` | `pm` | 无 | 可移 |
| 20 | 删旧 `.kl-keymint.so` | `:193-196` | — | 无 | 可移 |
| 21 | 收尾日志 `service done` | `:197` | — | — | — |

关键依赖与顺序约束：
- 种子（5）必须先于 `boot.cache`（6）、HAL 信息（10，`kl_derive` 需要种子）、keybox 选择（11）。
- `identity.prop`（9）必须先于 `kl_write_hal_info`（10），后者读 `SECURITY_PATCH` 等。
- 两次 `kl_apply_props`（8、18）：第二次是等 keystore2/zygisk 起来后覆盖，顺序不可合并（**必须留 shell** 或由 Rust 用两次 resetprop 调用复现）。
- `try_inject`（14）内部先调 `ensure_lib` 再注入（`service.sh:97-98`），因此必须晚于 keybox 落盘（11），否则 hook 因无 keybox 初始化失败。
- 步骤 15 的 watcher 是**独立子进程**（`keylens-watch`，`service.sh:127-160`），Rust 重写要么保留该二进制，要么把轮询逻辑搬进 core 常驻进程。

### 6.3 可移性结论

- **可移（纯 Rust）**：`contract/status/env/backend-info/targets/target-meta/apps/log/clear-log/props*/boot-hash/identity*/attest-log/keybox-*/autosync-*/backups*/update-*` 的只读与文件写部分；`kl_migrate_home`、`ensure_seed` 的字节生成、`kl_boot_cache_write`、`kl_write_hal_info` 的解析。
- **必须留 shell / 需外部程序**：`chcon`（SELinux 标签）、`resetprop`（属性）、`pm`/`cmd package`（包查询）、`pidof`/`injector`（注入）、`logcat`（日志兜底）、`ksud`（安装）、`keylens-watch`（常驻 watcher）。

## 7. 重写风险点

1. **getprop 的 awk/case 解析**：`webui.sh:97-124` 把整份 `getprop` dump 拼成 `votes` 串再用 `case` 做子串匹配（` digest:$bh `）。Rust 需改为直接取属性值，但**必须保留「同一份两次快照」语义**：属性可能在两次读取间变化，当前实现一次 dump 内比较，Rust 也应一次读取后再比对。
2. **吞错重定向**：`service.sh:35`（`kl_boot_cache_write >/dev/null 2>&1`）、`webui.sh:641,747,757`（`kl_resolve_target_uids >/dev/null 2>&1`）、`webui.sh:820`（`tail … 2>/dev/null`）、`webui.sh:688` 等把失败静默。Rust 重写应改为「记录到日志 + 继续」，不能照抄静默（否则体检无法定位）。
3. **`chown`/`chcon` 与 inotify 的 `IN_ATTRIB` 顺序**：`common.sh:255-287` 的 `kl_resolve_target_uids` 先 `chown keystore:keystore`、`chmod 600`、`chcon` 到临时文件，**再** `mv` 到目标路径；注释 `common.sh:272-276` 记录过反序导致 hook 收到 `root:root` 而退回 fallback（2026-11-17「三红」）。Rust 若先 `rename` 再 `chown`，hook 的 `IN_MOVED_TO` 处理会读到错误属主。**必须保持「先改权限、后 rename」**。
4. **即使内容相同也要 mv**：`common.sh:255-287` 在内容未变时仍 `mv`（`rc=2`），目的是让 hook 收到干净事件；Rust 的 `fs::rename` 同样要无条件执行，不能用「内容相同就跳过」优化。
5. **`json_flat_set.awk` 的 status 文件协议**：旧 `module/lib/write.sh:854-855` 用 `-v statusfile=` 让 awk 写状态，再由 `st=$(cat "$status")` 判定。Rust 等价物 `rust/src/json_flat.rs:100` 的 `set()` 直接返回 `(String, &'static str)`（`ok`/`same`/`missing`），重写时不要保留状态文件这一跳。
6. **doctor 的 kv + TSV 混排**：`webui.sh:443-447` 先写 4 行 kv 再 `cat` TSV；`bridge.js:488-495` 用「含 `\t` 的行才是行」来分流。Rust 实现必须保持同一条 stream 的混排顺序，且 detail 字段内**不能出现制表符**（否则列错位）。
7. **`kv` 无转义**：`kv()`（`webui.sh:36`）直接 `printf '%s=%s\n'`，值含换行/`=` 会破坏解析（`parseKV` 只按首个 `=` 切，`bridge.js:104-113`）；`identity_save` 用 `*[![:print:]]*` 拒绝控制字符（`webui.sh:590`）是唯一防线。Rust 输出同样不得转义（否则 UI 解析不到），只能在写入端校验。
8. **`cmp -s` 判 active keybox**：`webui.sh:840` 用字节比较而非路径/哈希；Rust 若用元数据比较会漏掉「同内容不同 inode」的情况。
9. **25×1s 轮询 `.kl-status`**：`webui.sh:450-461` 每次 `sleep 1`、最多 25 次；Rust 应改为 inotify/`mtime` 轮询，但**必须保留 25 秒上限**与「超时返回空值」语义（keybox 安装依赖它判定 hook 是否接受）。
10. **keystore2 pid 获取**：`webui.sh` 的 `pidof keystore2` 与 `v4.rs:156-170` 的扫 `/proc/*/comm` 是两条不同实现（core 版无 fork）；Rust 统一用 `/proc/*/comm` 更稳，但要注意 `/proc` 读取权限与竞态（进程可能已退出）。
11. **`date -r` / mtime 精度**：`count_file` 用 `grep -c .`（`webui.sh:44`）、`mtime_of` 用 `date -r +%s`（`webui.sh:45`）；Rust 对应 `lines().filter(!empty).count()` 与 `Metadata::modified()`，秒级精度即可（`v4_backup.rs:138-175` 的排序依赖 mtime+name 双键）。
12. **`tail` 语义**：`log` 的 `tail -n N` 在文件不足 N 行时输出全部；`read_cmds.rs:47-70` 的 clamp 是 1..400 且默认 60，但 shell 兜底 `webui.sh:711` 不 clamp——UI 传 0 时两者行为不同（Rust 取 core 语义）。
13. **`update-*` 的 exit code 2**：`webui.sh:724-731` 在无 core 时 `exit 2`，与「未知命令」的 2 相同但语义不同；Rust 需区分 stderr 文案。
14. **base64 解码无校验**：`b64d()`（`webui.sh:37`）对非法输入静默产出空文件，`keybox_save` 随后靠「必须含 `<Key`/`<PrivateKey`/`<CertificateChain`」（`webui.sh:472-473`）兜底；Rust 应在解码失败时立即报错。
15. **shell 兜底与 core 输出漂移**：`env` 的 `device`（core=ro.product.model，shell=ro.product.device，`webui.sh:664` vs `read_cmds.rs`）、`status` 的 5 个死键（§3）都是已知漂移；Rust 重写应把 shell 兜底删掉，只留一份实现，否则 UI 会看到两套值。
16. **`WRITE_CMDS` 含 `sync` 而 contract 不含**：若 Rust 删除 `sync`，`bridge.js:18` 的写保护会误判（`hasCmd` 为假但 `WRITE_CMDS` 含它），需同步改 `bridge.js` 或保留 `sync` 空实现。
17. **`umask 077` 与 `mktemp`**：`webui.sh:10` 设 `umask 077`，`prepare_tmp` 的临时目录因此 0700；Rust 用 `tempfile` 需显式 `0o700`，否则中间文件可能被其他 uid 读到（keybox/identity 属敏感数据）。
18. **`exec >> log` 后的 stdout 语义**：`service.sh:27` 之后所有输出进日志，Rust 重写若保留「同时写 stdout」会污染 `log` 命令的 tail 结果（日志文件里混入重复行）。
