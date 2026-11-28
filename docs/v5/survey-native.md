# 原生层现状地图（注入 + KeyMint TA 接入）

盘点时间 2026-11-28，只读快照。范围 `native/`（含 `native/automation/`、`native/keylens-km/`）。
一句话结论：链路是「shell 守护 → ptrace 注入 → 单个 GOT 槽改写 → AIDL 层手工剥包 → Rust 假 TA」，
每层都用**文件系统上的绝对路径**当接口，没有内存内契约、没有版本号、没有鉴权。

## 0. 三处事实校正（相对任务描述）

| 描述 | 实际 |
| --- | --- |
| `native/build-module.sh` | **不存在**；实际在 `native/automation/build-module.sh`（76 行） |
| `module/service.sh` 是运行时入口 | **不是**。`module/` 是已发版 v3 目录树；v4 运行时脚本全在 `native/automation/`（`?? native/` 尚未入库） |
| 注入方式「ptrace？」 | 是 ptrace（aarch64，远程 `android_dlopen_ext` 加载 .so 再调 `entry`）；GOT 补丁是**注入完成之后**由 `entry` 自己做的一步，且只补 keystore2 主可执行文件的 `AIBinder_transact` 槽（不补 libbinder_ndk.so） |

## 1. 文件清单

### 1.1 C/C++（`native/`）

| 文件 | 行 | 职责 | 关键入口 |
| --- | --- | --- | --- |
| `native/inject.cpp` | 557 | aarch64 ptrace 注入器，远程 dlopen + 调 `entry` | `int main(int, char**)`(407)、`attach`(345)、`remote_call`(234)、`find_return_page`(151) |
| `native/keymint_hook.cpp` | 444 | 注入体：补 `AIBinder_transact` GOT、目标名单、keybox 热重载、状态写盘 | `entry(void*)`(408)、`HookedTransact`(138)、`Redirect`(120)、`HookCallback`(244)、`keylens_is_target`(299)、`WatchKeystoreFiles`(348) |
| `native/keymint_local.cpp` | 694 | AIDL↔C ABI 适配 + **所有分流决策** | `KlDevice::IsTarget()`(662)、`generateKey`(427)、`begin`(555)、`NewLocalDevice`(687) |
| `native/keymint_local.h` | 14 | 唯一跨编译单元头：`NewLocalDevice` + 两个 `extern "C"` 钩子 | — |
| `native/keymint_crypto_stub.c` | 4 | 造 SONAME 为 `libcrypto.so` 的空 `.so`，借 keystore2 的 libcrypto 解析符号 | — |
| `native/keylens-watch.cpp` | 184 | servicemanager 事件驱动的注入触发器 + 常驻 | `int main()`(154)、`inject_once`(62)、`WatchPackages`(108)、`RefreshTargets`(90) |
| `native/probe.cpp` | 249 | 历史只读探测器（拦 libbinder `ioctl`，只记录不应答） | `entry`、`ioctl_hook`、`hook_module_cb` |

构建脚本：`build-inject.sh`(13)、`build-keymint-hook.sh`(66)、`build-watch.sh`(16)、`build-identity.sh`(15)、`build-software-km.sh`(32)。

### 1.2 Rust TA crate（`native/keylens-km/`）

| 文件 | 行 | 职责 |
| --- | --- | --- |
| `Cargo.toml` | 32 | staticlib+rlib；依赖 `kmr-ta/common/wire/crypto-boring`（path → `third_party/keymint`）、openssl、roxmltree；`[patch.crates-io]` 全指向本地 |
| `include/keylens_km.h` | 58 | **唯一跨语言 ABI**：`KlParam{tag,kind,ival,bytes,len}` + 20 个 `kl_km_*` + 3 个回调 |
| `src/lib.rs` | 452 | TA 组装：解析 keybox XML、从 `.kl-seed` 派生 kek/kak/bootkey/boothash/magic、伪造 boot/HAL/RPC 信息、selftest |
| `src/capi.rs` | 679 | C ABI 实现：CBOR 请求/响应、keyblob 加 magic 前缀、证书期裁剪、全局 `TA_LOCK` |
| `src/bin/selftest.rs` | 95 | 主机侧验证：逐张验签、根 CN、`leaf_days`、attest-ids 正反例 |

### 1.3 部署/守护（`native/automation/`）

