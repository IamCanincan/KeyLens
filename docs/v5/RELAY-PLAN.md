# RELAY-PLAN：把 parcel 级 GOT Hook 换成类型化 AIDL Relay

范围：`native/`（注入 + 本地设备）+ `native/keylens-km`（C ABI）+ `core`（诊断/开关）+ `tools`（验收）。
本文只做设计，不改源码。所有断言给出仓库内 `file:line`；凡涉及 AOSP keystore2 内部、仓库内没有源码的，单独标注"外部，待真机验证"。

## 0. 三条先行结论

1. **类型化运行库已经在仓库里了，而且已经在跑**：`native/keymint_local.cpp:405` 的 `class KlDevice : public BnKeyMintDevice` 就是本地 typed KeyMint 设备，`native/keymint_local.cpp:337` 的 `KlOperation : BnKeyMintOperation` 就是本地 typed operation。所以本方案不是"新写一个 relay"，而是**换接入点 + 补参数**。
2. 今天真正脆弱的是中间那 17 行手工 parcel 拼接：`native/keymint_hook.cpp:120-136`（`AIBinder_prepareTransaction` → 算 `hdr` → `AParcel_appendFrom`）。它把"同 descriptor 的整包"手工挪到另一个 binder 上，HAL 版本一变就硬失败（见 1.4 D4）。
3. 目标形态是**双入口、同一个对象**：入口 A（服务获取时把本地对象交给 keystore2，完全无 parcel 代码）是长期形态；入口 B（已建立的老连接，按 transaction code 走生成的 `onTransact`，零手工语义）是过渡与兜底。两者共用 `KlDevice`/`KlOperation`，所以可以按"只读 → 写 → operation"增量上线。

---

## 1. 现状

### 1.1 装配链路（谁在什么时候进来了）

| 阶段 | 位置 | 动作 |
|---|---|---|
| early | `module/post-fs-data.sh:6` → `core/src/boot.rs:37-59` | 建目录、写 32B seed（`core/src/boot.rs:100-111`）、置属性 |
| late_start | `module/service.sh:29-35` → `core/src/boot.rs:61-96` | `sync_lib`（`core/src/boot.rs:89`，实现 `:130-142`：tmp+rename 到 `.kl-keylens.so`）、`inject()`（`:144-169`） |
| ptrace | `native/inject.cpp:407`、`:486-507`、`:526-534` | `ptrace` 挂住一个线程 → 远程 `open` + `android_dlopen_ext` → `dlsym("entry")` → 调 `entry(handle)` |
| 装载 | `native/keymint_hook.cpp:408-444` | 无 keybox 直接放弃（`:412-415`）；`kl_km_new`（`:416`）；`dl_iterate_phdr` 装 hook（`:434`）；起 inotify 线程（`:442`） |
| 再注入 | `native/keylens-watch.cpp:62-88`、`:168` | 监听 `android.system.keystore2.IKeystoreService/default` 注册事件 → 重新注入 |

注：注入发生在 `sys.boot_completed` 之后（`module/service.sh:29-35`），即 keystore2 早已运行很久。这条时序决定了 §5-R1。

### 1.2 Hook 的精确位置

| 位置 | 代码 | 说明 |
|---|---|---|
| `native/keymint_hook.cpp:244-256` | `HookCallback` | `:249`：`strcmp(base,"keystore2") != 0` 直接返回——**只补 keystore2 主可执行文件** |
| `native/keymint_hook.cpp:251` | `"AIBinder_transact"` | 唯一被打的符号 |
| `native/keymint_hook.cpp:196-242` | `HookModule` | 手写 ELF：`DT_STRTAB/DT_SYMTAB/DT_JMPREL/DT_PLTRELSZ/DT_RELA/DT_RELASZ`，`:225` 做 vaddr→base |
| `native/keymint_hook.cpp:167-194` | `HookRelaRange` | 改 `.rela.plt/.rela.dyn` 槽；`:183` mprotect，`:188` clear_cache |
| `native/keymint_hook.cpp:138-145` | `HookedTransact` | 判定→`Redirect`；`thread_local g_forwarding`（`:63`）防重入 |
| `native/keymint_hook.cpp:120-136` | `Redirect` | `:123` `AIBinder_prepareTransaction`、`:126` `hdr=AParcel_getDataSize`、`:128` `AParcel_appendFrom(*in,my_in,hdr,total-hdr)`、`:132` 真 transact |
| `native/keymint_hook.cpp:88-94` | `IsKeyMintProxy` | **只看 descriptor**，不看 instance（StrongBox 同 descriptor） |
| `native/keymint_hook.cpp:96-118` | `LocalFor` | 每个 proxy 造一个 `KlDevice`，`:112` `AIBinder_incStrong`，缓存于 `:72` `g_locals` |
| `native/keymint_hook.cpp:258-289` | `LoadTargets` | 读 `.kl-target-uids`；读失败回退 `0`+`2000`（`:279-280`）|
| `native/keymint_hook.cpp:299-317` | `keylens_is_target` | 2s 缓存 + stat 兜底 |

### 1.3 目前"覆盖"的 transaction code

分发本身是生成代码（`native/aidl-gen/src/.../IKeyMintDevice.cpp:25-30`，`switch` 覆盖 18 个 `FIRST_CALL_TRANSACTION+n`），所以"进入 KlDevice"是全覆盖的；真正的分流在 `KlDevice` 每个方法里：

