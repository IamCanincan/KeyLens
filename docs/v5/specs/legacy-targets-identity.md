# KeyLens v5 规格：targets / identity / props 共 13 条命令（Rust 重写契约）

> 来源：`native/automation/webui.sh:65-88,229-247,573-627,649-861`（命令实现与最外层 `case` 分发）与 `native/automation/common.sh:4-25,110-125,227-296,358-435`（路径常量、seed 派生、名单解析、属性期望表、HAL 写出）；字段消费口径核对自 `native/webui/src/bridge.js:20-30,404-411,472-480,539-548`、`native/webui/src/screens.js:841-849,913-929`。只写契约，不写实现。

## 0. 公共前提

- 入口：`sh <MODDIR>/webui.sh <cmd> [arg…]`；`cmd=$1` 后立即 `shift`，余下参数**按位置**传给命令，无 `k=v` 形式。多余参数一律忽略，不报错。
- 启动顺序（`webui.sh:7-12`）：`MODDIR=${0%/*}` → `PATH` 前置 `/data/adb/ksu/bin:/data/adb/magisk:/system/bin:/system/xbin` → `umask 077` → `. common.sh` → 除 `contract` 外每条命令先跑 `kl_migrate_home`（把 `/data/adb/keylens-*` 旧散落路径迁入 `/data/adb/keylens/`）。
- `kv` 输出原语：`printf '%s=%s\n' k v`，**值内不做任何转义**，空值输出 `k=`。
- 未命中命令：stderr `未知命令：<cmd>` + 退出 2。本文 13 条命令自身失败几乎都用**退出 1**。
- 路径（`common.sh:4-25`）：`LIST=/data/adb/keylens/targets`（包名真源，root:root 0600，每行一个包名）、`EVER=/data/adb/keylens/ever`（历史包名，只增不减）、`UIDMAP=/data/misc/keystore/.kl-target-uids`（UID 快照，见 §12）、`IDENTITY=/data/adb/keylens/identity.prop`（+ `.bak`）、`HAL=/data/misc/keystore/.kl-hal-info`、`IDS=/data/misc/keystore/.kl-attest-ids`、`PROPS_OFF=/data/adb/keylens/props_off`、`CACHE=/data/adb/keylens/boot.cache`、`SEED=/data/misc/keystore/.kl-seed`、`OLDI=/data/adb/keylens-identity.prop`（旧 companion 兼容副本）。
- 临时目录：`mktemp -d /data/local/tmp/keylens-webui.XXXXXX`，退出时 `rm -rf`；创建失败 → 命令退出 1。
- **委派规则（关键）**：若 `<MODDIR>/bin/keylens-core` 可执行，`targets`/`target-meta`/`apps`/`icons`/`props`/`identity` 由 core 接管（`v4-targets` 等）；WebUI 更进一步直连 core，仅在 `errno!=0 && !timeout` 时回落到 `webui.sh`（`bridge.js:249-265`）。Rust 重写必须同时满足两条路径，逐处差异见各节「降级」。

## 1. targets

- 参数：无。语义：列出**包名真源**全部条目，与实际安装状态无关。
- 输出：每行一个包名 + `\n`；去重并按字节序升序。文件不存在/为空 → 零字节输出。
- 读：`LIST`。写：无。外部命令：`sort`（仅 shell 路径）。
- 退出码：无 core → 恒 0；有 core 且 core 失败且 `LIST` 不存在 → 1（`[ -f ] && sort` 的失败状态透出）。
- 降级差异：core 先 trim 每行首尾空白再去重排序，shell 的 `sort -u` 不 trim。

## 2. target-meta

- 参数：无。输出：TSV **4 列、无表头**，每行 `name \t base \t kind \t detail`，行序 = `LIST` 文件顺序（既不排序也不去重）。
- 列义：`name` = 文件中的行（core trim）；`base` 恒等于 `name`；`kind` 恒为字面量 `plain`；`detail` = 该包名 UID 的十进制（`packages.list` 第 2 列）。**查不到 UID 时为空字符串，行以 `\t` 结尾**；未安装的包必须照样输出一行。
- 读：`LIST` + `/data/system/packages.list`（`<pkg> <uid> <flags> …`，空白分隔）。写：无。
- UID 语义：同一包名出现多次（多用户/profile）时**后出现者覆盖**（core 单测钉住 `10201` 胜出）。外部命令：`pm list packages -U`（仅当 `packages.list` 不可读）。
- 失败/降级：`LIST` 不存在 → 零输出、退出 0；core 不可用或失败 → shell awk 联接；`packages.list` 不可读时先建 `pkg\tuid` 临时映射，`pm` 也失败 → `exit 1`。
- 空行差异：core 跳过空行；shell awk 把空行输出成 `\t\tplain\t`。
- WebUI 绑定：按 4 列解析，第 4 列为 `undefined` 的行被丢弃，并用 `Object.keys(meta).sort()` 反推名单。