| 文件 | 行 | 职责 |
| --- | --- | --- |
| `common.sh` | 526 | **契约中心**：全部路径常量、seed 派生、keybox 池选择、目标名单三级同步、属性表、HAL 信息生成 |
| `service.sh` | 197 | late_start：写 HAL/IDS/keybox/targets → 同步 lib → 注入 → 起 watcher → 等 boot_completed 再刷一次 |
| `post-fs-data.sh` | 14 | 早期：`ensure_seed` + 属性伪装 |
| `keylens-identity/identity.cpp` | 695 | Zygisk 身份伪装（packages.list 守卫），与注入链只在文件层面耦合 |
| `build-module.sh` | 76 | 从 `native/out` 与 `rust/target/.../keylens` 拼模块 zip |
| `customize.sh`/`uninstall.sh` | 60/46 | 安装/卸载：清旧模块、种 identity、删 `.kl-*` |

## 2. 运行时数据流（逐跳）

1. **post-fs-data**：`native/automation/post-fs-data.sh:12` → `ensure_seed`（`common.sh:110`）`dd if=/dev/urandom bs=32` → `/data/misc/keystore/.kl-seed`（`keystore:keystore 0600`）。
2. **service 启动**：`service.sh:34` `ensure_seed`、`:35` `kl_boot_cache_write`（`boot.cache` 缓存 boothash/bootkey）。
3. **生成 TA 配置**：`service.sh:172` `kl_write_hal_info`（`common.sh:409`）→ `.kl-hal-info` + `.kl-attest-ids`；`:175` `apply_keybox_selection`（`common.sh:207`）→ `.kl-keybox.xml`。
4. **目标名单**：`:180`/`:192` `refresh_targets` → `kl_refresh_targets`（`common.sh:349`）= seed 名单 → ever → autosync → `kl_resolve_target_uids`（`common.sh:255`）→ `.kl-target-uids`。
5. **同步并注入**：`service.sh:95` `try_inject` → `ensure_lib`（`:80`）把 `lib/libkeylens.so` 以 tmp+rename 同步到 `.kl-keylens.so` → `:113` `"$INJECTOR" "$p" "$LIB" entry`。
6. **注入器**：`inject.cpp:407` → `attach`(345) 挑栈余量 ≥0x800 的线程 → 目标栈上远程 `mmap` scratch → 远程 `open` → `android_dlopen_ext("libkl_probe.so", RTLD_NOW, &info)` → `dlsym("entry")` → `entry(handle)`。
7. **hook 装配**：`keymint_hook.cpp:408` 读 `.kl-keybox.xml` → `kl_km_new`（capi.rs:261）→ `WriteStatus`（`:321`）→ `LoadTargets`（`:258`）→ `dl_iterate_phdr(HookCallback)`(244) 只对 basename==`keystore2` 改 `AIBinder_transact` GOT 槽 → 起 `WatchKeystoreFiles` 线程。
8. **拦截**：keystore2 每次跨进程调用 → `HookedTransact`(138) → `IsKeyMintProxy`（descriptor 全等 + 非自建 binder）→ `LocalFor` 懒建 `KlDevice` → `Redirect`(120)：新 parcel headers + `AParcel_appendFrom` 重放 body。
9. **分流**：`KlDevice` 按 `IsTarget()` / `kl_km_is_ours(keyBlob)` 二选一：`ForwardingGuard`（RAII 置 `g_forwarding`）+ `real_->X()`，或 `kl_km_*`（`TA_LOCK` 串行）。
10. **持续触发**：`keylens-watch.cpp:168` `AServiceManager_registerForServiceNotifications("android.system.keystore2.IKeystoreService/default", onRegister)` → worker → `inject_once`(62)；`:108` 另监听 `/data/system/packages.list` → `RefreshTargets`(90)。

## 3. 跨层契约

### 3.1 `/data/misc/keystore/`（`keystore:keystore 0600`，label `keystore_data_file`）

| 路径 | 生产者 | 消费者 | 格式 |
| --- | --- | --- | --- |
| `.kl-keylens.so` | `service.sh:84` | `inject.cpp` | ELF 副本，tmp+rename 原子替换 |
| `.kl-seed` | `common.sh:110` | `lib.rs:load_seed` | 32 字节二进制，只取前 32 |
| `.kl-keybox.xml` | `apply_keybox_selection` | `keymint_hook.cpp:330` | keybox XML（`<Key algorithm="ecdsa">`/`<PrivateKey>`/`<CertificateChain>`） |
| `.kl-hal-info` | `common.sh:421` | `lib.rs:load_hal_info` | `os_version=170000`\n`os_patch=`\n`vendor_patch=`\n`boot_patch=`\n`attest_version=200` |
| `.kl-attest-ids` | `common.sh:489` | `lib.rs:load_attest_ids` | `brand=/device=/product=/manufacturer=/model=/serial=/imei=/imei2=/meid=`（空值不写） |
| `.kl-target-uids` | `common.sh:255` | `keymint_hook.cpp:258` | 每行一个十进制 uid，**首行恒为 `0`** |
| `.kl-status` | `keymint_hook.cpp:321` | `rust/src/v4.rs:136` | `not_after=<i64 ms>`\n`attest_version=<i32>`\n`attest_ids=<i32>`\n`pid=<pid>` |
| `.kl-attest.log` | `keymint_local.cpp` `AuditAttest` | 人工 | TSV：`ts \t uid \t pid \t kind \t certs \t keyblob_bytes`，>256 KiB 轮转 `.1` |
| `.kl-probe.log` | `probe.cpp` | 无 | 历史遗留，`inject.cpp` 仍会 `unlink` |