| code | 方法 | 今天的行为 | 位置 |
|---|---|---|---|
| 0 | getHardwareInfo | 恒转发 | `keymint_local.cpp:410-414` |
| 1 | addRngEntropy | uid∈targets → 软件 | `:416-425` |
| 2 | generateKey | 软件，除非非目标或含 `USER_SECURE_ID`/`USER_AUTH_TYPE` | `:427-464`，判据 `:442-447` |
| 3 | importKey | 同上 | `:466-502`，判据 `:477-481` |
| 4 | importWrappedKey | 恒转发 | `:504-514` |
| 5 | upgradeKey | `kl_km_is_ours(blob)` → 软件 | `:516-536` |
| 6 | deleteKey | 同上 | `:538-547` |
| 7 | deleteAllKeys | 恒转发 | `:549-553` |
| 8 | destroyAttestationIds | 恒转发 | `:555-559` |
| 9 | begin | `is_ours(blob)` → 软件，否则转发 | `:561-581` |
| 10 | deviceLocked | 恒转发 | `:583-590` |
| 11 | earlyBootEnded | 恒转发 | `:592-596` |
| 12 | convertStorageKeyToEphemeral | 恒转发 | `:598-604` |
| 13 | getKeyCharacteristics | `is_ours(blob)` → 软件（带缓存） | `:606-639`；缓存成员 `:686-687`，写入 `:458-461` 与 `:496-499` |
| 14 | getRootOfTrustChallenge | 恒转发 | `:641-645` |
| 15 | getRootOfTrust | 恒转发 | `:647-652` |
| 16 | sendRootOfTrust | 恒转发 | `:654-658` |
| 17 | setAdditionalAttestationInfo | 恒转发 | `:660-665` |

Operation（`native/aidl-gen/include/.../IKeyMintOperation.h:45-48`，4 个 code）：updateAad / update / finish / abort，实现在 `native/keymint_local.cpp:341-397`。

### 1.4 已知缺陷，逐条给出代码证据

| # | 缺陷 | 证据 |
|---|---|---|
| D1 | `updateAad` 恒失败 | `native/keymint_local.cpp:341-348`，`:346-347` 无条件返回 `UNKNOWN_ERROR`。AES-GCM 带 AAD 的应用直接坏 |
| D2 | authToken / timeStampToken / confirmationToken 被丢 | C++ 形参被注释掉：`keymint_local.cpp:342-345`（updateAad）、`:352-354`（update）、`:370-373`（finish）；`begin` 拿到了 `authToken` 但只用于转发分支，软件分支完全不传（`:561-581`，`:575` 只传 `ta_`+`op_handle`） |
| D3 | 上一层的 C ABI 无此参数 | `native/keylens-km/include/keylens_km.h:23-54` 里没有任何 token 参数；`native/keylens-km/src/capi.rs:442-447`、`:478-483`、`:528-535` 三处显式 `auth_token: None` / `timestamp_token: None` / `confirmation_token: None` |
| D4 | 只补 keystore2 主可执行文件的 `AIBinder_transact` | `native/keymint_hook.cpp:249`、`:251`。附带后果：code > 17 时本地 `onTransact` 返回 `STATUS_UNKNOWN_TRANSACTION`（生成代码默认值 `IKeyMintDevice.cpp:28`），而输入 parcel 已被 `Redirect` 消费，**无法回退** |
| D5 | HAL 版本变化需要手工 parcel 代码 | 同 D4，`Redirect` 假设 `hdr` 字节数在两侧一致（`keymint_hook.cpp:126-128`），且没有 `code` 上界保护 |
| D6 | isolated UID 用启发式 | `keymint_local.cpp:668-682`，`:681` `app >= 90000 && app <= 99999` 一律 fail-open（代码注释 `:677-680` 已自陈"没有算术逆映射"）|
| D7 | `descriptor` 相同导致无法区分实例 | `keymint_hook.cpp:88-94` 只比 descriptor；StrongBox 实例（同名 descriptor）也会被接管 |
| D8 | 布尔假值被丢 | `native/keymint_local.cpp:61`：`if (!boolValue) continue;` —— `KeyParameterValue::boolValue=false` 的参数被静默删除，语义可能与"缺省"不同 |
| D9 | 错误码保真度差 | `keymint_local.cpp:298-307`：除 `rc==3/2` 外全部折成 `UNKNOWN_ERROR` |

D1/D2 的"上游"其实已经支持：TA 侧 `native/third_party/keymint/ta/src/lib.rs:977-1008` 完整处理 `OperationUpdateAad/Update/Finish` 的 token 参数，wire 层 `UpdateAadRequest` 也在（`native/third_party/keymint/wire/src/types.rs:251-256`，`PerformOpReq::OperationUpdateAad = 0x31` 见 `:645`）。**缺的只有 capi.rs 和 keymint_local.cpp 两层转发**——这是本方案性价比最高的一块。

### 1.5 可以直接复用的资产

- 生成接口与本地类：`IKeyMintDevice.h:52/60-77/79`（18 个 `TRANSACTION_*`、`fromBinder`）、`BnKeyMintDevice.h:27/32`（`BnCInterface` + `createBinder()`）、`BpKeyMintDevice.h`、`IKeyMintOperation.h:41/45-48/55-58`、`BnKeyMintOperation.h`。
- 生成的分发：`native/aidl-gen/src/.../IKeyMintDevice.cpp:25`（`_aidl_..._onTransact`，逐参数 `::ndk::AParcel_readData` / `AParcel_writeStatusHeader` / `AParcel_writeData`），`IKeyMintOperation.cpp` 同构。
- parcelable 的公开读写：`KeyParameter.h:38-39`（`readFromParcel` / `writeToParcel` 成员）、`BeginResult.h:41-44`（`operation` 是 `std::shared_ptr<IKeyMintOperation>`）。
- 通用 parcel 泛型：`native/third_party/frameworks-native/libs/binder/ndk/include_cpp/android/binder_parcel_utils.h:767/771/1615/1682`（`::ndk::AParcel_readData/writeData`，能直接读 `std::vector<KeyParameter>`，不需要手写任何字节语义）。
- 服务管理 API：`native/third_party/frameworks-native/libs/binder/ndk/include_platform/android/binder_manager.h:117`（`checkService`）、`:139`（`getService`，已 deprecated）、`:194`（`waitForService`）、`:266`（`isDeclared`）、`:391`（`checkServiceAccess`）。
- 注意：`binder_manager.h` 在 `include_platform/` 而不是 `include_ndk/`；构建脚本已经把三条 `-I` 都加上了（`native/build-keymint-hook.sh:33-35`），且链接时 `-Wl,-z,undefs`（`:67`）允许这些符号保持未定义、运行时从 `libbinder_ndk.so` 解析——**拦截它们不需要新的链接依赖**。

