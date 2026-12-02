# v5 架构（从底层重构）

状态：设计定稿，实现进行中。基线提交 `e3cb215`（v4 工作树快照），可随时回滚对照。

## 1. 目标与不变量

目标：把 v3 三家控制台与 v4 自托管 KeyMint 合成**一棵树、一个核心、一条构建链**，验收是真机
Play Integrity 三绿（BASIC / DEVICE / STRONG）+ 体检 `bad=0` + 全部闸绿 + 一条命令出包。

不变量（任何阶段都不得回归）：

1. 注入后 keystore2 正常启动、正常响应非目标应用；注入失败时系统仍可用（fail-safe 而不是 fail-open）。
2. 名单内应用的 `generateKey/importKey/begin/update/finish/deleteKey/upgradeKey/getKeyCharacteristics`
   由模块内 TA 服务；名单外应用**一个字节都不经过** TA。
3. keybox 热换、开机自愈（keystore2 重启后重新注入）、卸载干净。
4. 真机 `selftest` 链 5 张、根为 Key Attestation CA1；体检 21 项 `bad=0`。

## 2. 目录布局（单树）

```
module/                 运行时树，原样刷入 /data/adb/modules/keylens
  module.prop  customize.sh  post-fs-data.sh  service.sh  uninstall.sh
  bin/      keylens-core  keylens-toolbox（watch / inject / keys 三合一）  keylens-km-selftest
            klapps.dex（应用名/图标旁路，app_process 跑）
            keylens-inject / keylens-watch / keylens-keys 是 exec 包装脚本，仍指向 toolbox
  lib/      libkeylens.so（身份库只发一份，在 zygisk/arm64-v8a.so）
  webroot/  index.html（构建产物，不入库）
core/                   Rust 核心：唯一命令实现 + 启动编排 + 状态读写
  src/main.rs  src/registry.rs  src/cmd/*.rs  src/state/*.rs  src/gen/*.rs
native/
  intercept/            inject.cpp  hook.cpp  route.cpp  targets.cpp  wire.cpp
  identity/identity.cpp Zygisk 身份伪装
  keylens-km/           Rust TA（保留原 crate 名，C ABI 在 include/keylens_km.h）
  third_party/          keymint / boringssl / interfaces / frameworks-native / zygisk
  build/                NDK 构建脚本（原 native/build-*.sh）
webui/                  前端源码（api/ui/theme/demo + pages/*，MD3）；构建产物 module/webroot/index.html
schema/                 paths.json（路径/常量唯一源）+ tools/gen.mjs（生成 Rust 常量与 C 头）
tools/                  build.sh（唯一构建入口）、build-native.sh、install-device.*、自检脚本
tests/                  fixtures/（真机 core JSON 夹具）；单元与契约测试在 core/src 单测里
docs/                   HANDOFF.md（v3/v4 历史，不再更新）→ v5/ARCH.md、v5/spec-*.md、v5/survey-*.md
```

旧 `module/lib/*.sh`、`module/backends/`、`rust/src/read_cmds.rs` 的 v3 命令层全部删除；v3 里仍然
有用的逻辑（keybox 池、属性表、身份目录）在 `core` 里重写，不搬运 shell。

## 3. 分层与依赖方向

```
schema/paths.json ──gen──▶ core/src/gen/paths.rs
                  ──gen──▶ native/keylens-km/include/keylens_paths.h
                  ──gen──▶ module/lib/paths.sh（仅供解释器脚本用，≤10 行）
schema/contract.json ──▶ 已取消：注册表手写在 core/src/registry.rs，`keylens-core contract` 即导出
                     ──单测对拍──▶ 界面调用名、EXPECT_API、KV_REQUIRED 三方一致
```

依赖只能向下：`webui → contract.json → core`，`native ← paths.h`。
**禁止**再出现同一常量在 C++/Rust TA/Rust core/shell 各写一遍（现状 4 份），也禁止命令层与 shell
双实现（现状 17/34 条双实现）。

## 4. 命令契约

- 二进制：`/data/adb/modules/keylens/bin/keylens-core <command> [k=v ...]`。
- 入口壳：`module/webui.sh` 只有三行 `exec "$MODDIR/bin/keylens-core" "$@"`；KSU 的 `exec` 桥不变。
- 输出：**JSON 单对象**，UTF-8，无日志污染（日志走 stderr 或日志文件）。
  - 成功：`{"ok":true,"api":5,"data":{...}}`
  - 失败：`{"ok":false,"api":5,"error":{"code":"E_NOT_FOUND","message":"…","hint":"…"}}`
- 退出码只有一个含义：`0` 成功（含业务失败，业务失败在 JSON 里）、`2` 参数错误、`3` 未知命令。
  不再用「exit 2 有三种含义」的旧约定。
- `keylens-core contract` 输出全部命令的自描述 JSON：`name/args/reads/writes/write/out/page`，
  WebUI 启动时校验 `api` 并据此渲染；缺字段即报错，不再靠 `KV_REQUIRED` 手写表。
- 参数只允许 `k=v` 形式（位置参数只保留 `contract`、`doctor` 这类无参命令），值里含空格的用 JSON 字符串。

命令清单以 `keylens-core contract` 为准（注册表手写在 `core/src/registry.rs`），共 34 条，分六块：
状态与契约（contract、status、doctor、pi、log、clear-log）、名单（targets、apps、restore-apps、
remove-apps、deny-apps（action=list/add/del，排除名单）、app-meta（按包名取应用显示名与图标，
给名单页用）、import-ts（一次性导入 TrickyStore 的
target.txt + keybox.xml）、autosync（mode=on/off））、身份（identity、identity-save、
identity-refresh、profile（按应用覆盖，pkg/data/del））、
keybox（keybox-pool、keybox-save、keybox-use、keybox-next、keybox-delete、keybox-bind、
keybox-bind-list、keybox-verify、keybox-prune、keybox-fetch、keybox-sources、keybox-revoke-check、
keys）、两个策略开关（auth-token、boot-source）、外观（theme：读系统动态取色的角色色）。

