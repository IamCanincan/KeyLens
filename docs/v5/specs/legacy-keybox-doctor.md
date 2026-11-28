# Legacy 命令行为规格：keybox / 体检 / 备份 / 更新（Rust 重写契约）

> 来源：`native/automation/webui.sh`（1–861 行）、`native/automation/common.sh`（1–526 行）、`native/automation/service.sh`（1–197 行）。未标文件名的行号指 `webui.sh`；`common.sh:`／`service.sh:` 显式标注。本文只描述契约，不含实现代码。

## 0. 通用约定

- 入口：`sh /data/adb/modules/keylens/webui.sh <cmd> [arg…]`。`MODDIR=${0%/*}`（:7，随调用路径变化）；`umask 077`（:10）；`PATH` 前置 `/data/adb/ksu/bin:/data/adb/magisk:/system/bin:/system/xbin`（:8）。
- 参数：纯位置参数，无 `key=value`。`cmd=${1:-}` 后 `shift || true`（:649-650）；**shell 侧只消费 `$1`，多余参数静默丢弃**（core 转发类命令除外，它们透传 `"$@"`）。
- 未知命令：`未知命令：$cmd` → stderr，exit **2**（:860）。UI 靠 stderr 含「未知命令」判定契约漂移。
- 输出三种形状，无 JSON：kv（`k=v` 每行一个，`kv()` :36）、TSV（TAB 分隔、无表头）、raw（XML／日志行）。
- 失败约定：错误文案一律进 stderr、stdout 为空、exit 1（例外见 §5 的 exit 2）。成功 exit 0。
- 每条命令（`contract` 除外）先执行 `kl_migrate_home`（:12 → `common.sh:56-108`）：建 `/data/adb/keylens` 0700、迁移 13 个 `/data/adb/keylens-*` 旧路径、统一 600/700；失败被忽略（脚本无 `set -e`）。
- `prepare_tmp`（:29-34）：`mktemp -d /data/local/tmp/keylens-webui.XXXXXX`，`trap 'rm -rf $T' 0`；失败时调用方 `return 1`／`exit 1`。

### 0.1 路径常量（全部硬编码，无环境变量开关；`common.sh:4-25`）

```
/data/misc/keystore/.kl-seed              种子（32B，sha256 派生源）
/data/misc/keystore/.kl-keybox.xml        当前生效 keybox（active）
/data/misc/keystore/.kl-status            hook 回报：not_after(ms)、attest_version、attest_ids、pid
/data/misc/keystore/.kl-hal-info          kv：os_version os_patch vendor_patch boot_patch attest_version
/data/misc/keystore/.kl-attest-ids        kv：brand device product manufacturer model serial imei imei2 meid
/data/misc/keystore/.kl-attest.log        出证审计 TSV（>256KiB 轮转为 .1）
/data/misc/keystore/.kl-keylens.so        注入库（模块侧 $MODDIR/lib/libkeylens.so）
/data/adb/keylens/                        0700 状态根
/data/adb/keylens/identity.prop           身份 kv（13 键）
/data/adb/keylens/keybox.xml              手放 keybox（池不可用时的兜底）
/data/adb/keylens/targets                 目标包名（每行一个）
/data/adb/keylens/keyboxes/               池目录 0700
/data/adb/keylens/keyboxes/manifest.tsv   池索引
/data/adb/keylens/keyboxes/selected       开机选择（单行池文件名）
/data/adb/keylens/backups/                快照目录
/data/adb/keylens/keylens.log             日志
/data/adb/keylens/watchdog.pid            watchdog PID
```

## 1. keybox 池语义（重写前必读）