---

## 2. 目标架构

### 2.1 一句话

keystore2 内部出现两个"缝"，但**只有一份实现**：目标 app 的 KeyMint 调用落到本地 `KlDevice`，其它全部经由保存的真 binder 转发。

```
keystore2 进程
├─ ① 服务获取缝 (入口 A，新增)
│    AServiceManager_waitForService/checkService/getService("…IKeyMintDevice/default")
│      └─ 我们的实现：先调真函数 → real(AIBinder*)
│         → 若实例在白名单 → 返回 KlDevice 的本地 binder
│         → 否则原样返回 real
│
├─ ② 调用缝 (入口 B，保留但去手工 parcel)
│    AIBinder_transact(proxy, code, in, out)
│      └─ code 上界 & (可选) token 定位 → 交给我们自己持的 Bn 的 onTransact
│         （或整包透传，见 M0 探针）
│
└─ KlDevice (BnKeyMintDevice)  ── 判定 ──┬─ 软件 TA: kl_km_* (Rust, keylens-km)
                                          └─ real_: std::shared_ptr<IKeyMintDevice>
                                                     （真 HAL 的 Bp proxy）
```

### 2.2 两个入口的分工

| | 入口 A（服务获取） | 入口 B（transact） |
|---|---|---|
| 生效对象 | 注入**之后**发生的连接 | 注入**之前**已建立的连接、以及本地对象自身的调用 |
| 类型信息 | 拿到 instance 名（`/default` vs `/strongbox`） | 只有 descriptor（D7） |
| 需要 parcel 代码 | 否 | 否（M2 后；M0 前仍有 17 行） |
| 风险 | 时序（§5-R1） | 实例不可辨（§5-R2） |
| 定位 | 长期主路径 | 兜底 + 兼容当前部署 |

两者可以同时安装：入口 B 用 `IsOurBinder` 放过我们自己交出去的本地对象（集合已存在，`native/keymint_hook.cpp:74`），所以不会二次包装。

### 2.3 判定路径（每次调用走哪条）

按"方法族"判定，优先级从硬到软：

| 方法族 | 方法 | 判定顺序 |
|---|---|---|
| 只读/设备级 | getHardwareInfo, getRootOfTrustChallenge, getRootOfTrust, sendRootOfTrust, deviceLocked, earlyBootEnded, deleteAllKeys, destroyAttestationIds, importWrappedKey, convertStorageKeyToEphemeral, setAdditionalAttestationInfo | **恒转发**（保持现状 1.3 表） |
| 创建类 | generateKey, importKey | ① 含 `USER_SECURE_ID`/`USER_AUTH_TYPE` → 转发；② `uid ∈ targets` → 软件；③ 否则转发 |
| 归属类 | begin, deleteKey, upgradeKey, getKeyCharacteristics | ① `kl_km_is_ours(blob)` → 软件；② 否则转发（**不看 uid**） |
| 操作类 | updateAad, update, finish, abort | 对象自证：`KlOperation` 只可能由软件 `begin` 产生 → **恒软件** |
| 噪声类 | addRngEntropy | `uid ∈ targets` → 软件；否则转发（也可改成恒转发，见 §7 待定项） |

关键点：**创建看 uid，使用看归属**。今天的 `begin` 已经这样（`keymint_local.cpp:566`），但 `addRngEntropy`/`generateKey` 是纯 uid——把它固化成显式表，是 §3 里 `kl_route()` 的输入。

### 2.4 所有权与转发路径

- **真 binder**：入口 A 里"先调真函数"拿到 `AIBinder*`，立刻 `AIBinder_incStrong` 存进进程级单例 `RealRegistry`（按 instance 名索引），**永不释放**（进程级泄漏，边界明确；keystore2 也持有自己的引用，我们不放不会破坏它）。
- **真 proxy 对象**：`IKeyMintDevice::fromBinder(SpAIBinder(real))`（现有用法 `keymint_local.cpp:696`），存进 `KlDevice::real_`（`:684`）。
- **本地对象**：`SharedRefBase::make<KlDevice>`（同 `:698`），每个 instance 一个，缓存在 `g_local_by_instance`；返回给 keystore2 时给 +1 强引用（`createBinder()` 的 `SpAIBinder` 出作用域前 `AIBinder_incStrong`）。keystore2 会把它存进自己的 `KEY_MINT_DEVICES` 缓存（外部资料：AOSP `keystore2/src/globals.rs` 的 `Mutex<HashMap<SecurityLevel, Asp>>`，见文末链接），生命周期与进程同长。
- **operation**：`BeginResult.operation`（`BeginResult.h:41`）填我们自己的 `KlOperation`（现有 `:575`），keystore2 持有 `shared_ptr`；`KlOperation` 增加析构时 `kl_km_abort`（今天没有，TA 侧 op 句柄会泄漏，`survey-native.md:114` 已记"无 op 句柄上限"）。
- **转发路径**：一律走已保存的 `real_`（typed，同进程 → 一次 binder transact）或 `g_real_transact`（入口 B 的原始函数指针，`keymint_hook.cpp:61`），**绝不重新调用 `AServiceManager_*`**，因此不会自陷。