### 3.2 `/data/adb/keylens/`（root 0700）与其余契约

- 用户态状态：`identity.prop`、`keybox.xml`、`targets`（包名真源）、`ever`、`installed-last`、`autosync_off`、`props_off`、`keyboxes/{manifest.tsv,selected,*.xml}`、`backups/`、`keylens.log`、`env.cache`、`boot.cache`（`boothash=`/`bootkey=`/`seedbytes=`）、`watchdog.pid`。
- 命令行：`keylens-inject <pid> <lib.so> [entry=entry]`；`keylens-watch` 无参；`keylens-km-selftest <keybox.xml>`。
- 环境变量（仅构建期）：`NDK_HOME`、`CARGO_TARGET_DIR`、`DEVICE_LIB`、`LIBCLANG_PATH`、`OPENSSL_NO_VENDOR`、`AARCH64_LINUX_ANDROID_OPENSSL_*`。**运行期无环境变量**。
- 无 socket / 无 FIFO / 无 binder service 注册：唯一通道是 `inotify`（`/data/misc/keystore` 的 `IN_CLOSE_WRITE|IN_MOVED_TO`、`/data/system` 的 `packages.list`）。
- 派生契约：`kek/kak/bootkey/boothash/magic = sha256(seed || label)`。**四处独立实现**：`common.sh:123`（sha256sum）、`capi.rs`（openssl）、`rust/src/v4.rs:93`（手写 SHA-256）、`lib.rs:derive`。
- C ABI：`KlParam.kind` 0=flag/1=int/2=long|date/3=bytes；错误码 `KL_OK=0`、`NOT_OURS=1`、`PARAM=2`、`TA=3`、`CBOR=4`、`INTERNAL=5`。

## 4. 目标判定现状与缺陷

`KlDevice::IsTarget()`（`keymint_local.cpp:662`）顺序：`keylens_is_target(uid)` → `app=uid%100000` 在 20000–29999 时查 `uid-10000`、30000–39999 时查 `uid-20000` → 最后 `return app>=90000 && app<=99999;`。

| # | 缺陷 | 后果 |
| --- | --- | --- |
| 1 | 90000–99999 段 `fail-open` 恒为真（源码注释自认「宿主 uid 无算术逆映射」） | 任何 isolated 进程都拿到软件链，`default-deny` 不可能实现 |
| 2 | `common.sh:270` `{ echo 0; cat }` 与 hook 的 fallback `{0,2000}` | root / shell / 2000 永远走软件 TA；名单读失败时**静默降级为「更多应用被拦截」** |
| 3 | 只按调用 uid 判断，不看 keyblob 归属 / appId / challenge | 同一 app 内「生成本地 key」与「使用真 TEE key」两种语义并存，framework 无从区分 |
| 4 | 名单为 UID 快照，无 generation/hash/校验和 | 多用户、应用更新换 uid 后需全量重写；`chown` 只发 `IN_ATTRIB` 不被监听（`common.sh:272-276` 记录了 2026-11-17 三红事故） |
| 5 | `chars_`（`:681`）以完整 keyblob 为键、进程内、无上限、无持久化 | keystore2 重启即丢，`getKeyCharacteristics` 回落转发真 HAL → 报 `KEY_NOT_FOUND` |

## 5. 认证与生命周期缺口

| 项 | 现状 | 位置 |
| --- | --- | --- |
| `authToken` / `timeStampToken` / `confirmationToken` | AIDL 收到了，C ABI 里全部置 `None` 丢弃 | `capi.rs` `kl_km_begin/update/finish` |
| `updateAad` | 恒返回 `UNKNOWN_ERROR` | `keymint_local.cpp:341` |
| `deviceLocked` / `earlyBootEnded` | 无条件转发真 HAL，TA 侧不感知 | `:577`、`:586` |
| `deleteAllKeys` | 无条件转发真 HAL；`FileAttestIds::destroy_all` 空实现 | `:543`、`lib.rs` |
| `importWrappedKey` / `destroyAttestationIds` / `getRootOfTrust*` / `setAdditionalAttestationInfo` | 全部无条件转发，TA 无对应实现 | `:496-658` |
| `generateKey` 回退真 TEE 条件 | `!IsTarget() \|\| (user_auth && !attesting)`，即「要用户认证但没给 challenge」必落真 TEE | `:443` |
| keybox 过期 | 解析时把 `not_after` 伪造成 `now+1h`，状态文件里仍写真实值 | `lib.rs:parse_keybox` |
| `.kl-seed` 丢失 | `ensure_seed` 会重建 → `magic` 变 → 全部旧 keyblob `is_ours=false` → **静默落回真 TEE，密钥「消失」** | `common.sh:110` + `capi.rs:334` |
| 会话 | 无 op 句柄上限、无超时、无 `abort` 兜底扫描；`TA_LOCK` 全局串行 | `capi.rs:TA_LOCK` |