- **manifest.tsv**：每行 `sha256hex \t not_after_ms \t <name>.xml`，TAB 分隔、无表头、无注释。它是**索引不是真源**：读取端从不校验文件内容与 sha 是否一致；文件被删的行仍留在文件里，只有 `keybox-save`／`keybox-delete` 重写时才清理。行序即 UI 展示序。
- **池文件**：`/data/adb/keylens/keyboxes/<sha 前 16 个 hex>.xml`，`root:root 0600`。active 是 `/data/misc/keystore/.kl-keybox.xml`，`keystore:keystore 0600` + SELinux `u:object_r:keystore_data_file:s0`。
- **selected**：单行池文件名（含 `\n`），0600。只在 **hook 接受之后**由 `kl_keybox_remember`（`common.sh:151-158`，`mktemp` + rename）写入，因此它永远指向「曾经真正生效过」的条目；名字含 `/` 或 `..` 直接失败。
- **过期回落**（`common.sh:163-202` `select_keybox`）：开机时若 selected 指向的条目满足 `after/1000 > now`（未过期，注意 manifest 是**毫秒**、now 是秒）→ 采信；否则忽略 selected，改选 `not_after` 最大的条目（不判是否已过期，只在选中后告警）。写 active 时 stdout 打 `keybox selected from pool: <basename>`；已过期打 `warning: selected keybox is expired (<ms>)`；距到期 <259200s（3 天）打 `warning: selected keybox expires soon (<ms>)`。
- **池 vs 手放文件**（`common.sh:207-225` `apply_keybox_selection`，`service.sh:175` 调用）：池中选中项未过期（`after/1000 >= now`）→ 池为权威，`/data/adb/keylens/keybox.xml` 被忽略并打 `note: ignoring /data/adb/keylens/keybox.xml (pool selection is current)`；池无可用项 → 手放文件生效并打 `keybox updated from /data/adb/keylens/keybox.xml`。
- **热换触发**：写 active 的唯一通道是 `kl_write_keybox`（`common.sh:140-148`）：同目录 `mktemp ${KL_KEYBOX}.new.XXXXXX` → `cp` → `chown` → `chmod 600` → `chcon` → **`mv -f` 一次 rename**。hook 监听 `/data/misc/keystore` 的 `IN_MOVED_TO`，rename 即重载。因此换 keybox = 一次原子 rename。
- **确认协议**：rename 之前先 `rm -f .kl-status`；rename 之后轮询 `.kl-status` 直到出现非空 `not_after=`，最长 **25 次 × 1 秒**（:450-461）；超时即视为 hook 拒绝，回滚。
- ⚠ 「先 mv 后 chown」是已知致命错误（`common.sh:272-276` 注释）：hook 会读到 `root:root` 的库文件 → 退回 `{0,2000}` fallback，而随后的 `chown` 只发 `IN_ATTRIB`（不被监听）→ 永久卡 fallback，所有出证落回真实 TEE。Rust 重写必须保持「临时文件先修好属主/权限/SELinux 上下文，再 rename 发布」。

## 2. keybox 六条命令

### keybox-pool（:828-844）
- 入参：无。
- 分支：`manifest.tsv` 不存在 → **无输出，exit 0**（:830）；存在但不含有效行 → 同样无输出。若 `$MODDIR/bin/keylens-core` 可执行 → `core_run v4-keybox-pool` 成功即 exit 0；失败（旧 core 不认子命令）才走 shell 兜底。
- 行：按 manifest 物理行序，`IFS=TAB read -r sha after file`；`file` 为空或 `$POOL/$file` 不存在 → 整行跳过（不占位、不报错）。
- 列（5 列，TAB，无表头）：`file \t after \t days \t active \t st`
  - `after`＝manifest 第 2 列**原样**（毫秒字符串，不换算）
  - `sec`＝`after` 长度为 13 时取前 10 字符，否则取原值；`sec` 为空 → `days` 为空串（TSV 中为空列）
  - `days`＝`⌊(sec − now) / 86400⌋`，`now` 每行重新取 `date +%s`
  - `active`＝`1` 当 `cmp -s $POOL/$file $ACTIVEKEY` 字节相同，否则 `0`（**按内容判等，与 sha 列无关**）
  - `st`＝`expired` 当 `days` 非空且 <0；否则 `valid`（`days` 为空也算 valid）
- UI 映射（`bridge.js:369-372`）：`f[0]`=file、`f[1]`=notAfter 原串、`f[2]`=days、`f[3]==='1'`、`f[4]`=status。