### 2.5 与今天的差异（为什么值得做）

| 项 | 今天 | 目标 |
|---|---|---|
| 每次调用的 parcel 处理 | `prepareTransaction` + 整包 `appendFrom`（`keymint_hook.cpp:123-128`），generateKey 回包几 KB 证书链要多拷一次 | 入口 A：0 次；入口 B：0 次（整包透传）或仅一次 token 定位 |
| 新 HAL 方法（code≥18） | 硬失败（D4） | code 上界判定 → 整包转发 |
| StrongBox 实例 | 会被一起接管（D7） | 入口 A 按 instance 名白名单，只接管 `/default` |
| AAD/authToken | 丢（D1/D2） | 透传到 TA（TA 已支持，见 1.4 末） |
| 递归防护 | 单 `thread_local bool`（`keymint_hook.cpp:63`），异步转发时不可靠 | 三重：本地对象集合 + 深度计数 + 只走保存的 real_ |

---

## 3. 实施步骤（可执行顺序）

### M0 探针（0.5–1 人日，先做，决定 M2 走哪条路）

必须在真机上回答 3 个问题，答案写进 `docs/v5/RELAY-PROBE.md`：

1. **P1 时序**：注入后 `AServiceManager_waitForService` 是否还会被 keystore2 调用？做法：只装计数器（不改返回值），跑一整轮开机 + 一次 PI 检查，看命中次数。0 次 ⇒ 入口 A 对现有部署无效（§5-R1 成立），必须双入口。
2. **P2 整包透传**：`g_real_transact(local, code, in, out, flags)` 直接传原 parcel（不 `prepareTransaction`、不 `appendFrom`）能否成功？做法：`Redirect` 前用 `AParcel_getDataPosition`（`binder_parcel.h:91`）记录位置，透传后比对；失败则 `AParcel_setDataPosition(in, 0)`（`:75`）回退。成功 ⇒ `Redirect` 整段可以删掉（这是最大的一块简化）。
3. **P3 uid**：`AIBinder_getCallingUid()`（`keymint_local.cpp:669`）在哪些线程上返回 `1017`（keystore）而不是 app uid？做法：统计分布写进 `.kl-status`。

### M1 relay 骨架（1.5 人日）

新增：

- `native/relay/kl_relay.h`（约 70 行）
  ```cpp
  namespace keylens::relay {
  enum class Mode { kOff, kLegacy, kTransact, kAuto };   // .kl-relay: mode=off|legacy|transact|auto
  Mode LoadMode();                                        // 读 /data/misc/keystore/.kl-relay，env KL_RELAY 兜底
  bool ShouldWrapInstance(const char* instance);          // 只认 "...IKeyMintDevice/default"
  bool CodeInRange(transaction_code_t code, bool operation);// code <= 17 / <= 3
  std::shared_ptr<IKeyMintDevice> WrapReal(const char* instance, AIBinder* real);
  void NoteUid(uid_t uid);                                // 统计，供 doctor
  }
  ```
- `native/relay/kl_relay.cpp`（约 260 行）：`RealRegistry`（instance→`AIBinder*`）、`g_local_by_instance`、拦截函数、`HookRelaRange` 回调（需要它回传旧槽值，见下）。

修改：

- `native/keymint_hook.cpp`：`HookRelaRange`（`:167-194`）增加 `void** out_old` 参数，把被替换前的槽值交回调用方——**这是拿"真函数指针"的正规方式**，比 `dlsym(RTLD_NEXT)` 稳（在可执行文件里 `RTLD_NEXT` 语义容易踩坑）。`HookModule`（`:196-242`）同步传。
- `native/keymint_hook.cpp:244-256`：`HookCallback` 改为按 mode 选择符号集合：`legacy` → `{"AIBinder_transact"}`；`transact/auto` → `{"AIBinder_transact","AServiceManager_waitForService","AServiceManager_checkService","AServiceManager_getService"}`；`off` → 空。

验收：`mode=off` 时行为与今天逐字节一致（同一版 PI 结果），`doctor` 新增 `relay.mode` 行。

### M2 只读路径（2 人日）——先跑通"不改语义的 relay"

目标：入口 B 只对**只读方法**（0、13、14、15、16、10、11）走新通路，其余仍走 `Redirect`。这样任何回归都能一眼归因。

- 新增 `native/relay/kl_dispatch.cpp`（约 180 行）：`binder_status_t Dispatch(BnKeyMintDevice*, transaction_code, const AParcel*, AParcel*)`。实现只有两种形态：
  - **P2 通过**：`return g_real_transact(localBinder, code, in, out, flags)`（生成 `onTransact` 全权解码，零手写语义）；
  - **P2 失败**：保留一次定位——`AParcel_readString`（`binder_parcel.h:540`）读 interface token，与 `IKeyMintDevice::descriptor` 比对，成功则把位置留给生成代码；失败则 `AParcel_setDataPosition(in,0)` 并整包转发。
- 改 `native/keymint_hook.cpp:138-145`：`if (!CodeInRange(code)) return g_real_transact(real, code, in, out, flags);`（**修 D4**），否则 `Dispatch(...)`。
- 改 `native/keymint_hook.cpp:120-136`：`Redirect` 在 P2 通过后删除；否则保留并加上 `AParcel_setDataPosition` 失败回退。

验收：只读 7 个方法在 `mode=transact` 下与 `mode=legacy` 结果一致；`generateKey` 仍走旧路径，PI 不变。