## 3. apps

- 参数：`$1` ∈ {空, `system`, `launchable`, `all`, 其他}；其他值等同空。
- 输出：每行一个包名，升序去重（core）；剥掉 `package:` 前缀与尾部 `[N]` 多用户后缀。
- 语义（core，权威）：空 = 第三方（`-3`）；`system` = 全部**减**第三方；`all` = 全部；`launchable` = 含 `MAIN`/`LAUNCHER` 组件的包。
- 外部命令：`cmd package list packages [extra] --user all`，输出为空/失败则退回 `pm list packages [extra]`；`launchable` 用 `cmd query-activities --components -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`，只取含 `/` 的行、`/` 前的包名。写：无。
- 失败：两者都不可用 → 零输出、退出 0。
- 降级差异（`webui.sh:697-707`）：`system` 实为**全部包**（不减第三方）；`all` 落到第三方；只 `sort` 不去重；`launchable` 用 `--brief` 加 `sed -n 's/.*packageName=\([^ ]*\).*/\1/p'`，该机型 `--brief` 输出不含 `packageName=`，实际常为空。

## 4. icons

- 参数：`$1` = 逗号分隔包名（`p1,p2`）。空 → 零输出、退出 0。
- 输出：TSV **3 列、无表头**，每行 `pkg \t label \t icons/<pkg>.png`；第 3 列是相对 `<MODDIR>/webroot/` 的路径，WebUI 直接当图片 src。取不到的包：缓存快路径输出 `pkg \t \t `（两空列，行尾仍带第二个 `\t`），冷路径**不输出**该包、只写入缓存等下一轮命中。
- 包名校验：首字符必须是 ASCII 字母；含 `/`、`..` 或非 `[A-Za-z0-9._-]` 的整项丢弃；全被丢弃 → 零输出、退出 0。
- 读：`/data/data/com.android.launcher3/databases/app_icons.db` → `com.google.android.apps.nexuslauncher/…` → 遍历 `/data/data/*/databases/app_icons.db`。
- 写：`<MODDIR>/webroot/icons/<pkg>.png`（0644）、`<dir>/index.tsv`（3 列缓存，0644）、`<dir>/.dbmtime`（图标库 mtime 的**秒**值，0644）、目录 0755。
- 外部命令：`sqlite3`（冷路径单条 `select`，用 `writefile()` 落 PNG）；`app_process -Djava.class.path=<MODDIR>/lib/icondump.dex /system/bin IconDump <逗号包名> <dir> 192` 补缺，单批上限 120 个。
- 失败：无图标库 → stderr `未找到桌面图标缓存 app_icons.db`，退出 0；无 `sqlite3` → stderr `未找到 sqlite3，无法读图标缓存`，退出 0；目录建不出 → 退出 1。
- 降级：shell 分支是 `icons) : ;;`（空操作），**没有任何 shell 实现**；core 缺失时该命令静默返回零输出。

## 5. restore-apps

- 参数：`$1` 逗号分隔（实现用 `tr ',' ' '` + 未加引号 `for` 分词，故空格/换行也分隔，且 `*`/`?`/`[` 会触发路径展开——属缺陷；Rust 侧应只按 `,` 切分）。
- 逐项校验：非空且只含 `[A-Za-z0-9._-]`，否则静默跳过且不计数。**不校验是否已安装**。
- 写：`LIST`（不存在则创建）；已存在则跳过；否则追加后 `sort -u` 原子替换 + `chown root:root` + `chmod 600`。若 `EVER` 已存在且不含该包，追加进 `EVER`（`EVER` 不存在时不创建）。
- 之后必做：`kl_ever_init`（`EVER` 缺失则复制 `LIST`）→ `kl_resolve_target_uids <UIDMAP>`（重建 UID 快照，stdout/stderr 全部丢弃）。
- 输出：唯一一行 `restored=<实际新增条数>\n`；WebUI 要求该键存在（`KV_REQUIRED`）。退出码恒 0，仅临时目录创建失败 → 1。
- `restored` 只统计真新增；重复项与非法名都不计入。

## 6. remove-apps