### keybox-save（:467-507）
- 入参 `$1`＝base64 编码的 keybox XML 单行文本。缺参（空串）→ 解码得到空文件 → stderr `empty keybox`，exit 1（:471）。
- 结构校验：解码结果必须同时含子串 `<Key`、`<PrivateKey`、`<CertificateChain`（`grep -q`，任意位置即可）；缺谁报 `keybox 缺少 <tag>`（tag 含尖括号，如 `keybox 缺少 <PrivateKey`）→ stderr，exit 1（:472-474）。
- 事务（顺序不可换）：
  1. 若 active 存在，`cp` 到 `$T/keybox.old.xml`（`had=1`）；cp 失败 → exit 1，无文案。
  2. `rm -f .kl-status`（删掉旧回报，强迫 hook 重写）。
  3. `kl_write_keybox <src>` 发布 active；失败 → stderr `cannot write /data/misc/keystore/.kl-keybox.xml`，exit 1。
  4. `keybox_wait_status`：≤25 秒等 `not_after=`；超时则回滚（`had=1` 写回旧文件，否则 `rm` active），stderr `keybox 未被 hook 接受（结构/证书无效，或 hook 未注入）`，exit 1。
  5. `sha`＝解码文件 sha256 小写 hex；`name`＝`${sha 前 16 字符}.xml`；`mkdir -p $POOL`；`cp` 到 `$POOL/$name`；`chown root:root`；`chmod 600`。
  6. manifest 重写：保留 `!($1==sha || $3==name)` 的行（同 sha 或同名去重），末尾追加 `sha \t not_after \t name`；`mv` 发布；0600。
  7. `kl_keybox_remember <name>` 写 `$POOL/selected`；失败 → stderr `keybox 已启用，但无法保存开机选择`，exit 1（**半成功：active 已换、池已落**）。
- 输出（成功，顺序固定）：
  ```
  saved=1
  keybox_file=/data/misc/keystore/.kl-keybox.xml
  keybox_bytes=<解码后字节数>
  keybox_not_after=<hook 回报的毫秒值>
  ```
  注意 `keybox_file` 是 **active 绝对路径**，不是池内文件（:504）。UI 必需键 `saved keybox_file keybox_bytes`（`bridge.js:107`）。

### keybox-read（:846-851）
- 入参 `$1`＝池内文件名（basename）。校验顺序：空串／含 `/`／含 `..` → stderr `bad name`，exit 1；`$POOL/$1` 不存在 → stderr `pool entry missing`，exit 1。
- 成功：`cat` 原始 XML 字节，**不追加换行、不加任何包装**，exit 0。不校验 manifest。

### keybox-use（:509-531）
- 入参 `$1`＝池内文件名。校验同 keybox-read（`bad name`／`pool entry missing`，均 exit 1）。
- 事务：备份 active 到 `$T/keybox.old.xml` → `rm -f .kl-status` → `kl_write_keybox $POOL/$1`（失败 exit 1，无自定义文案）→ 25 秒等待 → 超时回滚 + stderr `keybox 未被 hook 接受`，exit 1 → `kl_keybox_remember $1`（失败 stderr `keybox 已启用，但无法保存开机选择`，exit 1）。
- 输出：`used=1`／`file=<$1 原样>`／`keybox_not_after=<毫秒>`（:528-530）。

### keybox-next（:533-550）
- 入参：无。manifest 不存在 → stderr `池子为空，没有可轮换的 keybox`，exit 1。
- 选择：顺序扫 manifest，逐行过滤 —— `file` 空或 `$POOL/$file` 不存在 → 跳过；`cmp -s $POOL/$file $ACTIVEKEY` 相同 → 跳过（**按内容，不按名字**）；`sec` 空 → 跳过；`sec <= now` → 跳过（已过期与「正好到期」都不可用）。在剩余行中取 `sec` **严格最大**者（同值取先出现的一行）。
- 无候选 → stderr `没有未过期的备用 keybox`，exit 1。
- 有 → 调 `keybox_use <best>`，输出与 keybox-use **完全一致**（`used`／`file`／`keybox_not_after`）。