2026-11-30 按 AlwaysStrong / OMK 的功能面对齐时删掉了 16 条诊断与便利命令
（env、compat、store-check、rkp、audit、attest-log、boot-hash、backups 四条、update 两条、
profile 三条），理由与替代路径见 `docs/v5/HANDOFF.md` §24。

2026-12-02 按 PIF / TrickyStore / OMK 的能力面补了三条：`deny-apps` 把应用**排除**出拦截
（强制走真 TEE，优先于固定目标与自动同步）、`profile` 写按应用身份覆盖、`import-ts` 一次性
搬 TrickyStore 的名单与钥匙箱。三条都是「已有实现补入口」，没有改路由架构。

当天晚些又按用户的「只留必要的」做了减法：身份白名单缩到 `FINGERPRINT` 与 `SECURITY_PATCH`
两项（界面只填这两项，厂商/机型/各级补丁/首次 API 由 core 按随包目录补进 `identity.prop`，
见 §29.2），并删掉 `profile`、`identity-scope`、`props` 三条命令；`spoof*` 开关与
`spoofSignature` 不再暴露给界面，native 代码保留（精简 native 的尝试因真机不注入已回滚）。
命令面 35 → 32，详见 `docs/v5/HANDOFF.md` §29。按应用补丁级别的 native 查表机制保留，
`.kl-uid-patch` 只剩全局行。

2026-12-03 名单页要显示应用名与图标，补回一条 `app-meta`（`bin/klapps.dex` + `app_process`
问 PackageManager 要 label 与 64px WebP，界面自己回填），命令面回到 **34 条**。它是纯读命令，
不进路由、不改名单。同一天 `apps` 的返回里多了 `rows`（`[{pkg,uid}]`）：按应用绑定 keybox 要
用 uid 下命令，界面不想为一屏列表再查一遍 `targets`；`packages` 保留给只关心包名的调用方。

2026-12-03 晚用户说「能加就去加」，把 `profile` 恢复成第三十四条命令：写 `profiles/<包名>.prop`，
界面只暴露指纹/厂商/机型/安全补丁四个字段；补丁键同时摊平进 `.kl-uid-patch` 的 uid 行，
该应用出证时就带自己的补丁级别。它的 `writes` 含 `profiles_dir`/`uid_patch`，会拿模块锁。

同一轮 WebUI 多了第一个三级页 `#/evidence/bind`（按应用绑定）：列表复用名单页那套板块行
（图标 + 显示名 + 包名、第三方/系统两档、搜索），顶部选一份池里的 keybox，行内「绑定/解除」
直接写 `keybox-bind`。路由层 `depthOf` 从「按 tab 定层级」改成「tab 层级 + `sub` 再加一层」，
`seedHistory` 相应补中间格，返回键才落得对。

联网只有一个出口：`core/src/net.rs` 的 `net::command()`（设备上没有 HTTP 库，一律调系统 curl）。
它统一带 `--connect-timeout 5 --retry 2 --retry-delay 1 --retry-all-errors`——真机实测到
`curl: (35) TLS connect error … OPENSSL_internal:invalid library` 是假 IP / 代理层在抖，
不带重试会被误判成「没联网」，吊销名单与 keybox 拉取就退回过期缓存。

## 5. 状态与路径

唯一真源 `schema/paths.json`，生成三份常量。运行时目录不变（保持与 v4 设备状态兼容）：

- `/data/adb/keylens/`：`targets`、`deny`（排除名单：这些应用强制走真 TEE）、`ever`、`identity.prop`、
  `identity.cache`（identity-refresh 的清单缓存）、`props.json`、`keyboxes/{manifest.tsv,selected,*.xml}`、
  `profiles/<包名>.prop`（按应用身份覆盖，0600）、`backups/`、`autosync_off`、`keylens.log`、
  `env.cache`、`boot.cache`、`.lock`。
- `/data/misc/keystore/`（`keystore:keystore 0600`，label `keystore_data_file`）：`.kl-seed`、
  `.kl-keybox.xml`、`.kl-hal-info`、`.kl-attest-ids`、`.kl-target-uids`、`.kl-uid-patch`、`.kl-status`、
  `.kl-attest.log`、`.kl-early-boot`、`.kl-keylens.so`。`.kl-uid-patch` 是「uid → 补丁级别」的摊平表
  （首行 `default` 全局值，其余行来自 `profiles/<包名>.prop` 里显式写过的补丁键，见 §31），hook 出证前
  按调用 uid 查表再推给 TA。补丁与指纹的构建强绑定：`SECURITY_PATCH` 只能随指纹整条换
  （实测单独改往前往后都会掉到 BASIC），界面只读。
- 写盘统一走 `write_atomic(path, bytes, owner, mode)`：同目录 tmp → chmod → **chown** → rename →
  fsync(dir)。顺序是踩坑换来的：`chown` 在 `rename` 前，否则 hook 收不到 `IN_MOVED_TO`（见
  v4 的 `common.sh` 2026-11-17（文件已随单树收口删除） 三红事故注释）。
- 锁：`/data/adb/keylens/.lock` 上的 `flock`，可重入（子进程继承 `KL_LOCK_HELD=1`）。所有写命令在锁内。