## 6. 与 Android 版本/架构的耦合

| 耦合点 | 现状 |
| --- | --- |
| 架构 | 全链路 arm64 only（`aarch64-linux-android31-clang++`、`cargo ndk -t arm64-v8a`、`zygisk/arm64-v8a.so`） |
| NDK API level | 不一致：hook 用 **31**、watcher 用 **34**、cargo ndk `--platform **29**` |
| AIDL 版本 | 依赖 `out/aidl-gen`（由 `third_party/interfaces` 生成，仓库内**为空目录**）；按 v1 编译，注释称需 API 31 才有 `fromBinder` 的 local-binder fallback |
| KeyMint HAL 版本 | `attest_version` 由 `/vendor/etc/vintf/manifest/*keymint*.xml` 解析，`1..5 → ×100`，缺省 200；TA 侧强校验 `100..=500 && %100==0` |
| PCC / SDK sandbox | 代码里写死 `20000–29999`、`30000–39999`（注释标 Android 17） |
| 系统版本假设 | `.kl-hal-info` 缺省 `os_version=170000`、`202611`（Android 17 / 2026-11） |
| 身份来源 | `identity.prop` 固定写死 Pixel 10 Pro / `CANARY/ZP11.261016.008` |

## 7. 脆弱点与技术债

| 类别 | 具体 |
| --- | --- |
| 重复代码 | 手写 ELF 解析 + GOT 改写两份：`probe.cpp` 与 `keymint_hook.cpp:167-257`（逻辑几乎一致，仅目标符号不同） |
| 重复常量 | `/data/misc/keystore/.kl-*` 在 C++(`keymint_hook.cpp`)、Rust TA(`lib.rs`)、Rust core(`v4.rs`)、shell(`common.sh`) **各写一遍**，共 4 份 |
| 硬编码 | `/data/adb/modules/keylens`（`keylens-watch.cpp:SelfDir` 默认值）、`/home/Can/target/keylens-km-repo`（`build-keymint-hook.sh:13`、`build-software-km.sh`）、so 名 `libkl_probe.so`、`/opt/android-ndk/r27d` |
| 错误处理 | `kl_km_new` 失败返回 `null` 且**吞掉错误信息**（`capi.rs:271`）；`inject.cpp` 全面 fail-open 且「干净返回」靠故意 SIGSEGV 判定；`WriteStatus` 不检查写失败 |
| 并发 | `TA_LOCK` 单锁串行全部 TA 调用；`g_targets` 用 mutex + 两个 atomic 手写双检，事件与轮询两条路径正交性靠注释维持 |
| 可测试性 | `tests/keylens-native-identity.sh` 全是 `grep -F` 断言脚本文本（「build 里有这一行」），无编译单测、无 TA 级 mock；`native/keylens-km` 只有主机侧 selftest 二进制 |
| 可观测性 | 4 种日志格式并存（`probe` 的 `txn uid=…`、`attest.log` TSV、`service.sh` 自由文本、logcat `LOGE/LOGI`）；无统一 trace id |
| 构建 | `out/aidl-gen` 未入库且无生成脚本；`-Wl,-z,undefs` 允许未定义符号，链接期不校验 ABI 完整性 |
| 文档 | `native/probe.cpp` 已无调用方但仍构建路径内；`module/` 与 `native/automation/` 两份 service.sh 语义完全不同 |

## 8. v5 建议（保留 / 重写）

**保留**：`inject.cpp` 的 ptrace 远程 dlopen（可用但需加重试与超时语义）；Rust TA（`keylens-km`）的 TA 组装与 selftest 思路；`common.sh` 的 keybox 池选择与原子发布（tmp+rename+chown 顺序是踩过坑换来的）。

**重写**：① 拦截层改为**按 binder 对象而非 GOT 槽**挂接，或至少把 `Redirect` 的 parcel 手工重组换成 AIDL 生成的 relay；② 用**单一 schema 文件**生成 4 套路径常量与 `KlParam` 映射，消灭跨语言重复；③ 把「目标判定 + 归属判定 + 会话状态」从 `KlDevice` 里抽出成独立可测模块（含 `chars_` 的持久化与 generation）。