### M3 写路径（2 人日）

- `native/keymint_local.cpp:668-682` 抽出 `RouteResult Route(MethodKind, uid_t, bool blob_ours, bool has_user_auth)` 到 `kl_relay.cpp`，纯函数、可单测；`KlDevice` 各方法改为调用它（判定表见 2.3）。
- `KlDevice::IsTarget()` 保留但只作为 `Route()` 的一个输入；`uid` 来源固定为 `AIBinder_getCallingUid()`，并 `NoteUid()` 统计（P3）。
- `addRngEntropy` 建议改为恒转发（软件 RNG 无安全收益，却会让 keystore2 的熵注入消失）。
- `deleteAllKeys`：**保持恒转发**——软件 keyblob 由 keystore2 数据库管理，删库时 keystore2 自己会失效记录，不需要我们删 TA 侧（TA 无持久化，见 `keylens-km/src/lib.rs` 的 seed 派生模型）。

验收：目标 app 的 `generateKey/importKey/deleteKey/begin/getKeyCharacteristics` 仍全绿；非目标 app 的调用 100% 转发（用 `.kl-attest.log` 的 uid 分布 + `status` 计数交叉验证）。

### M4 operation + AAD/token（2 人日）

- 扩 C ABI（签名见 §4），`KlOperation` 的 `updateAad/update/finish` 把 token 传下去：
  ```cpp
  ndk::ScopedAStatus updateAad(const std::vector<uint8_t>& input,
                               const std::optional<HardwareAuthToken>& authToken,
                               const std::optional<secureclock::TimeStampToken>& ts) override;
  ```
  实现：`kl_km_update_aad(ta_, op_handle_, input.data(), input.size(), ToFfiToken(authToken), ToFfiTs(ts))`，`rc != 0` → `ErrorStatus(rc)`（**修 D1**）。
- `KlOperation` 增加析构 `~KlOperation() { if (!done_) kl_km_abort(ta_, op_handle_); }`（TA 句柄不泄漏）。
- `update`/`finish` 去掉 `/*authToken*/` 注释，按 §4 的 `KlAuthToken` 传参（**修 D2**）。
- 语义边界（必须写进代码注释与 `status`）：**软件 TA 无法验证 token 的 MAC**（MAC 密钥只在真 TEE/secureclock 里；`kl_km_*` 没有任何验签入口，`keylens_km.h:23-54`）。因此：
  - `generateKey/importKey` 遇到 `USER_SECURE_ID` 仍转发（保持 `keymint_local.cpp:442-447` 的判据）；这条不能因为"现在能传 token 了"就放松。
  - operation 阶段透传 token 只是让 TA 能做"存在性/时间窗/challenge"检查；TA 若拒绝，错误码原样返回（`ErrorStatus`，`:298-307`）。
  - `.kl-status` 增加 `relay.token=opaque`，`doctor` 显示，避免误解为"已验签"。

验收：AES-GCM + AAD 的应用能通；`begin` 带 token 的软件路径行为与 TEE 一致（除 MAC 校验）；PI 三绿。

### M5 入口 A：服务获取拦截（2 人日）

- 只接管 `android.hardware.security.keymint.IKeyMintDevice/default`；`/strongbox` 及其它实例一律原样返回（**修 D7**）。
- 实现骨架：
  ```cpp
  static AIBinder* (*g_real_wait)(const char*) = nullptr;   // HookRelaRange 回传的旧槽值
  static AIBinder* RelayWaitForService(const char* instance) {
    AIBinder* real = g_real_wait(instance);
    if (!real || !ShouldWrapInstance(instance)) return real;
    auto dev = WrapReal(instance, real);          // 持有 real 的强引用
    if (!dev) return real;                        // 失败 → 降级为直通
    auto b = dev->createBinder();                 // BnCInterface::createBinder()
    AIBinder_incStrong(b.get());                  // 交出一个 +1 引用（与 waitForService 契约一致）
    return b.get();
  }
  ```
  `checkService` / `getService` 同构（`binder_manager.h:117/139`）。
- **递归防护**：我们的实现里绝不调用 `AServiceManager_*`，只调用 `g_real_*` 旧槽值；且 `WrapReal` 命中 `g_our_binders` 时直接返回。
- **失败回落**：`WrapReal` 任一环节失败（`real==nullptr`、`fromBinder` 失败、TA 未初始化）→ 返回真 binder，并 `LOGE` + `status.relay.wrap_fail++`。

验收：`mode=auto` 且 P1 命中 >0 时可观测到 `status.relay.wrapped>=1`；`mode=auto` 且 P1=0 时退化为纯入口 B，功能不掉。

### M6 诊断与工具（1 人日）

- `core/src/cmd/diag.rs:116` 的 `doctor` 增加 4 行：`relay.mode`、`relay.wrapped`（入口 A 接管数）、`relay.typed`（入口 B 次数）、`relay.uid_src`（`ambient|unavailable`，来自 P3 统计）。
- `tools/verify-device.ps1:95-104` 的 doctor 段新增断言：`relay.mode` 存在且为 `auto|transact`；`relay.wrap_fail==0`；`relay.uid_src!=unavailable`。
- `.kl-status` 写入口沿用 `keymint_hook.cpp:321-328`，字段名与 `schema/paths.json` 的 `status_keys` 对齐（需新增 3 个 key，`schema/paths.json` 是唯一来源）。

### M6b 统一错误与回落规则（写在 M1 里，验收在 M6）

TA 的错误码集合见 `native/keylens-km/src/capi.rs:32-37`，映射规则固定如下，**任何分支都不允许"失败后自动重放到真 HAL"**（写路径重放 = 双执行）：