## 6. 启动编排

shell 只保留「时序 + 外部程序」这两件事，业务逻辑全在 core：

| 阶段 | 入口 | 内容 |
| --- | --- | --- |
| post-fs-data | `module/post-fs-data.sh`（≤15 行） | `keylens-core boot early`：ensure seed、写身份属性（输出 `k=v` 由 shell 逐条 `resetprop`） |
| late_start | `module/service.sh`（≤50 行） | 等 `sys.boot_completed` → `keylens-core boot late`：HAL/IDS/keybox/名单 → 同步 lib → `keylens-inject`；起 `keylens-watch` 与「六小时一轮的管家」 |
| 常驻 | `keylens-watch`（C++，保留） | servicemanager 事件 → 重新注入；`packages.list` 变化 → `keylens-core targets refresh`；每 5 分钟看一次 `keybox-pool`，生效箱过期且池里有可用备用箱时跑 `boot late` 换箱（30 分钟最多一次） |
| 管家 | `service.sh` 里的 `while sleep 21600` | `keybox-fetch`（按 `keybox.sources` 拉候选）+ `keybox-revoke-check` + 可选 `identity-refresh` + `boot late`（prune 过期箱、`proactive_rotate` 选箱、必要时重注入）+ `keys all=1` |

`boot late` 内部按依赖排序并各自带超时，任一步失败写 `.kl-status` 的 `stage=` 字段，体检据此点名。
`.kl-status` 的其余字段由 hook 写：`not_after`（叶证书到期，秒）、`expired`（到期后由
`WatchExpiry()` 每秒级检查置 1）、`attest_version`、`attest_ids`、`pid`。`expired` 是「这一刻链还能不能用」
的硬事实，`status` 的 `strong_ready` 与 `doctor` 的 keybox 行都以它为准。hook 只负责报，不动路由
（把请求打回真 TEE 会让已建的密钥直接失败，比继续用过期的链更难查）；换箱由 root 侧的
`keylens-watch` 调 `boot late` 完成。

早启状态是另一条落盘的硬事实：`keystore/.kl-early-boot` 由 `boot early` 删、`boot late` 写，
`KlDevice` 构造时读它重放「整机已离开直启」，因此 keystore2 重启后 `EARLY_BOOT_ONLY` 的密钥
仍然报 `EARLY_BOOT_ENDED`（只靠框架那一次 `earlyBootEnded()` 调用会丢）。

**自动维护链**：选箱顺序是「有 Google 根 > 用户选中 > 到期最远」，`keybox-use` / `keybox-next`
/ 管家换箱成功后都会重启 `com.android.vending` 与 `com.google.android.gms.unstable`，让它们丢掉
旧链缓存立即重新出证。所以池里只要有一份长期有效的 Google 根 keybox，叶证书到期当天三绿会自己
接上，不需要用户操作。

换箱本身不重签目标应用的旧链：135 个 uid、几千把密钥在真机上要半分钟级，同步做会把界面拖成
「卡死」，用户还会再点一次叠出并发重签。`keybox-use` 默认只切箱 + 重启消费者，旧链由 6 小时
管家里的 `keys all=1` 增量补（它按「已由当前 keybox 签过就跳过」判断，只补真正落后的）；要当场
重签显式加 `resign=1`。

导入与启用是两件事：`keybox-save` 在池里已有一份生效箱时只入池、不切换（返回
`activated:false` 和一句警告），首次安装（池空）才自动启用；确实要导完就切，加 `activate=1`。

**吊销名单**：`keybox-revoke-check` 拉 Google 的 attestation 状态表（12 小时缓存，断网回落旧名单），
把池里每份 keybox 的证书序列号逐张比对；命中就把这份挪进 `keyboxes/revoked/` 并从 manifest 去掉，
生效中的那份只标记，交给随后的选箱阶段换掉。开机与六小时管家各跑一次。

**痕迹自查**（构建验收里跑，模块不再暴露 `audit` 命令）：`tools/verify-device.ps1` 检查 `/data/adb/keylens` 整棵树与 `/data/misc/keystore/.kl-*`
是否只有属主可访问、属主是否 root/keystore，以及 `getprop` 里有没有指向本模块的属性；
`verify-device.ps1` 把它当硬断言（真机上靠它抓出 `expired/` 0777、`.lock` 0666 两处暴露）。

> **否决记录（2026-11-28）**：曾实现过 `core.sock` 常驻守护（socket + 线程池 + 单行协议，台架脚本覆盖「走 socket 与就地执行逐字节相同」，脚本已随回退删除）。真机实测**没有收益**：`status` 30–36ms（守护）vs 25–44ms（就地），六条命令序列 72–75ms vs 72–86ms——Android 上 fork+exec 只要几毫秒，开销在文件读取与 `selftest` 子进程，不在进程启动。为不为 0 收益增加一个 root 属主的 socket 与「升级后旧二进制继续服务」的风险，已整棵回退。若将来有真正的共享状态（缓存、事件推送）再做。

> **否决记录（2026-11-28，memfd 无落盘注入）**：原计划让 keystore2 自己 `memfd_create("keylens-lib")`
> 并把库写进匿名文件，再 `android_dlopen_ext(ANDROID_DLEXT_USE_LIBRARY_FD)`，这样磁盘上没有副本、
> `maps` 里只有 `/memfd:keylens-lib`。真机实测在 `ftruncate` 处失败，`__errno()` 读出 `EACCES`，
> `dmesg` 对应：
> `avc: denied { write } for comm="keystore2" name="memfd:keylens-lib" dev="tmpfs" ino=… scontext=u:r:keystore:s0 tcontext=u:object_r:tmpfs:s0 tclass=file permissive=0`。
> 也就是说 keystore 域对 tmpfs 文件没有 `write`（`execute` 同理），要放行就得给 keystore 开
> 「可写可执行任意 tmpfs 文件」，这等于把「keystore 域可持久化代码」这条边界拆掉，代价远大于收益。
> 因此保留「同步 `.kl-keylens.so` + 按路径注入」：文件在 `keystore_data_file` 标签、`keystore:keystore 0600`，
> 其他应用读不到，`maps` 里也不暴露模块目录。