### keybox-delete（:552-571）
- 入参 `$1`＝池内文件名。`bad name`／`pool entry missing` 同前（exit 1）。
- `cmp -s $POOL/$1 $ACTIVEKEY` 相同 → stderr `active keybox cannot be deleted`，exit 1（按内容判等）。
- 删除：`rm -f $POOL/$1`（失败 exit 1）；manifest 存在则 `awk -F'\t' '$3!=f'` 重写并 0600；**不动 `selected`**（selected 指向已删文件时，开机 `select_keybox` 因 `[ -f ]` 失败自动跳过并回落）。
- 输出：`deleted=1`／`file=<$1 原样>`。

## 3. 其余命令

### attest-log（:816-827）
- 入参 `$1`＝行数，默认 80（`${1:-80}`，**无 clamp、无数字校验**；非数字时 `tail` 的报错被 `2>/dev/null` 丢弃，输出为空，仍 exit 0）。
- 日志不存在 → 无输出，exit 0。
- 取最后 N 行后：`/data/system/packages.list` 可读 → 追加第 7 列；不可读 → 原样 6 列。
- 6 列格式（写入端 `native/keymint_local.cpp:317-330`）：`ts \t uid \t pid \t kind \t certs \t keyblob_bytes`；`ts` 秒级 epoch，`kind` ∈ {`generate`,`import`,…}，`certs`／`keyblob_bytes` 为十进制；TAB 分隔、无表头。UI 映射 `bridge.js:532-534`：f[0]=sec、f[1]=uid、f[2]=pid、f[3]=kind、f[4]=certs、f[5]=bytes、f[6]=pkg。
- ⚠ **第 7 列实机上恒为空**：拼接用 `awk -F'\t'` 读 `packages.list`，而该文件是空格分隔，`$2` 恒为空串 → `u[$2]` 永远查不到，每行只多出一个 TAB。UI 容错（`pkg: f[6] || ''`）。Rust 重写若要真正填包名，须按空格解析 `packages.list`（`pkg uid …`）并用 uid 匹配 —— 那是**行为变更**，需与 UI 同步。
- 轮转：hook 在 >256 KiB 时把文件重命名为 `.kl-attest.log.1`；本命令只读主文件。

### boot-hash（:781-795）
- 入参：无。
- 分支：core 可执行 **且** `/data/adb/keylens/boot.cache` 非空 → `core_run v4-boot-hash || true`：core 失败时**静默空输出**、exit 0（不回落 shell）。否则走 shell 兜底。
- 兜底字段（顺序固定）：`mode=auto`、`source=seed`、`configured=`（空值，行尾即 `=`）、`effective=<kl_derive boothash>`、`current=<getprop ro.boot.vbmeta.digest>`、`status=ok|diff`（两字符串相等即 ok；**两边都为空也判 ok**，与 `rust/src/v4.rs:464`「bh 空即 diff」不一致，重写须选定一侧）。
- `kl_derive <label>`（`common.sh:123-125`）＝`sha256(seed 文件原始字节 ‖ label 字面量)` 的小写 hex。

### backend-info（:206-227）
- 入参：无。14 个键，顺序固定：
  `backend`(=keylens) `backend_name`(=KeyMint) `module_dir`(=$MODDIR) `module_version`(=`module.prop` 的 `version`，读不到为空) `target_file`(=/data/adb/keylens/targets) `target_entries`(=`targets` 非空行数，无文件为 0) `keybox_file`(=active 绝对路径) `keybox_exists`(0|1) `keybox_bytes`(`wc -c` 或 0) `keybox_mtime`(`date -r +%s` 或 0) `keybox_hash_algo`(=sha256) `keybox_hash`(sha256 hex，文件缺则空) `keybox_not_after`(可空) `keybox_days`(`not_after` 空则为空)。
- `not_after` 取法与 doctor 不同：此处 `grep '^not_after=' | cut -d= -f2`，**多行会输出内嵌换行**破坏 kv 形状；doctor 用 while-read 循环取最后一行。正常只有一行。
- 13 位毫秒 → 前 10 位秒，再 `⌊(sec − now)/86400⌋`。