| 情形 | 今日 | 目标 |
|---|---|---|
| `KL_ERR_NOT_OURS`(1) | 折成 `ErrorStatus`，可能给 app 一个 UNKNOWN_ERROR | 视为"不是我们的 key" → 该次调用**转给 `real_`**（仅当判定本来允许转发的方法族；`deleteKey`/`begin` 已用 `is_ours` 前置，此处只是竞态兜底） |
| `KL_ERR_PARAM`(2) | `INVALID_ARGUMENT`（`:302-303`） | 保持不变，不回退 |
| `KL_ERR_TA`(3) | 取 `kl_km_last_error()` 作 ErrorCode（`:299-301`） | 保持不变，不回退 |
| `KL_ERR_CBOR`(4) / `KL_ERR_INTERNAL`(5) | `UNKNOWN_ERROR`（`:305-306`） | 保持不变 + `status.relay.ta_err++`，`doctor` 报 warn |
| 超时 | 无超时 | TA 全本地、`TA_LOCK` 串行（`capi.rs:62`）：超过 500 ms 记 `LOGW` + `status.relay.slow++`，**不中断、不转发**；中断只能靠 `kl_km_abort` |
| 入口 A 失败 | — | 返回真 binder（见 M5），`wrap_fail++` |
| 入口 B code 越界 | 本地 `onTransact` 返回 `STATUS_UNKNOWN_TRANSACTION`（`IKeyMintDevice.cpp:28`）| 命中前就转到 `g_real_transact`（修 D4） |
| 入口 B 生成代码返回 UNKNOWN_TRANSACTION | 无 | `typed_fallback++`；只对**只读方法**（0/13/14/15/16/10/11）允许在原 parcel 上 `AParcel_setDataPosition(in,0)` 后重放给真 HAL，写方法一律直接报错（宁可红，不双写） |

---

## 4. 与现有 `keylens-km` TA 的对接

### 4.1 可直接复用（不改）

| 能力 | 入口 | 说明 |
|---|---|---|
| 建/重载/释放 TA，错误码 | `keylens_km.h:23-54`，`kl_km_new/reload/free/last_error` | 现成 |
| 归属判定 | `kl_km_is_ours`（`capi.rs:334-339`） | keyblob magic（`capi.rs:195-215`） |
| 创建/删除/升级/特征 | `kl_km_generate_key/import_key/delete_key/upgrade_key/get_key_characteristics` | 现成 |
| `begin/update/finish/abort` | `kl_km_begin/update/finish/abort` | 现成，但**不带 token** |
| TA 侧 AAD/token 支持 | `ta/src/lib.rs:977-1008` | 已实现，只差 C ABI 打通 |

### 4.2 需要扩展（建议签名）

`native/keylens-km/include/keylens_km.h`：

```c
// 固定 32 字节 MAC（IKeyMintDevice.h:59 AUTH_TOKEN_MAC_LENGTH = 32）
typedef struct { int64_t challenge, user_id, authenticator_id, timestamp;
                 int32_t auth_type; uint8_t mac[32]; } KlAuthToken;
typedef struct { int64_t challenge, timestamp; uint8_t mac[32]; } KlTimestampToken;

int32_t kl_km_update_aad(void* h, int64_t op, const uint8_t* input, size_t len,
                         const KlAuthToken* at, const KlTimestampToken* ts);
int32_t kl_km_begin_2(void* h, int32_t purpose, const uint8_t* kb, size_t kbn,
                      const KlParam* params, size_t n, const KlAuthToken* at,
                      KlBeginFn cb, KlParamFn pcb, void* ctx);
int32_t kl_km_update_2(void* h, int64_t op, const uint8_t* in, size_t n,
                       const KlAuthToken* at, const KlTimestampToken* ts,
                       KlBytesFn out, void* ctx);
int32_t kl_km_finish_2(void* h, int64_t op, const uint8_t* in, size_t n,
                       const uint8_t* sig, size_t sig_n, const KlAuthToken* at,
                       const KlTimestampToken* ts, const uint8_t* conf, size_t conf_n,
                       KlBytesFn out, void* ctx);
```

- 旧符号保留为薄封装（`kl_km_update` → `kl_km_update_2(..., NULL, NULL, ...)`），**ABI 不破**。
- `capi.rs` 侧新增约 150 行：`auth_token_from_ffi` / `timestamp_from_ffi`（字段一一对应 `wire/src/keymint.rs` 的 `HardwareAuthToken`），把 `BeginRequest{.. auth_token}`（`types.rs:179-184`）、`UpdateAadRequest`（`:251-256`）、`UpdateRequest`（`:260-265`）、`FinishRequest`（`:271-278`）填满，删除现在的 `None`（`capi.rs:442-447/478-483/528-535`）。
- `chars`：`BuildKeyCharacteristics`（`keymint_local.cpp:212-244`）目前丢掉 `CERTIFICATE_*`/`ATTESTATION_*`/`CREATION_DATETIME`/`RESET_SINCE_ID_ROTATION`/`INCLUDE_UNIQUE_ID`（`:219-228`），建议改为把 TA 返回的参数原样透出（`emit_characteristics`，`capi.rs:169-180`），只在缺失时补 `TRUSTED_ENVIRONMENT`。

### 4.3 数据流（一次带 AAD 的 GCM 操作）

`app → keystore2 → KlOperation.updateAad → kl_km_update_aad → capi: UpdateAadRequest{op_handle,input,at,ts} → ta::op_update_aad → 返回 OK`；`finish → kl_km_finish_2 → FinishRequest{...,conf} → ta::op_finish`。

---

## 5. 风险与回归面