## 7. TA 与拦截层（P0 修复点）

### 7.1 路由判定（重写）

现状：`IsTarget()` 只看 `AIBinder_getCallingUid()`，且 isolated `app∈[90000,99999]` 无条件放行（fail-open），
uid 0 / 2000 恒在名单，名单读失败静默降级为「更多应用被拦截」。

v5 判定顺序（`route.cpp`，纯函数，主机可单测）：

1. `blob` 自带 magic 且校验通过 → **归 TA**（检查 `owner_uid`：`caller==owner` 或 caller 为 keystore2 内部
   uid，否则拒绝并记审计）。
2. 方法属于「生成类」（generateKey/importKey）→ 解析 `caller_uid`：
   - app uid 命中名单 → TA；
   - isolated uid（`app∈[90000,99999]`）→ 读 `/proc/<pid>/cmdline` 得包名，**包名在名单**才 TA，否则
     拒绝（可配置 `allow_isolated=deny|by-package`，默认 `by-package`）；
   - uid 0 / 2000 默认**不**进名单，只有 `targets --include-root` 显式打开。
3. 其它方法 → 转发真 HAL，除非 `blob` 已判为 ours。
4. 名单文件读失败 → **fail-closed**（全部转发真 HAL），并在 `.kl-status` 写 `targets_error=…`。

名单本身分三层，顺序固定为 **排除 > 固定目标 > 自动同步**（`core/src/targets.rs` 的
`resolve_with` / `ensure_fixed_with` / `autosync`）：

- `home/targets`：要拦截的包名；`resolve_uids` 把它解析成 uid 快照写进 `.kl-target-uids`。
- `home/deny`：排除名单。命中即从 `targets` 里移除、固定目标不再补回、自动同步不再加入；
  全部排除时快照写成 `"0\n"`（只留 root），避免 hook 继续按旧名单拦截。`deny-apps` 命令与名单页
  的「排除」页签是它的入口（页签固定三档「第三方 / 系统 / 排除」，前两档里已选行排在最前、
  排除了的沉到最底），排除 GMS/Vending 会让三绿失效，界面上有提示。
- 固定目标（GMS、Vending、GSF、GMS supervision、DuckDetector）每轮 refresh 补回，除非在 `deny` 里。

### 7.2 生命周期与认证（P0）

- `deleteAllKeys`：先清软件侧的授权缓存（`chars_`），再转发真 HAL；`earlyBootEnded` 置
  `early_boot_ended_` 标志并转发，之后 `EARLY_BOOT_ONLY` 密钥的使用/创建一律回 `-73`；
  `deviceLocked` 只记一条「deprecated、Android 从不调用」的日志再转发（AIDL 取证见 HANDOFF §15）。
- `begin` 的 `authToken` 的 MAC 用 TEE 里的共享密钥签（`kmr-ta` 的 `check_auth_token` 只能校验
  同一个密钥），软件 TA 读不到那把密钥。因此有策略开关（`keylens-core auth-token mode=strict|relaxed`）：
  - **strict（默认）**：认证绑定密钥（`USER_SECURE_ID`/`USER_AUTH_TYPE`）的 `generateKey` /
    `importKey` 一律转发真 TEE（fail-closed）——宁可失去身份伪装，也不发出「带证词却不需要认证」的密钥。
  - **relaxed**：认证绑定密钥也交给软件 TA；TA 侧 `ta/src/auth_policy.rs` 让 `check_auth_token`
    跳过 MAC，其余检查（认证类型、user/authenticator id、时间窗、challenge）照旧。代价是
    拿到 keyblob 的人可以不用生物识别就用这把密钥。
  策略写在 `.kl-auth-mode`（`/data/misc/keystore/.kl-auth-mode`），进程启动时读一次，改完要重启
  keystore2 或重启手机（见 HANDOFF §16）。
- `updateAad` 已实现：`KlOperation::updateAad` 把 AAD 与令牌交给 `kl_km_update_aad` →
  `PerformOpReq::OperationUpdateAad`（TA 侧 `ta/src/lib.rs:977` 本来就有这条分支）。令牌与 AAD 的
  ABI 形状见下方 §7.4；`begin`/`update`/`finish` 的 `authToken`、`timeStampToken`、`confirmationToken`
  现在都原样进入 TA 的请求体（不再置空），TA 按 `keymint` 语义决定是否使用。
- `chars_` 从进程内存迁到 **keyblob 后缀**（chars 段），`getKeyCharacteristics` 直接读 blob，keystore2
  重启不再 `KEY_NOT_FOUND`。
- keyblob v2 头部：`magic(8) | ver(2) | flags(2) | owner_uid(4) | app_id(4) | alg(4) | …`
  （具体偏移见 `docs/v5/spec-native.md`；旧 v1 blob 仍可读，读到时原地升级）。

### 7.3 拦截层