### log（:693-723 的 `log` 分支）
- 入参 `$1`＝行数，默认 60。
- core 可执行 → `"$CORE" log "$@"` 全权委托（core 侧 clamp 1..400、默认 60）。
- 兜底：`$KL_LOG` 存在 → 非普通文件则 stderr `日志路径不是普通文件` exit 1，否则 `tail -n ${1:-60}`；`$KL_LOG` 不存在但目录可进入 → `logcat -d -s KeyLens` 落临时文件后 tail；否则 stderr `无法访问日志目录` exit 1。
- 输出：raw 行，无包装。

### clear-log（:732-738）
- `: > /data/adb/keylens/keylens.log`；失败 → stderr `无法清空日志缓冲` exit 1；成功 `cleared=1`。无参数校验。

### backups（:855）／backup-create（:856）／backup-delete（:858）
- 三者共用 `backup_core`（:629-632）：`[ -x $CORE ]` 不成立 → stderr `备份命令需要当前版本的 keylens-core`，exit 1。成立则 `core_run <v4-*>`，stdout/stderr/退出码原样透传。
- `backups` → `v4-backups`：每行 3 列 `name \t mtime_secs \t files`（`files`=目录内非 `.` 开头条目数，按 mtime 降序）。
- `backup-create` → `v4-backup-create`：`created=1`／`name=snapshot-<secs>-<nanos>`／`files=<n>`。
- `backup-delete $1` → `v4-backup-delete`：`deleted=1`／`name`。**缺参不校验**，空串直传 core。

### backup-restore（:857, :634-646）
- 入参 `$1`＝快照名。同样先过 `backup_core`（缺 core → 上述 stderr + exit 1）。
- core 输出被 `$( )` 捕获（stdout 暂不直出），随后按内容做副作用：
  - 含 `refresh_identity=write` → `kl_write_hal_info`（重写 `.kl-hal-info` 与 `.kl-attest-ids`）
  - 含 `refresh_identity=clear` → 删 `.kl-hal-info` 与 `.kl-attest-ids`
  - `targets` 存在 → `kl_resolve_target_uids`（丢弃其输出）；否则删 `.kl-target-uids`
- 最后 `printf '%s\n'` 原样打印（等于去尾部换行再加一个）。
- 字段：`restored=1`／`name`／`pre_restore`／`refresh_identity`(write|clear|keep)。

### autosync-on（:760）／autosync-off（:761）
- on：`rm -f /data/adb/keylens/autosync_off` → 输出 `autosync=on`。删除失败被忽略（无检查）。
- off：`:` 截断创建 → `chmod 600` → 输出 `autosync=off`。创建失败仍报成功。
- 语义：文件存在即禁用自动纳入（`common.sh:298-300`），service 的 `kl_autosync_targets` 直接 return 0。

### update-fetch（:724-731）／update-install
- core 可执行 → `"$CORE" <cmd> "$@"` 透传；否则 stderr `更新命令需要包内的 keylens-core`，exit **2**（不是 1）。
- 字段由 core 定义：`update-fetch` → `saved`(绝对路径)／`bytes`；`update-install` → `installed=1`／`zip`／`how`(=`ksud`)。shell 侧不校验任何参数。

## 4. doctor 的 21 项（:249-448）

输出是**同一 stdout 混排**：先 4 行 kv，再每行 4 列 TSV（`add()` :253 打印 `名称 \t status \t 详情 \t 建议`，即 status 在第 2 列）。

```
checks=<TSV 行数>
bad=<第 2 列 == bad 的行数>
warn=<第 2 列 == warn 的行数>
skip=<第 2 列 == skip 的行数>   ← 源码无任何 add skip，恒 0
```

`status ∈ {ok, bad, warn}`。UI 按 `r[0..3]` 取值（`bridge.js:489-493`），默认只展示非 ok 行。固定 21 项按源码顺序如下，**第 11、12 项条件性缺失**（前提不满足时不占行），故运行时 19–21 行，计数以实际行数计。