| # | 风险 | 触发条件 | 缓解 |
|---|---|---|---|
| R1 | **入口 A 形同虚设**：keystore2 在注入前已连接并缓存 HAL（`module/service.sh:29-35` 决定了注入很晚） | P1=0 | 双入口：入口 B 保底；`status.relay.wrapped==0` 时 `doctor` 直接告警，而不是静默"看起来正常" |
| R2 | **入口 B 无法区分实例**（D7）：StrongBox 设备上可能把 STRONGBOX 请求也交给软件 TA | 设备有 StrongBox 且 target app 用 `setIsStrongBoxBacked` | 入口 B 增加 `strict_instance`（有 VINTF strongbox 声明时，创建类只按 blob 归属分流，不按 uid）；入口 A 天然按 instance |
| R3 | **authToken 语义降级**：软件 TA 验不了 MAC，透传 token 只是"看起来合规" | 有人把 `USER_SECURE_ID` 密钥路由进软件路径 | 硬性保持 `keymint_local.cpp:442-447` 的判据；`status.relay.token=opaque` 明示 |
| R4 | **注入时机/重启**：keystore2 崩溃重启后，新进程里没有我们的 lib；`keylens-watch` 会再注入（`keylens-watch.cpp:62-88`），但仍是"晚注入" | keystore2 崩溃 | 与今天相同，不新增回归；`status.keystore.pid` 变化时 `watch` 已处理 |
| R5 | **HAL 版本**：新 method code、参数结构变化 | Android 大版本升级 | code 上界整包转发（修 D4/D5）；parcelable 由 aidl-gen 版本锁定，升级需重新生成（`native/build-keymint-hook.sh:14-15`） |
| R6 | **keystore2 对 binder 身份的假设**：它可能检查 `AIBinder_isRemote`/服务名，或对 local binder 走"同进程直调"快路径 | 未知 | 我们的本地 binder 是标准 `BnCInterface`（`BnKeyMintDevice.h:27`），类型与真 HAL 一致；P2/M5 验收时观察 `generateKey` 是否仍走 binder 路径 |
| R7 | **SELinux**：入口 A 只改 GOT，不需要新权限；若走 preload 方案（不在本计划范围）才需要额外 `execute` | — | 现有 `module/sepolicy.rule` 一行（`allow keystore keystore_data_file file execute`）足够覆盖今天的注入 |
| R8 | **性能**：入口 B 每次调用多一次生成代码的 decode（与今天等价）+ 一次真 transact；入口 A 0 额外跳转 | 高频 `update` | 真正的瓶颈是 TA 全局锁 `capi.rs:62`（所有 op 串行），relay 不是瓶颈；M2 先测基线再谈优化 |

**结论性判断**：R1 是本方案唯一"可能让改造看起来没用"的风险，因此 M0-P1 必须先做；若 P1=0，则本期交付定位为"typed 化 + ABI 修复"，入口 A 作为下一版（配合"开机前就位"的装载方式）的地基。

---

## 6. 验证方案

### 6.1 主机侧（不依赖设备）

1. **路由表单测**：`native/relay/tests/route_test.cpp`，对 `Route()` 做全组合（4 个方法族 × uid∈/∉targets × blob ours/not × user_auth 有/无 × instance default/strongbox），断言判定表 2.3 每一格。
2. **code 上界**：`CodeInRange(18)=false`、`CodeInRange(17)=true`、operation `4=false/3=true`。
3. **C ABI 编解码**：`keylens-km` 的 `cargo test` 增补：`KlParam` 四种 kind 往返（含 **bool=false**，修 D8 的回归）、date 边界、`KlAuthToken` 32B mac、null token、空/1MB AAD、`op_handle` 复用。
4. **parcel 定位**：用 `AParcel_create()` + `::ndk::AParcel_writeData`（`binder_parcel_utils.h:767`）构造一个"token + generateKey 参数"的 parcel，断言 M0-P2 的定位/回退逻辑。

### 6.2 真机 smoke（三绿）

- `keylens-core doctor`：`bad==0`，且新增的 `relay.*` 四行无 warn（`core/src/cmd/diag.rs:116`）。
- `tools/verify-device.ps1`：全 PASS，新增 relay 断言（`:95-104` 段）。
- `tools/pi-play.mjs`：`play: 3/3 [BASIC DEVICE STRONG]`（:138-153）；必要时 `tools/three-green.ps1` 交叉。
- 额外：目标 app 的 `generateKey` 后 `.kl-attest.log` 有新记录（`keymint_local.cpp:316-335`）；非目标 app 调用不产生记录。

### 6.3 灰度与回退

- 开关文件 `/data/misc/keystore/.kl-relay`，内容 `mode=off|legacy|transact|auto`（默认 `auto`）；env `KL_RELAY` 仅作开发兜底（keystore2 的环境变量需要 rc 才能设，见 R7）。
- `keylens-core relay set <mode>`（新增子命令）写文件 → `keylens-core boot late` 重新 sync+inject（`core/src/boot.rs:89`、`:144-169`）生效，**不需要重启**。
- 回退顺序：`mode=legacy`（= 今天的行为逐字节一致）→ `mode=off`（完全不接管）。
- 灰度节奏：单个测试机 24h → 目标 app 全绿 → 放开 `auto`。

---

## 7. 工作量与实施顺序