- GOT 补丁从「只补 keystore2 主可执行文件」扩到**所有导入 `AIBinder_transact` 的模块**：注入时扫一遍，
  之后后台线程每 2 秒重扫（2 分钟后每 30 秒），把 lazily dlopen 的 AIDL 客户端也补上（`keymint-V5-ndk`、
  `compat-ndk`、`keystore2-V6-ndk`、`rkp-V3-ndk`、`sharedsecret-V1-ndk`、`secureclock-V1-ndk`、
  `confirmationui-V1-ndk`；2026-11-30 真机 keystore2 实测 8 个模块）。跳过自己的那份映射
  （按 `dladdr` 取的基址，注入后 .so 已 unlink、文件名不可靠），否则转发调用会被自己的槽再拦一次而递归。
- **版本门禁**：启动时解析 `/vendor/etc/vintf/manifest/*keymint*.xml` 的 `version`，只对已验证的
  KeyMint AIDL 版本（1/2/3/4/5）启用拦截；未知版本一律透传并在 `.kl-status` 写 `hal_unsupported=<ver>`，
  不再「静默失效」。
- **relay 现状（M0，2026-11-28）**：类型化 relay 不是待建项——`native/keymint_local.cpp:405` 的
  `KlDevice : BnKeyMintDevice` 与 `:337` 的 `KlOperation : BnKeyMintOperation` 已经在拦截路径上
  跑（真机探针：只有 `local keymint device created`，没有任何未命中）。今天唯一的脆弱点是
  `keymint_hook.cpp` 里那 17 行信封拷贝（`AIBinder_prepareTransaction` → 算 `hdr` →
  `AParcel_appendFrom`）。加固方式：`HookedTransact` 先备份入参，`Redirect` 非 `STATUS_OK` 时
  丢弃半成品 out parcel、用备份把请求重投原 binder 并打 `relay miss`，于是新 HAL 方法
  从「keystore2 报错」降级为「这个方法走真 TEE」。入口 A（`AServiceManager_getService` /
  `waitForService` 换对象，真机确认 keystore2 导入这两个符号）留到需要接管 RPC 或区分
  StrongBox 时再做，细节见 `docs/v5/RELAY-PLAN.md`。

### 7.4 旧链重签（2026-11-30 开工）

目标：换 keybox 后，让**已经存在的密钥**也拿到当前 keybox 的证书链，而不是只提醒「旧链」。

- 写回通道：keystore2 的官方 binder 接口
  `IKeystoreService.updateSubcomponent(key, publicCert?, certificateChain?)`——只替换证书链，
  不动密钥材料（AOSP 自带用例 `keystore2/tests/keystore2_client_update_subcomponent_tests.rs`）。
- 只读检查器（已完成）：`native/keys-tool.cpp` → `native/out/keylens-keys`。
  - `keylens-keys list <uid>`：`listEntriesBatched(Domain::APP, uid)`，逐个 `getKeyEntry`，打印
    `alias / cert=<n> / chain=<n>`。
  - `keylens-keys dump <uid> <alias>`：打印证书与链的 DER 头，用来确认 blob 形状。
  - 真机实测（GMS uid 10101）：`keys 2`、`kl_attest_probe cert=673 chain=2488`；
    `cert_hex` 以 `3082029d` 开头、`chain_hex` 以 `30820230` 开头 ⇒ **两个字段都是纯 DER**
    （`certificate` 是单张叶子，`certificateChain` 是多张 DER 连写，不是 CBOR）。
- 已完成（2026-11-30）：`keylens-core keys uid=<uid> [alias=<别名>] [dry_run=1]`
  一条命令跑完「读 → 签 → 写」：`bin/keylens-keys show` 拿到叶子证书与链，
  `bin/keylens-km-selftest mint <keybox> <leaf.der> <out.chain> <challenge>` 用当前 keybox
  给**同一把公钥**签一条新链（TA 侧 `KeyMintTa::mint_chain` 复用 `generate_cert`），
  最后 `bin/keylens-keys set` 调 `updateSubcomponent` 写回。真机实测：探针密钥
  `kl_attest_probe` 重签后 `cert_len` 673 → 547，签发者变成 keybox 叶子。
- 工具链（一次性）：`tools/fetch-aidl.sh` 取 build-tools r34 的 `aidl`（需 `LD_LIBRARY_PATH=<build-tools>/lib64`），
  `tools/aidl-gen.sh` 用 `--lang=ndk --structured --stability=vintf` 把 `native/third_party/interfaces/security/{keymint,keystore2,secureclock,sharedsecret}/aidl`
  生成为 `build/aidl-ks2-ndk/`；`native/build-keys.sh` 对着设备 `libbinder_ndk.so` 链接。

**必须是「以应用身份」调用（2026-11-30 修正）**：keystore2 用调用者的 uid 定位 namespace，root
只会看到自己的 nspace 0（`kl_attest_probe`）。`keylens-keys` 因此有 `--as`：进程先 `setgid`/`setuid`
到目标 uid 再调 binder，`core/src/keys.rs` 的 `list`/`show`/`set` 全部带 `--as`。真机实测
`keys uid=10099`：Vending 的 4 把密钥里 3 把是对称密钥（`cert=0`，没有链可重签，计入
`skipped_no_cert`），只有 `integrity.api.key.alias` 有链；重签后 `cert 739→546`、`chain 2496→3042`，
旧叶子留在 `home/keys-backup/<uid>/<alias>/`，`keys uid=<uid> restore=1` 回滚。
校验用 `tools/chain-inspect.py`（拆 DER 链、打印 subject/issuer）与 `tools/cmp-spki.sh`
（新旧叶子 SPKI 必须一致——重签只换签发者、不动密钥）。

  CI 没有 aidl 与设备库，`tools/build-native.sh --only keys` 与 `tools/build.sh` 会打印跳过原因。