| # | 名称 | 判定逻辑 | 详情文案 | 建议文案 |
|---|---|---|---|---|
| 1 | 权限 | `id -u` = 0 | ok：`以 root 运行` | 空 |
| | | 否则 | bad：`当前不是 root` | `从管理器打开 WebUI` |
| 2 | 模块身份 | `module.prop` 的 `id` == `keylens` | ok：`id=keylens · $version` | 空 |
| | | 否则 | bad：`id=${idv:-读不到}` | `重装 KeyLens 模块` |
| 3 | 种子 | `sb`＝`boot.cache` 的 `seedbytes`，为 0 则取 `wc -c .kl-seed`；`sb >= 32` | ok：`$sb 字节` | 空 |
| | | 否则 | bad：`缺失或不足 32 字节` | `重装模块或删除 /data/misc/keystore/.kl-seed 后运行 service` |
| 4 | 软件库 | `lib_state`（`common.sh:90-94`）：两个 .so 任一缺失=`missing`，`cmp -s` 相等=`match`，否则=`stale` | match ok：`模块库与正在使用的库一致`；stale warn：`当前库与模块库不一致`；missing bad：`库文件缺失` | 空／`重启 keystore2 或重启手机`／`重装模块` |
| 5 | 证词版本 | 读 `.kl-hal-info` 的 `attest_version`=`halv`、`os_patch`；`halv` 空 → warn。`patch`＝`os_patch` 为 6 位时改写成 `YYYY-MM`；`tv`＝`.kl-status` 的 `attest_version` | `halv` 空：`未写入`；`tv` 非空且 ≠`halv`：`库 v$((tv/100)) · 文件 v$((halv/100))`；否则 ok：`v$((halv/100))`，`patch` 非空时拼接 ` · 补丁 $patch` | `运行 service 或重启手机`／`重启 keystore2 让新版本生效`／空 |
| 6 | 设备标识 | `idsn`＝`.kl-attest-ids` 非空行数（`grep -c .`）；`tids`＝`.kl-status` 的 `attest_ids` | `idsn>=6`：`tids` 非空且 ≠`idsn` → warn `文件 $idsn 项 · TA 读到 $tids 项`；`tids` 非空 → ok `$idsn 项（含序列号）· TA 已读到`；否则 ok `$idsn 项（含序列号）`。`0<idsn<6` → warn `$idsn 项`。`idsn=0` → warn `未写入` | `重启 keystore2 让新标识生效`／空／空／`序列号/IMEI 可能读不到`／`运行 service 或重启手机` |
| 7 | keystore2 | `pid`=`pidof keystore2`；`maps`=`grep -E 'kl-keylens|kl-keymint' /proc/$pid/maps` | 含 `kl-keylens` → ok `pid=$pid · 已注入`；`pid` 非空 → bad `pid=$pid · 未注入`；`pid` 空 → bad `进程不在` | 空／`运行 service 或重启手机`／`检查 keystore2 是否正常` |
| 8 | 旧名残留 | 拼 `old`：目录 `/data/adb/modules/keylens_keymint` 存在 → `旧模块目录`；文件 `/data/misc/keystore/.kl-keymint.so` 存在 → 追加 ` 旧库文件`（**前导空格**）；`maps` 含 `kl-keymint` → 追加 ` 旧注入` | `old` 非空 → warn `$old`；否则 ok `clean` | `重启后由 customize/service 清理`／空 |
| 9 | keybox | active 不存在 → bad。存在但 `.kl-status` 无 `not_after` → warn。`days=⌊(sec−now)/86400⌋`（13 位取前 10 位） | 缺失：`文件缺失`；无状态：`有文件但没有状态`；`days<0`：`已过期（$days 天）`（`$days` 为负数）；`days=0`：`hours=(sec−now)/3600`，`<1` 时显示 `还有 <1 小时到期`，否则 `还有 $hours 小时到期`；`1..7`：`还有 $days 天到期`；`>7`：ok `还有 $days 天到期` | `到 keybox 页安装一份`／`确认 hook 已注入`／`换一份 Google 根 keybox`／`到期前换 keybox`／空 |
| 10 | keybox链 | `$MODDIR/bin/keylens-km-selftest` 可执行且 active 存在 → 跑 `selftest <active>` 解析 kv（`chain_certs` `chain_linked` `google_root` `root_cn` `selftest` `ids_match` `ids_reject`） | `selftest=ok` → ok `$certs 张 · 根=${root_cn:-?} · 链接完整`；否则 `chain_linked` 非空 → bad `$certs 张 · linked=$linked · google=${google_root:-?}`；否则 bad `自检失败`。工具缺失**或 active 缺失** → warn `自检工具缺失` | 空／`换一份完整链的 Google 根 keybox`／`看 keylens.log 或换 keybox`／`重装模块` |
| 11 | 标识校验 | 仅在第 10 项进入 selftest 分支时存在。`ids_match==ok && ids_reject==ok` → ok；`ids_match` 非空 → bad；两者皆空 → **不出行** | ok：`匹配的请求通过 · 伪造品牌被拒`；bad：`match=${ids_match:-?} reject=${ids_reject:-?}` | 空／`检查 .kl-attest-ids 或重启 keystore2` |
| 12 | 旧链 | 仅当 `.kl-attest.log` 与 active 都存在且 active `mtime>0`。按 TAB 取 `$4∈{generate,import}` 的行，`$1<kcut` 记 `old[$2]=1` 否则 `new[$2]=1`（`$2`=uid），统计「old 有、new 无」的 uid 数=`stale` | `stale>0` → warn `$stale 个应用只有换 keybox 前的出证`；=0 → ok `没有换 keybox 前的残留`；`kcut=0` 或文件缺 → **不出行** | `旧别名可能仍带旧链；重装该应用或清其数据可重建`／空 |
| 13 | keybox池 | 计 `/data/adb/keylens/keyboxes/manifest.tsv` 非空行数 | `>0` → ok `$pooln 份`；`=0` → warn `池子为空` | 空／`用 host 工具或本页安装 keybox` |
| 14 | 目标名单 | 计 `/data/adb/keylens/targets` 非空行数 | `>0` 且含整行 `com.google.android.gms` → ok `$n 个包`；`>0` 不含 → warn `GMS 不在名单里`；`=0` → warn `名单为空` | 空／`到目标名单页加入 com.google.android.gms`／`到目标名单页加入应用` |
| 15 | 属性 | `boot_props_ok`（:97-124）：`bh`＝`boot.cache` 的 `boothash`，缺失则 `kl_derive boothash`；**一次** `getprop` 全量转储，收集 `ro.boot.vbmeta.digest`→`digest:$v`、`ro.boot.verifiedbootstate`→`boot:$v`、`ro.boot.flash.locked`→`locked:$v`；同时抓 `prop_manufacturer`/`prop_soc`/`prop_model` 供第 16 项。三项全中（`digest:$bh`、`boot:green`、`locked:1`，以空格包围做整词匹配）→ `pok=1` | `pok=1` → ok `vbmeta/boot/locked 一致`；否则 warn `有属性与期望不符` | 空／`到属性伪装页立即应用` |
| 16 | 身份一致性 | 读 `identity.prop` 的 `MANUFACTURER`/`MODEL`；`MANUFACTURER` 与 `prop_manufacturer` 均非空且不等 → warn；否则 ok（**依赖第 15 项先跑，共享其全局变量**） | warn：`身份 $idmodel / $idman · 真机 $prop_model / $prop_manufacturer${prop_soc:+ · $prop_soc}`；ok：`与真机一致` | `Play 可能不核对，检测方可交叉核对原生字段`／空 |
| 17 | 补丁时效 | `SECURITY_PATCH` 空 → warn；`date -d` 解析失败 → ok；否则 `age=⌊(now−sps)/86400⌋`，`>180` → warn | 空：`没有 SECURITY_PATCH`；解析失败：`$idsp`；`>180`：`身份补丁 $idsp · 已 $age 天`；否则 ok `$idsp · $age 天` | `在身份页补齐`／空／`换一份更新的身份` |
| 18 | 审计 | 计 `.kl-attest.log` 非空行数 | 恒 ok：`$an 条出证记录`（**永不 warn/bad**） | 空 |
| 19 | watchdog | 读 `/data/adb/keylens/watchdog.pid`，非空且 `kill -0` 成立 → ok | ok：`pid=$wpid`；否则 warn `未运行` | 空／`重启手机或运行 service` |
| 20 | zygisk | `pidof zygiskd64-keylens` 命中 → ok；elif `pidof zygiskd64-keylens_keymint` → warn；否则 warn | `keylens 进程在跑`／`还是旧 keylens_keymint 进程`／`未运行` | 空／`重启手机`／`确认 OnyxZygisk 已启用` |
| 21 | 版本 | 恒 ok | `$modver`（`module.prop` 的 `version`，读不到为空串） | 空 |