- 参数/切分/校验同上。
- 写：`LIST` —— 按**整行精确匹配**（`grep -vxF`）删除后原子替换 + `chown root:root` 0600。**不删 `EVER`**，所以移出的包仍能在「已排除」里找回。
- 之后：`kl_resolve_target_uids <UIDMAP>` 重建 UID 快照。输出：`removed=<实际删除条数>\n`。
- 失败：`LIST` 不存在 → `removed=0`、退出 0；临时目录失败 → 1。

## 7. identity

- 参数：无。输出：**恰好 13 行** `KEY=VALUE`，键名与顺序固定：`FINGERPRINT, MANUFACTURER, MODEL, SECURITY_PATCH, OS_VERSION, OS_PATCH, VENDOR_PATCH, BOOT_PATCH, DEVICE_INITIAL_SDK_INT, PROP_OVERRIDES, spoofBuild, spoofProps, spoofVendingBuild`。
- 排序规则：先按文件出现顺序输出（每键只认**第一次**出现），再按上表顺序把未出现的键补成 `KEY=`（空值）。表外键忽略。
- 值 = 该行**第一个** `=` 之后的全部内容（不 trim、可含 `=`）。无 `=` 的行整行当键名（core 直接跳过）。
- 读：`IDENTITY`；不存在 → 13 行全空值。写：无。外部命令：无。退出码恒 0；**core 存在但 core 失败时不回退 shell**（`|| true`），会得到空或部分输出。

## 8. identity-save

- 参数：`$1` = base64 文本，解码后为按行 `KEY=VALUE`（WebUI 发 13 键全量，空值也发 `KEY=`；`PROP_OVERRIDES` 用 `;` 分隔多条）。
- 校验顺序固定，任一失败 → stderr 文案 + 退出 1，**不落盘**：① 解码为空 → `empty payload`；② 键不在 13 键白名单 → `unknown identity field: <key>`；③ 值含 `[![:print:]]`（任何非可打印字节，CRLF 的 `\r` 会被拒）→ `control character in <key>`；④ 合并后 `FINGERPRINT` 为空 → `FINGERPRINT 不能为空`。
- 合并规则：旧文件里**本次未提交**的键原样保留在前（保持原顺序），提交行按提交顺序追加在后 → 重复提交的键会「移到文件末尾」。
- 写：`IDENTITY.bak`（仅原文件存在时）→ 新 `IDENTITY`（root:root 0600，`mv` 原子发布）；若 `OLDI` 存在再复制一份过去（同样 0600）。
- 写后副作用：`kl_write_hal_info` 重写 `HAL`（5 行：`os_version/os_patch/vendor_patch/boot_patch/attest_version`）与 `IDS`（`brand/device/product/manufacturer/model/serial/imei/imei2/meid`，仅非空项），均 `keystore:keystore` 0600 + `chcon …:keystore_data_file:s0`。
- 进程重启：对 `com.google.android.gms.unstable`、`com.android.vending` 各 `pidof` → `kill`（默认 SIGTERM）。
- 输出：`saved=1`、`fields=<提交行数>`（含重复键，非合并后条数）、`restarted=<空格分隔的已杀进程名>`（首个名字前无空格；无则 `restarted=`）。
- 隐式依赖：`HAL` 缺省值由 `SECURITY_PATCH` 派生（`os_patch` 取去 `-` 后前 6 位、`vendor_patch` 前 8 位、`boot_patch=vendor_patch`、`OS_VERSION` 缺省 `170000`），TA 按这套值出证。

## 9. props

- 参数：无。输出：TSV **4 列、无表头、固定 17 行**：`name \t current \t expected \t status`。
- 顺序与期望值（前 15 条来自 `kl_props_expected`，后 2 条追加）：`ro.boot.vbmeta.digest=<boothash>`、`ro.boot.vbmeta.public_key_digest=<bootkey>`、`ro.boot.vbmeta.device_state=locked`、`ro.boot.flash.locked=1`、`ro.secureboot.lockstate=locked`、`ro.boot.verifiedbootstate=green`、`ro.boot.veritymode=enforcing`、`ro.boot.selinux=enforcing`、`vendor.boot.verifiedbootstate=green`、`vendor.boot.vbmeta.device_state=locked`、`sys.oem_unlock_allowed=0`、`ro.adb.secure=1`、`ro.debuggable=0`、`ro.force.debuggable=0`、`ro.secure=1`、`ro.build.type=user`、`ro.build.tags=release-keys`。
- `status` ∈ `ok | diff | missing`：`current` 为空 → `missing`；与 `expected` 逐字节相等 → `ok`；否则 `diff`。`current` 为空时第 2 列为空串（行内出现两个连续 `\t`）。
- `boothash`/`bootkey`：优先读 `CACHE` 的 `boothash=`/`bootkey=`，缺失则现算 `sha256(seed ‖ label)` 十六进制（`SEED` 不足 32 字节 → 空串）。
- 读：`CACHE`、`SEED`；执行 `getprop` **一次**。写：无。退出码恒 0。
- 降级差异：shell 解析 `[name]: [value]` 只去掉**一个**结尾 `]`，core 去掉全部结尾 `]`；值内含 `]` 时两者不同。