- 注意：写回是对**真实密钥**的证书链替换，只换链不换私钥；出错时可用备份的
  `leaf.der`/`chain.der` 原样写回（`keylens-keys set <uid> <alias> <旧 chain>`）。
- 还缺（下一步）：TA 侧「用 keybox 叶私钥给外部公钥签一条新链」的 C ABI
  （现 ABI 只有 generate/import/begin/update/finish/getKeyCharacteristics/upgradeKey，没有 mint），
  拿到后 `keylens-keys resign <uid> <alias> [--dry-run]` 调 `updateSubcomponent` 写回，
  再由 core 的 `keys` 命令与 WebUI 串起来。

## 8. 证词保真

- `verified boot key/hash`、`deviceLocked`、osVersion、patchLevel 来源优先级：
  ① 显式配置（`boot.cache`）；② **从 keybox 叶证书的 attestation 扩展解析**（`1.3.6.1.4.1.11129.2.1.17`，
  取 `verifiedBootKey/verifiedBootHash/deviceLocked/osVersion/patchLevel`）；③ seed 派生（兜底，体检标 `rot=seed` 警告）。
  实现：`core/src/x509.rs` 解析 DER（`keybox_rot`），`core/src/rot.rs` 落 `.kl-rot`（k=v，keystore 属主 0600），
  开机的 `boot late` 与每次 `keybox-use` 都重算一次；证词侧 `native/keylens-km/src/lib.rs` 的 `load_rot()` 读它，
  缺失才回落 seed。换到没有扩展的 keybox 时旧文件会被删掉，避免 A 箱的 ROT 挂到 B 箱上。
  真机那份 5841B 的 Google 根 keybox 恰好不带该扩展（`keybox-verify` 的 `rot_present=false`），
  所以当前仍走显式配置/seed；有扩展的 keybox 会在 `boot-hash` 里显示 `source=keybox`。
- 身份（brand/device/product/manufacturer/model/serial/imei）仍来自 `.kl-attest-ids`；序列号只对
  带 `serial` 的 keybox 生效。
- 已知不做（写进 README 边界）：旧链自动重签、patch 模式、per-app profile、多用户、x86_64、
  Android 10/11。

## 9. WebUI

- 传输不变（KSU `exec` 桥 → `webui.sh` → core）。理由：WebView 里开本地 HTTP 服务需要额外鉴权与
  CORS，收益不抵风险；真正的问题是**命令层把渲染形状写进了输出**，v5 用 JSON + contract 解决。
- 结构：`webui/src/{app,api,ui,theme,demo,style.css}` + `webui/src/pages/{home,targets,identity,evidence,more}.js`；
  渲染只读 `data` 字段，MD3 设计令牌集中在 `style.css`（`--md-sys-color-*` / shape / elevation / typescale）。
- 外观：MD3 Expressive 风格（参考 `D:\Github Repositories\Opticon`）——樱粉 + 墨色板、28dp 圆角卡片
  配 1dp `outlineVariant` 描边、悬浮药丸导航（滚动收起）、粘性大标题（滚动压缩）、分组行
  （`kl-entries`，首行上圆角 / 末行下圆角）。组件全部是**手写 DOM**（`ui.js` 的
  `hero/tile/menuRow/groupRows` 等），不引自定义元素：`ui-render` 跑在假 DOM 上，自定义元素
  不会 upgrade、shadow root 里的文字读不到，断言会集体失效（见 HANDOFF §25.1）。
- 契约：`api.js` 启动时 `contract` → 校验 `api==5` → 页面按命令表渲染；写命令统一二次确认 + 刷新。
- 构建：`node tools/webui-build.mjs`（esbuild iife + CSS/图标内联）→ `module/webroot/index.html` 与
  `build/webroot/index.html`；`--check` 供 CI 与 `tools/build.sh` 断言产物不过期。
- 闸门：`cargo test` 的 `ui_calls_are_declared` / `ui_expects_current_api` 核对「界面 `load()`/`write()`
  用到的命令都在注册表、`API_EXPECTED == API`」；`node tools/ui-render.mjs` 在假 DOM 里渲染 73 项断言；
  `node tools/ui-style-check.mjs` 断言 JS 里出现的每个 `kl-*` 类在 `style.css` 里都有规则（挂在
  `tools/build.sh` 上）；`node tools/ui-layout-check.mjs` 用无头浏览器 + CDP 真排版一遍，量横向溢出、
  导航位置、点击目标尺寸、最小字号与对比度，`--shot/--dark/--width` 可出截图与深色/窄屏（不进构建，
  因为要本机有 Chrome 系浏览器）。

## 10. 构建与发布

- 唯一入口：`sh tools/build.sh`（Windows 上自动进 WSL：`wsl -d Debian --cd <repo> -- sh tools/build.sh`）。
  步骤：`tools/gen.mjs --check`（schema 自检）→ Rust core（`aarch64-unknown-linux-musl` 静态，`rust-lld` 自链接）
  → core 单测（含界面契约对拍、`check-robust.sh`）→ WebUI（`tools/webui-build.mjs`）→ native 层
  （`tools/build-native.sh`；`KL_SKIP_NATIVE=1` 沿用旧产物）→ 组装 `dist/module/` → 结构校验 +
  AArch64 ELF 断言 + CRLF 守卫 + ZIP 权限回读 → `dist/KeyLens-vX.zip` → `sha256sum.txt` +
  `dist/update.candidate.json`。同一提交两次构建的 ZIP sha256 相同。