## 5. 外部命令与降级路径

| 命令 | 外部依赖 | 缺失／失败时的行为 |
|---|---|---|
| keybox-pool | `$MODDIR/bin/keylens-core v4-keybox-pool` | 可执行则用；非 0 退出则静默回落 shell 实现 |
| boot-hash | `$MODDIR/bin/keylens-core v4-boot-hash` | 仅当 core 可执行且 `boot.cache` 非空才用；`|| true` → **失败即空输出**，不回落 |
| log／backups／backup-create／backup-delete／backup-restore／update-fetch／update-install | `$MODDIR/bin/keylens-core` | log 可回落 shell；备份类 stderr `备份命令需要当前版本的 keylens-core` exit 1；更新类 stderr `更新命令需要包内的 keylens-core` exit **2** |
| doctor 第 10/11 项 | `$MODDIR/bin/keylens-km-selftest` | 不可执行 → warn `自检工具缺失`（与「active 缺失」共用文案） |
| doctor 7/8/15/20 | `pidof`、`getprop`、`/proc/*/maps` | 无降级；`pidof` 空即 bad/warn |
| doctor 5/9/17、backend-info、keybox-pool | `date -r`、`date -d`、`date +%s`、`stat -c %Y` | 失败时 `|| echo 0` 兜 0；`days` 可能为空串 |
| keybox-save/use | `base64 -d`、`sha256sum`、`mktemp`、`chcon`、`chown`、`cmp` | `base64 -d` 失败得到空文件 → `empty keybox`；`chcon` 失败静默（`2>/dev/null`），但 SELinux 上下文缺失会导致 hook 读不到 |
| attest-log | `tail`、`/data/system/packages.list` | 该文件不可读 → 输出 6 列（见 §3 第 7 列恒空） |
| 全部 | `awk`/`grep`/`sed`/`sort`/`wc`/`kill` | 无 busybox 兜底，靠 PATH 里的 toybox/magisk |