## 10. props-apply

- 参数：无。前置 `ensure_seed`：`SEED` 不存在或 <32 字节则 `dd if=/dev/urandom bs=32 count=1` 现生成（`keystore:keystore` 0600 + chcon）；生成失败 → stderr `seed missing`、退出 1。
- 动作：对 §9 前 15 条逐个 `resetprop -n <name> <value>`（已相符也照写）；再 `resetprop` 全量 dump，把所有匹配 `ro.*\.build\.tags` 的键设为 `release-keys`、匹配 `ro.*\.build\.type` 的键设为 `user`。
- `resetprop` 选择：`/data/adb/ksu/bin/resetprop` 可执行则用之，否则用 `PATH` 里的 `resetprop`。
- 输出：重跑一次 props 读取后 `applied=<输出行数>`（恒 17，**不是成功条数**）、`mismatch=<status != ok 的行数>`。退出码：成功 0，临时目录/seed 失败 1。

## 11. props-on / props-off

- 语义：`PROPS_OFF` 文件存在 = 属性伪装关闭（`kl_props_disabled`）。
- `props-on`：`rm -f PROPS_OFF`（不存在也成功）→ 输出 `props_masking=on`。
- `props-off`：创建/截断 `PROPS_OFF` + `chmod 600` → 输出 `props_masking=off`。
- 无参数、无外部命令、恒退出 0；不写 `CACHE`，不改任何系统属性。

## 12. 横切依赖与陷阱

- UID 快照（`kl_resolve_target_uids`，`common.sh:255-287`）：读 `LIST` + `pm list packages -U`，输出**每行一个十进制 UID**，首行恒 `0`，升序去重；先 `chown keystore:keystore` + `chmod 600` + `chcon` 再 `mv` 发布（hook 监听 `IN_MOVED_TO`，先 mv 后 chown 会让 hook 永久退回 `{0,2000}`）；内容与旧文件相同也照样 `mv`（借机触发一次干净重载）；**一个 UID 都没解析出来时不写文件、保留旧快照并返回 1**（避免开机早期投递空名单）。
- 名单与 UID 分离：`LIST` 是包名真源，`UIDMAP` 只是按当前安装状态解析出的快照；后端只认 UID，所以「加入未安装的包」表现为 `target-meta` 中 uid 为空、`UIDMAP` 中无此项。
- isolated 应用（uid 90000–99999 的隔离进程）没有包名，永远不进名单；这组命令只做「包名 → UID」单向解析，不做 UID → 包名反查（唯一例外是首次 seed 时从 `UIDMAP` 反推包名）。
- 系统包 vs 第三方：自动纳入只走第三方（`pm list packages -3`）且受 `autosync_off` 开关控制；系统包仅由固定清单 `com.google.android.gms com.android.vending com.google.android.gsf com.google.android.gms.supervision com.eltavine.duckdetector` 在首次 seed 时加入，不会自动增删。`apps` 的 `system` 档是「全部 − 第三方」。
- `EVER` 只增不减：`target_add` 写、`remove-apps` 不写，因此「移出过」的包可恢复。
- 权限：`LIST`/`EVER`/`IDENTITY` 为 `root:root 0600`；`UIDMAP`/`HAL`/`IDS`/`SEED` 为 `keystore:keystore 0600` + SELinux `u:object_r:keystore_data_file:s0`；`webroot/icons/*` 为 `0644`。
- 输出硬要求：这些命令**只能**输出 `k=v` 行或 TSV/纯文本行，不得有 JSON、表头，不得用空格代替 `\t`；数值字段（`restored`/`removed`/`applied`/`mismatch`/`fields`/`saved`）必须是无前导零十进制整数，`saved` 恒为 `1`。
- WebUI 一致性闸门：上述写命令退出码为 0 但缺 `KV_REQUIRED` 键（`restored` / `removed` / `saved fields` / `applied mismatch` / `props_masking`）时，会被判「命令层返回格式不一致」并置全局契约告警。