- native 交叉编译在 WSL 里跑（Windows 无链接器）：`NDK_HOME`/`ANDROID_NDK_HOME`/`ANDROID_NDK_ROOT`
  三选一（默认 `/opt/android-ndk/android-ndk-r27d`）；`keylens-watch` 需要真机 `libbinder_ndk.so`、
  `keylens-km-selftest` 需要 aarch64 `libcrypto.so`，用 `sh tools/pull-device-libs.sh` 拉到
  `native/out/device-libs/` 后自动使用，缺哪个就明确跳过哪个。
- 发布：`tools/release.ps1` 默认**只构建**；`-Install` 才热装（不再默认重启设备），
  `-ThreeGreen` 需要 `-Install` 且不跳验收。`module/module.prop` 是版本单源；
  公开更新链（根 `update.json`）目前固定指 v3.0.7，v5 只产 `dist/update.candidate.json`，
  由维护者决定何时切换。
- CI：`.github/workflows/build_ci.yml` 两条 job——`v5 checks`（gen --check、`cargo test`、
  脚本语法、WebUI 构建与 `--check`、`ui-render`）与 `native`（NDK r27 + `cargo-ndk`，编 km/hook/inject/identity）。

## 11. 测试

| 层 | 位置 | 内容 | 门槛 |
| --- | --- | --- | --- |
| 单元 | `core/src/**` 的 `#[cfg(test)]` | 命令 schema、paths、JSON、X.509/ROT、keybox 池、update 渠道、`packages.list`/`getprop` 解析、界面契约对拍 | `cargo test` 60 项全绿 |
| 界面 | `tools/ui-render.mjs` | 最小 DOM 影子 + 真机夹具渲染每个页面并断言关键文字 | 73 项全过 |
| 健壮性 | `tools/check-robust.sh` | 坏 targets/identity/keybox/manifest/日志、只读 HOME 下 19 条命令不许 panic | 全部 rc 0..3 + 单行 JSON |
| 吊销 | `tools/check-revoke.sh` | 自签 keybox 池 + 假吊销名单，命中即隔离、缓存新鲜不联网、生效项只标不挪 | 全绿 |
| TA | `tools/check-km-tests.sh` | `native/keylens-km` 交叉编译单测（需 aarch64 libcrypto，缺则跳过） | 全绿 |
| 真机 | `tools/verify-device.ps1` | 26 项：权限、契约、注入、库、体检、keybox 链、hook 门禁、pi、shim、退出码、健壮性、keybox 导入 | `fail=0` |
| 三绿 | `node tools/pi-play.mjs` | Play 商店 → 头像 → 设置 → 常规 → 开发者选项 → 检查完整性，读 `Labels:` | 三项全亮 |
| 文档 | `tools/doc-check.mjs` | README 与 `docs/v5` 现状文档里反引号引用的工作区路径都必须存在 | 全绿 |

## 12. 回滚

- 代码：v5 的每个阶段都是独立提交，`git revert`/`git checkout` 到任一提交即可；
  v4 工作树快照在 `e3cb215`，v3 发布树在 `ad7ee62`（`module/` 即当时那棵）。
- 公开更新链：根 `update.json` 固定指 v3.0.7，所以即使 v5 出问题，存量用户也不会被推上来；
  需要回退时把该文件指回目标 release 即可。
- 设备侧：`tools/install-device.ps1` 是热更新（只重启 keystore2，不整机重启）；
  真要整机重启用 `-Reboot`（改 `post-fs-data.sh`/`sepolicy.rule` 时才需要）。
- 数据：`module/uninstall.sh` 删 `.kl-*`、日志与缓存，保留 `/data/adb/keylens/`（身份、keybox 池、备份、名单），
  所以卸载重装不会丢用户配置。
- **P2 原生**：路由/生命周期/chars/版本门禁；真机装一次，跑体检 + 三绿。
- **P3 前端**：按页重写，contract 驱动。
- **P4 收口**：文档、CHANGELOG、发布、边界说明；全量真机验收。

回滚点：每个阶段一个 commit；设备侧 `adb shell` 保留旧 ZIP（`/data/adb/keylens-backup/`），
`uninstall.sh` 删除所有 `.kl-*` 与 `/data/adb/keylens`。

## 13. 与 v4 的差异一览（复盘用）

| 维度 | v4 现状 | v5 |
| --- | --- | --- |
| 命令层 | shell 861 行 + Rust 11 条，17/34 双实现，api 三处不一致 | Rust 单实现，contract 生成，api=5 |
| 常量 | 路径 4 份、派生 4 份 | `schema/paths.json` 生成 |
| 目标判定 | isolated fail-open、uid 0/2000 恒真、读失败降级 | 显式 deny、按包名、fail-closed |
| 认证 | token 丢弃、deleteAllKeys 分裂 | 策略化 + TA 状态同步 |
| chars | 进程内存，重启丢 | blob 持久化 |
| 拦截 | 单 GOT 槽、无版本门禁 | 多模块 + 版本门禁 + relay 路线 |
| ROT | seed 派生 | keybox 解析优先 |
| 构建 | 5 个手跑脚本 + 真机拉 so | 一条命令，CI 出包 |
| 测试 | 45 套锁 v3、10 套永久 skip | 分层，v3 残留清零 |
| WebUI | 形状写进命令层 | JSON + contract 驱动 |

## 14. 实施状态（2026-11-28）