## 6. 重写陷阱清单

1. **退出码不是 0/1 二值**：未知命令 = 2，update-* 缺 core = 2，其余失败 = 1。
2. **半成功**：`keybox-save`／`keybox-use` 在 `kl_keybox_remember` 失败时 active 已换、池已写，仍 exit 1 —— 重写不可改为「整体回滚」。
3. **判等一律按字节**：active 判定、`keybox-next` 跳过、`keybox-delete` 拒删都用 `cmp`，不是文件名或 sha 列。
4. **13 位判定用长度**：`${#after}` = 13 取前 10 位；10 位秒值也接受；不做数值范围检查。
5. **doctor 的 `skip` 恒 0**，且 21 项里 2 项条件性缺失；计数必须按实际写出的行数算。
6. **第 15、16 项共享一次 `getprop` 的全局变量**，顺序不可换（否则 `prop_manufacturer` 为空，第 16 项恒 ok）。
7. **每次写 keystore 目录都在 umask 077 下**，且必须 `keystore:keystore` + `u:object_r:keystore_data_file:s0`，**先修属性再 rename**（§1 最后一条）。
8. **`now` 是每行/每次调用重取**：doctor 长输出、keybox-pool 多行跨秒会得到不一致的 `days`；Rust 取一次 now 更稳，但属可接受偏差。
9. **`backend-info` 与 `doctor` 的 `not_after` 取法不同**（前者 cut 全部匹配行、后者 while-read 取最后一行）；正常只有一行。
10. **`log` 的 clamp 只在 core 侧**（1..400，默认 60）；shell 兜底无 clamp，默认 60。
11. 所有路径硬编码，无环境变量开关；`MODDIR` 由 `$0` 推导，重写时需显式传入模块根。