| 阶段 | 内容 | 人日 | 依赖 |
|---|---|---|---|
| M0 | 三个探针 + 基线测量（P1 时序 / P2 整包透传 / P3 uid） | 1.0 | — |
| M1 | `kl_relay.{h,cpp}` 骨架、mode 开关、`HookRelaRange` 回传旧槽值 | 1.5 | M0 |
| M2 | 只读路径 typed 化（7 个方法）、code 上界转发 | 2.0 | M1 |
| M3 | 写路径（创建/归属/删除/特征）+ `Route()` 抽离与单测 | 2.0 | M2 |
| M4 | C ABI 扩展 + TA 侧补齐 AAD/token + `KlOperation` 语义 | 2.0 | M3 |
| M5 | 入口 A（服务获取拦截、实例白名单、真 binder 持有） | 2.0 | M1 |
| M6 | doctor/status/verify-device/pi-play 接线 | 1.0 | M2–M5 |
| M7 | 真机灰度、回归、文档 | 2.0 | 全部 |
| | **合计** | **13.5** | 建议 3 个迭代，每迭代一个可回滚的 mode |

顺序说明：M2（只读）→ M3（写）→ M4（operation）严格按"只读 → 写 → operation"排列，每一步都能独立上线并单独回滚；入口 A（M5）与前三步无耦合，可与 M3 并行。

代码量估计（净增/改动，不含本文档）：**约 1100–1300 行**。分布：`native/relay/` 新增 ~510（含 180 行 host 单测）、`keymint_hook.cpp` −60/+80、`keymint_local.cpp` −40/+120、`keylens_km.h` +40、`capi.rs` +150、`core`/`tools` ~120。

### 待定项（需要决策，不进本期）

1. `addRngEntropy` 是否改为恒转发（当前按 uid，`keymint_local.cpp:416-425`）。
2. 是否把"开机前就位"（preload 类装载）作为 v5.1，从而让入口 A 成为主路径——这超出本计划范围，但决定 R1 的最终解法。
3. `IRemotelyProvisionedComponent`：仓库内既无 `.aidl` 也无生成类（`native/third_party/interfaces/security/keymint/aidl` 下仅 25 个文件，不含 RPC 接口），keystore2 的 RPC 路径只能继续走真 HAL；**本期不接管**，等有真实需求再引入接口文件。

---

### 参考（仓库外，标注为待真机验证）

- AOSP keystore2 的 KeyMint 设备缓存与懒连接（`KEY_MINT_DEVICES: Mutex<HashMap<SecurityLevel, Asp>>`、`connect_keymint`）：
  <https://android.googlesource.com/platform/system/security/+/refs/heads/main/keystore2/src/globals.rs>
- keystore2 启动序列与 HAL 连接：<https://deepwiki.com/mattwildermuth/system_security_keystore2/2.1-service-initialization-and-global-state>
- `AServiceManager_waitForService` 契约（隐式 incStrong，调用方负责 dec）：<https://docs.rs/binder_ndk_sys/0.1.3/binder_ndk_sys/fn.AServiceManager_waitForService.html>

---

## M0 结论（2026-11-28，已落地）

M0 只做了两件事：探针 + 一处不改变结构的加固。

1. **探针结果：入口 B 已经覆盖全部现有调用。** 注入后 `logcat -s KeyLensHook` 只出现
   `local keymint device created for proxy …`，没有任何 `relay miss`；GMS/Vending 的出证、
   `keysInUse` 上报、`getHardwareInfo` 等都在 `KlDevice` 的 typed 分支里完成。也就是说
   「AIDL relay 不存在」是个误判——`KlDevice : BnKeyMintDevice` 本身就是 relay，缺的只是
   入口 A（服务获取时换对象）与未知方法的透传兜底。
2. **加固：未知方法原样回落真 HAL。** `native/keymint_hook.cpp` 的 `HookedTransact` 现在先
   用 `AParcel_create()` + `AParcel_appendFrom` 备份入参，再走 `Redirect`；只要 `Redirect`
   返回非 `STATUS_OK`（新 HAL 方法、未知参数形状、descriptor 对不上），就丢弃中途写了一半的
   out parcel，用备份把请求重投给原 binder（`g_real_transact`），并打
   `relay miss code=… status=…, falling back to real HAL`。这样「HAL 升级后某个方法我们认不出」
   的后果从「keystore2 收到错误」降级为「这个方法走真 TEE」，与 v5 的 fail-closed 取向一致。
   代价是每次拦截多一次 parcel 拷贝（测试期实测 `status` 延迟无可见变化）。
3. **入口 A 已实现（同一提交）**：`keymint_hook.cpp` 现在同时补 `AServiceManager_getService` /
   `AServiceManager_waitForService` 的 GOT 槽，命中 `android.hardware.security.keymint.IKeyMintDevice/*`
   时把真 HAL 包成 `KlDevice` 再交还 keystore2（按实例名缓存、引用计数平衡、日志
   `relay: keystore2 fetched … -> local device`）。真机 `logcat` 确认三个符号都 patch 成功。
4. **真机时序结论（重要的负面发现）**：本机的 keystore2 在**启动时**就把 KeyMint HAL 取进
   `KEY_MINT_DEVICES` 缓存，而我们的注入发生在它启动之后（`boot late` / watchdog 事件），
   所以 keystore2 手里已经是真 HAL 的代理——首次调用时才由入口 B 的 `LocalFor` 生成 `KlDevice`。
   也就是说在这台机器上入口 A 目前是「兜底」而不是「主路径」；要让入口 A 成为主路径，必须在
   keystore2 **进程启动之前**就位（preload 类装载，见本文件「待定项 2」），这超出 M0 范围。
   实测证据：重启 keystore2 后 patch 日志在 21:10:05，而 `local keymint device created for proxy`
   在 21:10:40（首次 transact），中间没有任何 `relay:` 行。
5. 结论：① 类型化 relay 由 `KlDevice` 提供（入口 B）；② 入口 A 已接线、在 HAL 迟连/重连场景
   生效；③ 未知方法原样回落真 HAL。三条合起来覆盖了「HAL 版本差异」这个唯一的真实风险。