| 项 | 状态 | 备注 |
| --- | --- | --- |
| P0 单树 + schema + 构建 | 完成 | `module/` 单树、`tools/build.sh` 一条命令出包、ZIP/ELF 校验 |
| 遗留树收口 | 完成 | `rust/`、`webui/`、`native/automation/`、61 套 v3 套件、两条 v3 workflow 已删除；单树只剩 `module/ core/ native/ native/webui/ schema/ tools/ tests/fixtures/` |
| P1 42 条命令 Rust 化 | 完成 | `cargo test` 60 项（含界面契约对拍、update 渠道解析、`packages.list`/`getprop` 解析）；新界面直接吃 JSON 契约；真机 22 项体检 bad=0 |
| 命令延迟 | 完成 | `doctor` 137→55ms（属性缓存 + 进程内 getprop + 分区 build.prop）、`targets` 82→19ms（改读 `packages.list`）、`selftest` 结果缓存（inode/ctime 戳）、EPIPE 安静退出 |
| 运行时接线 | 完成 | `boot early/late`、lib 同步、注入、watch 守护、固定目标自愈 |
| 构建 / 发布链 | 完成 | `tools/build.sh` 单入口（含原生层，可复现：两次构建 ZIP sha256 相同）；`tools/release.ps1` 默认仅打包，`-Install` 启用热更新与验收；CI 两条 job（core+界面、native） |
| 证词 ROT | 完成 | 优先 keybox 叶证书的 attestation 扩展（`.kl-rot`），缺失回落 seed；真机那份 keybox 无扩展，`rot_present=false` |
| 界面过渡 | 完成（11-28 替换） | 旧的 `native/webui/` 与 `compat.js` 已删除；新界面 `webui/src/**` 直接吃 JSON 契约，`tools/webui-build.mjs` 出单文件产物，`ui-render` 73 项渲染断言 + 两条跨层单测 |
| 真机三绿 | 完成 | 2026-11-28 实测 Play 商店「检查完整性」返回 `MEETS_BASIC_INTEGRITY, MEETS_DEVICE_INTEGRITY, MEETS_STRONG_INTEGRITY`。根因是 TA 拒绝 ID 证词（`CANNOT_ATTEST_IDS`：GMS 按真实机型请求、模块预置伪装身份），改成回显调用方请求后通过；验收 `node tools/pi-play.mjs`，细节见 `docs/v5/PI-DEBUG.md` |
| 三绿就绪自检 | 完成 | `keylens-core pi` 把「链到 Google 根 / 叶证书剩几天 / 是否命中吊销 / TA 是否接管 / 名单有没有 GMS·Vending / 池里有没有更晚的 Google 根」汇成一行 JSON；`verify-device.ps1` 第 26 项硬断言，WebUI 首页「三绿就绪」卡片带一键复检 |
| P2 原生深水区 | 进行中 | 已完成：认证绑定密钥 fail-closed、keybox 池去重/过期锁/摘要修错、看门狗自愈与 keystore2 重启重注入实测、证词 ROT 跟 keybox 走、多模块 GOT（2026-11-30）。「注入提前到 keystore2 启动前」按 RELAY-PLAN M0 结论不做（入口 B 已覆盖全部调用、零 miss）。待做：真机 UI 手点。`chars_` 只是进程内缓存，未命中会从 TA 重算，**不算缺口** |
| P3 前端重写 | 完成 | MD3 五主页面 + 六二级页；`webui-build --check` 进 CI 与 `build.sh` |
| 自动维护 | 完成 | 管家每 6 小时 `keybox-fetch`（按 `keybox.sources` 拉候选）+ `keybox-revoke-check` + `boot late`（里面做清过期与 `proactive_rotate` 选箱）+ `keys all=1`；来源清单用 `keybox-sources` 读写，WebUI 有编辑器；换箱后重启 GMS/Vending；过期满箱归档到 `keyboxes/expired/`（0700）、吊销命中归档到 `keyboxes/revoked/`（0700）。只要池里有一份长期有效的 Google 根 keybox，三绿到期自动接上 |
| 环境隐藏 | 完成 | 磁盘/属性痕迹自查并入 `verify-device.ps1`（26 项含该断言），零问题。真机上抓出并修掉 `expired/` 0777、`.lock` 0666 |

真机实测（2026-11-28，XQ-DQ72 / Android 17）：

* 命令延迟（设备内 `date +%s%N` 计时）：`status` 63ms、`targets` 71ms、`keybox-pool` 24ms、
  `attest-log` 22ms、`doctor` 186ms（含 selftest 子进程）。
* 看门狗：`kill -9 keylens-watch` 后 6 秒内重启，并补跑一次 `boot late`（日志
  `already injected pid=…`，说明重注入幂等）。
* keystore2 重启：`kill -9 keystore2` 后新进程被自动重新注入（`inject: ok`），`status.injected=true`。
* keybox：同内容重复 `keybox-save` 复用了池里的旧条目（不再产生删不掉的重复项），
  池 3 份、选中/生效一致、`keybox_hash` 与 `sha256sum` 一致。

验证命令：

```sh
wsl -d Debian --cd '<repo>' -- sh tools/dev-core.sh test      # 单元 + 契约对拍
wsl -d Debian --cd '<repo>' -- sh tools/build.sh              # 构建 + 兼容层/界面链路自检
powershell -File tools/release.ps1 -Install                    # 构建 + 热更新 + 验收
powershell -File tools/verify-device.ps1                       # 只跑真机验收（26 项，含 pi/hook/健壮性/keybox 导入）
node tools/pi-play.mjs                                         # 三绿验收（Play 商店「检查完整性」）
adb shell /data/adb/modules/keylens/bin/keylens-core pi        # 三绿就绪自检（不打开 Play）
adb shell /data/adb/modules/keylens/bin/keylens-core doctor    # 体检（含痕迹/权限类检查）
adb shell /data/adb/modules/keylens/bin/keylens-core doctor    # 体检
```
