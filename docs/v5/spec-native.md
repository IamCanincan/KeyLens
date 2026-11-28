# v5 native 规格：KeyMint TA C ABI 与拦截层 AIDL 线格式

只读提取自 `native/keylens-km/{include,src}`、`native/keymint_local.cpp`、`native/keymint_hook.cpp`、`native/out/aidl-gen/`、`native/third_party/keymint/{wire,common,ta}/`；未修改任何源码。行号均指仓库根相对路径。源码无法确定者标「未确认」。

引用缩写（均相对仓库根）：`capi.rs`=`native/keylens-km/src/capi.rs`；`keylens_km.h`=`native/keylens-km/include/keylens_km.h`；`keylens-km/src/lib.rs`=`native/keylens-km/src/lib.rs`；`keyblob.rs`=`native/third_party/keymint/common/src/keyblob.rs`；`wire/src/*`=`native/third_party/keymint/wire/src/*`；`ta/src/*`=`native/third_party/keymint/ta/src/*`；`keymint_local.cpp`/`keymint_hook.cpp`=`native/keymint_local.cpp`/`native/keymint_hook.cpp`；`IKeyMintDevice.*`/`BnKeyMintDevice.h` 等=`native/out/aidl-gen/{include,src}/aidl/android/hardware/security/keymint/` 下同名文件。

## 1. C ABI 清单

`native/keylens-km/include/keylens_km.h` 实际只有 **18** 个 `kl_km_*` 导出（`native/keylens-km/src/capi.rs` 中 `#[no_mangle]` 计数也是 18）；任务书所说「20 个」与源码不符。

```c
typedef struct {                    // keylens_km.h:10-17
  int32_t tag; int32_t kind;        // kind 注释：0 flag(bool true), 1 int, 2 long/date, 3 bytes
  int64_t ival; const uint8_t* bytes; size_t len;
} KlParam;
```

`kind` 不是可自由选择的编码，必须与 `tag` 的期望类型一致，否则解析失败：

| kind | 输入语义（`capi.rs:94-109`） | 输出语义（`capi.rs:119-167`） |
|---|---|---|
| 0 | 恒为 `Bool(true)`，`ival` **被忽略**（传 0 也是 true） | Bool：`ival=0/1`；CBOR Null：`kind=0, ival=1` |
| 1 | `Integer(ival)`，与 kind 2 完全等价 | 不产生（仅 CBOR 编码失败兜底 `kind=1,ival=0`） |
| 2 | `Integer(ival)` | 一切整数/日期/枚举，值为 `ival` |
| 3 | `Bytes(bytes,len)`，函数内拷贝 | `Bytes`，指针仅在回调期间有效（指向临时 CBOR Vec） |

- 组包成 CBOR `[tag, value]` 后交 `KeyParam::from_cbor_value`（`native/third_party/keymint/wire/src/keymint.rs:501-513`；编码侧 `:641-722`）。tag 未实现或 value 类型与 tag 不符 → `2`。
- 错误码（`capi.rs:32-37`）：`KL_OK=0`、`KL_ERR_NOT_OURS=1`、`KL_ERR_PARAM=2`、`KL_ERR_TA=3`、`KL_ERR_CBOR=4`（定义后全文件未作为返回值，用途未确认）、`KL_ERR_INTERNAL=5`。
- `KL_ERR_TA` 时用 `kl_km_last_error()` 取 KeyMint 错误码；该码为**负数**（`wire/src/keymint.rs:198-...`：InvalidKeyBlob=-33、VerificationFailed=-30、InvalidArgument=-38 等），成功调用会把 last_error 清零（`capi.rs:182-193`）。last_error 是 `thread_local`（`capi.rs:64-67`），必须同线程读取。
- `kl_km_is_ours` 在 C 头声明为 `int`（`keylens_km.h:30`），Rust 实现返回 `bool`（`capi.rs:333-339`）；跨 ABI 依赖编译器对 `_Bool` 返回值零扩展，属未确认项。

| 函数（`keylens_km.h`） | 签名 | 返回 | 回调 |
|---|---|---|---|
| `kl_km_new` `:23` | `(const uint8_t* keybox, size_t len) -> void*` | handle / NULL（`capi.rs:260-273`） | — |
| `kl_km_reload` `:24` | `(void*, const uint8_t*, size_t) -> int` | 0/1；成功会替换全局 magic（`:275-295`） | — |
| `kl_km_free` `:25` | `(void*)` | void（`:297-304`） | — |
| `kl_km_last_error` `:26` | `() -> int` | 负数错误码或 0（`:73-76`） | — |
| `kl_km_not_after` `:27` | `(void*) -> int64_t` | keybox 叶证书 notAfter 毫秒；null→0（`:306-313`） | — |
| `kl_km_attest_version` `:28` | `(void*) -> int32_t` | 100/200/…/500；null→0（`:315-322`） | — |
| `kl_km_attest_ids` `:29` | `(void*) -> int32_t` | 9 个 attest id 中非空个数；null→0（`:324-331`） | — |
| `kl_km_is_ours` `:30` | `(const uint8_t*, size_t) -> int` | 1/0；**无 handle**，用最近一次 new/reload 写入的全局 magic（`:333-339`） | — |
| `kl_km_generate_key` `:32-34` | `(void*, const KlParam*, size_t n, KlBytesFn keyblob_cb, KlBytesFn cert_cb, KlParamFn param_cb, void* ctx)` | 0；2/3/5（`:341-374`） | keyblob 1 次（含 8B magic）、证书逐张、每条 authorization 一次（`:195-215`） |
| `kl_km_import_key` `:35-38` | `(void*, const KlParam*, size_t n, int32_t format, const uint8_t* key, size_t klen, KlBytesFn, KlBytesFn, KlParamFn, void*)` | 0；2/3/5（`:376-416`） | 同上 |
| `kl_km_begin` `:39-41` | `(void*, int32_t purpose, const uint8_t* blob, size_t, const KlParam*, size_t n, KlBeginFn, KlParamFn, void*)` | 0；1/2/3/5（`:418-461`） | `begin_cb(op_handle, challenge)` 1 次 + begin 返回的 params（固定 security_level=1） |
| `kl_km_update` `:42-43` | `(void*, int64_t op, const uint8_t* in, size_t, KlBytesFn out_cb, void*)` | 0；2/3/5（`:463-494`） | `out_cb` 恒回调 1 次（输出可为空，`:485-489`） |
| `kl_km_finish` `:44-45` | `(void*, int64_t op, const uint8_t* in, size_t, const uint8_t* sig, size_t, KlBytesFn out_cb, void*)` | 0；2/3/5（`:496-544`） | `out_cb` 恒回调 1 次（`:537-541`） |
| `kl_km_abort` `:46` | `(void*, int64_t op)` | 0；3/5（null handle→5，`:548-559`） | — |
| `kl_km_delete_key` `:47` | `(void*, const uint8_t*, size_t)` | 0；1/2/3/5（`:561-581`） | — |
| `kl_km_get_key_characteristics` `:48-51` | `(void*, const uint8_t* blob, size_t, const uint8_t* app_id, size_t, const uint8_t* app_data, size_t, KlParamFn, void*)` | 0；1/2/3/5（`:583-617`） | 每条 authorization 一次 |
| `kl_km_upgrade_key` `:52-53` | `(void*, const uint8_t*, size_t, const KlParam*, size_t n, KlBytesFn, void*)` | 0；1/2/3/5（`:619-658`） | 新 keyblob 1 次（重新加 magic，`:645-652`） |
| `kl_km_add_rng_entropy` `:54` | `(void*, const uint8_t*, size_t)` | 0/3（`:660-679`） | — |

三个回调的触发条件：
- `KlBytesFn`：`emit_creation`（keyblob 先 `magic‖TA blob` 再逐张证书，`capi.rs:202-213`）、update/finish 输出、upgrade 新 blob。指针只在该次回调内有效。
- `KlParamFn(ctx, security_level, p)`：`emit_characteristics` 对每个 `KeyCharacteristics` 的 `authorizations` 逐条回调，`security_level` 取所属层的枚举值（`capi.rs:169-180`）；begin 返回的 params 固定用 `TrustedEnvironment=1`（`:453-455`）。
- `KlBeginFn(ctx, op_handle, challenge)`：仅 begin 成功时调用一次（`:449-456`）；TA 内 challenge 就是 op_handle（`ta/src/operation/begin.rs:110-114`）。
- C++ 侧错误映射：rc==3 → `kl_km_last_error()`（为 0 则 UNKNOWN_ERROR），rc==2 → INVALID_ARGUMENT，其余 → UNKNOWN_ERROR，全部经 `ScopedAStatus::fromServiceSpecificError(code)`（负值）返回（`native/keymint_local.cpp:298-307`）。

## 2. keyblob 格式

外层只有两段，无长度前缀（`capi.rs:202-205`、`217-223`）：

| 偏移 | 内容 | 依据 |
|---|---|---|
| 0..7 | magic = `SHA-256(seed ‖ "magic")[0..8]` | `native/keylens-km/src/lib.rs:219-225`、`:304-305` |
| 8 | CBOR `0x82`（array(2)） | `native/third_party/keymint/common/src/keyblob.rs:95-102` |
| 9 | CBOR `0x00` = `Version::V1` | `keyblob.rs:48-53` |
| 10 | CBOR `0x85`（array(5)，struct 按字段序编码） | derive 规则 `keyblob.rs:119-135` |
| 11.. | `characteristics`：array(N)，元素 = `[security_level(int), [KeyParam...]]`；KeyParam = `[tag(int), value]` | `wire/src/keymint.rs:314-318`、`:501-513`、`:721` |
| 变长 | `key_derivation_input`：bstr，恒 32B（编码 `0x58 0x20` + 32B） | `keyblob.rs:119-135`、`:385-386` |
| 变长 | `kek_context`：bstr（长度不定） | `keyblob.rs:119-135` |
| 变长 | `encrypted_key_material`：COSE_Encrypt0（protected bstr / unprotected map / ciphertext bstr；是否带 CBOR tag 16 未确认） | `keyblob.rs:390-408` |
| 末尾 | `secure_deletion_slot`：本项目恒 `null`（`sdd_mgr=None`） | `keyblob.rs:117-135`、`keylens-km/src/lib.rs:333-338` |

偏移 11 之后全部变长，「确切偏移」只能给到结构层；8/9/10 三字节形态由 CBOR 编码规则推出，未用真实 blob 逐字节核对。

加密算法与参数（`native/third_party/keymint/common/src/keyblob.rs`）：
- 密钥：`derive_kek` = HKDF-HMAC-SHA256，salt 为空，`info = key_derivation_input(32B) ‖ CBOR(characteristics) ‖ CBOR(hidden params)[ ‖ CBOR(SecureDeletionData)]`，输出 32B 作 AES-256 密钥（`:281-313`）。
- 数据：AES-256-GCM，nonce 固定 12×`0x00`（`ZERO_NONCE`，`:41`），外部 AAD 为空，实际 AAD 为 COSE `Enc_structure` 编码，GCM tag 16B，明文是 `CBOR(KeyMaterial)`（`:390-408`）。
- 解密失败（GCM tag 不符、sdd 槽存在但无 sdd_mgr 等）统一 `InvalidKeyBlob`(-33)（`:420-469`）。
- KEK 的 IKM 是 `derive(seed,"kek")`（`keylens-km/src/lib.rs:299`），本项目 `FixedKeyMaterial` 以 Explicit key 提供，走完整 HKDF（`keyblob.rs:307-312`）。

`is_ours` 判定（`capi.rs:217-223`、`:333-339`）：
```
magic = 全局 BLOB_MAGIC（空 → 一律 false）
is_ours(blob,len) = blob.len >= 0 && memcmp(blob, magic, magic.len)==0   // 仅前缀相等，不校验最小长度、不解析 CBOR
```

取 appId / uid / challenge：
- **appId/appData 不落盘**。它们只作为 hidden `KeyParam` 参与 KEK 的 HKDF info（`keyblob.rs:281-313`），解密时必须由调用方重新传入（`ta/src/lib.rs:1256-1263`、`ta/src/operation/begin.rs:50`）；想从旧 blob 反推只能枚举候选 appId 重算 KEK 试解，没有存储字段。
- **uid 不在 blob 中**；分流完全在 C++ 层按调用方 uid 判定（`native/keymint_local.cpp:660-668`），blob 本身与 uid 无关。
- **challenge 不在 blob 中**；只用于生成期的证书（`ta/src/keys.rs:396-412`），不进持久化结构。
- 因此重写若需要直接读 appId/uid/challenge，只能在 magic 之后新增明文/长度前缀字段，代价是与现有 blob 不兼容。

`.kl-seed` 变化导致旧 blob 失效的两层原因：
1. magic 由 seed 派生（`keylens-km/src/lib.rs:304-305`），seed 变→前缀不再相等→`kl_km_is_ours` 返回 0，C++ 直接转发真 HAL（`native/keymint_local.cpp:514,533,560,605` 的 `kl_km_is_ours` 分支）。
2. 即便前缀碰巧通过，KEK 也随 seed 改变（`keylens-km/src/lib.rs:299`）→ AES-GCM 校验失败→`InvalidKeyBlob`(-33)→ C ABI 返回 3 且 last_error=-33。

## 3. TA 操作语义表

| 操作 | TA 入口 | TA 内行为 | 返回给 C ABI | 主要失败码 |
|---|---|---|---|---|
| generateKey | `ta/src/keys.rs:272-285` | `generate_key_material` 校验/生成 KeyMaterial（`:287-324`）→ `finish_keyblob_creation`（`:365+`）：过滤 Keystore 层、生成 X.509、加密 blob | `key_blob / certificate_chain / key_characteristics`，C 侧加 magic 后回调 | InvalidKeyBlob -33、InvalidArgument -38、AttestationApplicationIdMissing、InvalidInputLength -21、RollbackResistanceUnavailable |
| importKey | `ta/src/keys.rs:326-362` | 校验 EarlyBootOnly；按 `KeyFormat` 解析（RSA 仅 PKCS8）；Origin=Imported；其余同上 | 同上 | UnsupportedKeyFormat -17、ImportParameterMismatch -44、EarlyBootEnded、InvalidKeyBlob -33 |
| begin | `ta/src/operation/begin.rs:40-171` | 分配 operation index → 用调用方 params 解密 blob → 校验 purpose/auth/presence → `op_handle` 与 `challenge` 同值（`:110-114`）→ 建 crypto op；AES 缺 nonce 时回传 `Nonce` 参数（`:130-150`） | `BeginResult{challenge, params, op_handle}` | InvalidKeyBlob -33、KeyRequiresUpgrade、IncompatiblePurpose -3、KeyUserNotAuthenticated -26、ConcurrentProofOfPresenceRequested |
| update | `ta/src/operation.rs:180-246` | 取已认证 operation；校验输入长度；AEAD 立即返回密文，签名类暂存输入返回空 | `Vec<u8>`（可空） | InvalidOperationHandle -28、InvalidInputLength -21、InvalidArgument -38 |
| finish | `ta/src/operation.rs:248-375` | `take_operation`（消费掉）；可选追加数据；按算法产出结果/验签 | `Vec<u8>` | InvalidOperationHandle -28、ProofOfPresenceRequired、VerificationFailed -30 |
| abort | `ta/src/operation.rs:377-383` | 清 presence 标记后 `take_operation` | 空 | InvalidOperationHandle -28 |
| deleteKey | `ta/src/lib.rs:1080-1107` | 只解析 blob 的 sdd 槽并删除；解析失败且无 legacy handler 时只记日志仍返回 Ok | 空 | 实际只有 C 侧 `NOT_OURS`(1) 或 `PARAM`(2) 先失败 |
| upgradeKey | `ta/src/keys.rs:704-800+` | 允许旧版本解密；逐项升级 OS/patch/vendor/boot patchlevel；遇未来版本报错；无条件重新加密 | 新 keyblob（C 侧再加 magic） | InvalidArgument -38、InvalidKeyBlob -33 |
| getKeyCharacteristics | `ta/src/lib.rs:1249-1265` | appId/appData 转为 hidden 参数后解密 blob，返回内部 characteristics | `Vec<KeyCharacteristics>` 逐条回调 | InvalidKeyBlob -33、InvalidArgument -38 |

语义被削弱的点（重写时必须明确是否保留）：
- `generateKey`/`importKey` 忽略调用方的 attestation key：`attestation_key: None` 硬编码（`capi.rs:364`、`:406`），AIDL 传来的 `AttestationKey` 被丢弃。
- `begin` 丢弃 `HardwareAuthToken`（`:446`）；`update` 的 auth/timestamp token 恒 None（`:481-482`）；`finish` 的 auth/timestamp/confirmation token 全 None（`:532-534`）。
- `updateAad` 在 C++ 层就返回 UNKNOWN_ERROR，未进 TA（`native/keymint_local.cpp:339-346`）。
- TA 的 RPC 实现全 `Unimplemented`（`keylens-km/src/lib.rs:149-176`），root-of-trust 类调用只能转发真 HAL。

## 4. 拦截层线格式

GOT 补丁（`native/keymint_hook.cpp`）：
- 手写 ELF64 动态段解析，遍历 `DT_JMPREL`/`DT_RELA`，只按符号名 `"AIBinder_transact"` 改写对应 GOT 槽，`mprotect` + `clear_cache`（`:167-242`）。
- 仅在目标进程（`basename == "keystore2"` 或主可执行空名）打补丁（`:244-256`）；入口先 `kl_km_new`、写状态、加载目标 uid、`dl_iterate_phdr` 再起 inotify watcher（`:408-444`）。
- 单槽方案：一个符号一个槽，且无「重复 hook 检测」；重复加载模块会二次改写同一槽（未确认运行时是否会发生）。

识别 KeyMint 调用（`:138-144`）需同时满足：`!g_forwarding`（转发保护，`:309-312` C++ 侧设置）、`in && *in`、`IsKeyMintProxy(binder)`。
`IsKeyMintProxy`（`:88-94`）：`AIBinder_getClass` 非空 → `AIBinder_Class_getDescriptor` → 与 `"android.hardware.security.keymint.IKeyMintDevice"`（`:52-53`）`strcmp == 0`，且该 binder 不在自有 binder 集合（`IsOurBinder`，`:82-85`）。

`Redirect` 重写 parcel header（`:120-136`）：
1. `AIBinder_prepareTransaction(local, &my_in)`：让**本地** Bn 对象写出它自己的 interface header（`:123`）。
2. `hdr = AParcel_getDataSize(my_in)`，`total = AParcel_getDataSize(*in)`（`:126-127`）。
3. `AParcel_appendFrom(from=*in, to=my_in, start=hdr, size=total-hdr)`：把原始 parcel 中 header 之后的参数区原样拷到 `my_in`（NDK 原型 `from, to, start, size`，`native/third_party/frameworks-native/libs/binder/ndk/include_ndk/android/binder_parcel.h:1222`）。
4. `g_real_transact(local, code, &my_in, out, flags)`；随后 `AParcel_delete(*in); *in = nullptr`（所有权转移，防止双重释放，`:132-134`）。
5. 失败回退：`prepareTransaction` 失败、`total < hdr` 或 `appendFrom != STATUS_OK` 时删 `my_in`，直接用**原始** parcel 调 `g_real_transact(local, ...)`（`:123-131`）。由于本地 Bn 的 descriptor 与原始 header 相同，生成的 `onTransact` 仍能解析（`native/out/aidl-gen/src/android/hardware/security/keymint/IKeyMintDevice.cpp:25-31`）。

interface header 字节结构（`prepareTransaction` 写出，`onTransact` 之前由 libbinder 消费）：
`string16 描述符`（int32 字节长度含结尾 NUL + UTF-16LE 码元 + 4 字节对齐填充），其后是否再跟 int32 strict-mode policy 由 libbinder 版本决定——本仓库只 vendored NDK 头，未逐字节验证，未确认。代码不解析该头，只用它的长度 `hdr`，因此**隐含假设**：原始 proxy 的 header 长度与本地 Bn 的 header 长度相等。二者不等（如 strict-mode policy 差异）时参数区会错位。

拦截的 method code：**没有任何 code 过滤或 if/else 分支**，该 descriptor 下所有 code 全部重定向（`keymint_hook.cpp:140-142`）；未知 code 由本地 Bn 返回 `STATUS_UNKNOWN_TRANSACTION`（`IKeyMintDevice.cpp:28`）。

| code | IKeyMintDevice（`IKeyMintDevice.h:60-77`） | code | IKeyMintOperation（`IKeyMintOperation.h:45-48`） |
|---|---|---|---|
| 0 | getHardwareInfo | 0 | updateAad |
| 1 | addRngEntropy | 1 | update |
| 2 | generateKey | 2 | finish |
| 3 | importKey | 3 | abort |
| 4 | importWrappedKey | | |
| 5 | upgradeKey | | |
| 6 | deleteKey | | |
| 7 | deleteAllKeys | | |
| 8 | destroyAttestationIds | | |
| 9 | begin | | |
| 10 | deviceLocked | | |
| 11 | earlyBootEnded | | |
| 12 | convertStorageKeyToEphemeral | | |
| 13 | getKeyCharacteristics | | |
| 14 | getRootOfTrustChallenge | | |
| 15 | getRootOfTrust | | |
| 16 | sendRootOfTrust | | |
| 17 | setAdditionalAttestationInfo | | |

- IKeyMintOperation 的 binder descriptor 不等于设备 descriptor，所以 **operation 调用不经过 Redirect**：begin 在本地创建 `KlOperation` 后，后续 code 0..3 直接 transact 到本地 Bn 对象（`native/keymint_local.cpp:567`、`:337-403`）。
- reply 写回：不二次拷贝，`g_real_transact(local, ...)` 把本地 Bn 的 reply 直接写进调用方 `out`；生成的 Bn 先写 status header（`AParcel_writeStatusHeader`）再写返回值（`IKeyMintDevice.cpp:35-40`），调用方 Bp 按同一顺序读。`flags` 原样透传（Bp 侧 `FLAG_CLEAR_BUF | FLAG_PRIVATE_LOCAL`，`IKeyMintDevice.cpp:388-397`）。
- 风险：`g_locals`/`g_local_binders` 以 proxy 指针为 key 且无死亡通知与上限（`:71-73`、`:96-118`），proxy 释放后指针可能被复用；转发路径每跳重入 `HookedTransact`，靠 `g_forwarding` 线程局部变量兜底（`:309-312`），非线程安全场景未确认。

## 5. AIDL 版本面

`native/out/aidl-gen/` 内容（存在，非空；`docs/v5/survey-native.md` 称其为空目录有误）：
- `include/` 90 个头、`src/` 30 个 `.cpp`；keymint 包内 25 个数据/接口头（Algorithm…TagType）+ 对应 `Bn*`/`Bp*`，另有 secureclock、sharedsecret 各一套。
- 由 V5（current）快照生成，命令见 `include/aidl/android/hardware/security/keymint/IKeyMintDevice.h:3`：`aidl.exe --lang=ndk --structured --stability=vintf --min_sdk_version=29 -I <keymint aidl> -I <secureclock aidl> -I <sharedsecret aidl> -o out/aidl-gen/src -h out/aidl-gen/include`（build-tools 36.0.0）。
- 方法数：IKeyMintDevice 18、IKeyMintOperation 4（`IKeyMintDevice.h:60-77`、`IKeyMintOperation.h:45-48`）。
- 生成码中**没有** `getInterfaceVersion`/`getInterfaceHash`（grep 无命中），NDK backend 不提供编译期版本常量。

源码中的版本面：
- `native/third_party/interfaces/security/keymint/aidl/Android.bp` 声明 `aidl_interface`，`frozen: true`、`stability: "vintf"`、`versions_with_info` 1..5、`min_sdk_version: "35"`；frozen 快照在 `aidl_api/android.hardware.security.keymint/{1..5,current}`，V1–V4 各 23 个 `.aidl`，V5 与 current 各 24 个（V5 新增 `MlDsaVariant.aidl`）。
- 版本差异只有**追加方法**，无删除/重排：V1 14 个（`aidl_api/.../1/.../IKeyMintDevice.aidl:38-51`）；V2 追加 `getRootOfTrustChallenge`/`getRootOfTrust`/`sendRootOfTrust`（`2/...:52-54`，共 17）；V4 追加 `setAdditionalAttestationInfo`（`4/...:58`，共 18）。transaction code 即声明顺序：V1 0–13、V2/V3 0–16、V4/V5 0–17。
- 拦截/适配层**没有任何 AIDL v1/v2/v3 分支**（`keymint_hook.cpp`、`keymint_local.cpp` 全无 version 判断）。唯一的版本分支在 TA：`destroy_attestation_ids` 前 `if self.aidl_version >= 500 { Unimplemented }`（`ta/src/lib.rs:904-912`）；`set_hal_version` 只接受 100/200/300/400/500（`ta/src/lib.rs:663-683`）。KeyLens 只调 `set_attestation_version(attest_version)`（`keylens-km/src/lib.rs:358`），而 attest_version 被限制为 100..=500 且 %100==0（`:227-248`）。

显式跳过/未实现（重写时要保留或明确改掉）：
- `KlOperation::updateAad` → 恒 `ErrorStatus(3)`（`keymint_local.cpp:339-346`）。
- 恒转发真 HAL、不在 TA 实现：`getHardwareInfo`（`:408-412`）、`importWrappedKey`（`:496-508`）、`deleteAllKeys`/`destroyAttestationIds`（`:541-551`）、`deviceLocked`/`earlyBootEnded`/`convertStorageKeyToEphemeral`（`:575-596`）、`getRootOfTrustChallenge`/`getRootOfTrust`/`sendRootOfTrust`（`:633-650`）、`setAdditionalAttestationInfo`（`:652-657`）。
- 条件转发：`generateKey` 在 `!IsTarget() || (user_auth && !attesting)` 时转发（`:441-446`）；`importKey` 在 `!IsTarget()` 时转发（`:469-473`）。

## 6. 重写建议

用 AIDL relay（生成 stub 替手写 parcel）所需输入：
- 接口定义：`native/third_party/interfaces/security/keymint/aidl/android/hardware/security/keymint/*.aidl`（24 个）+ 依赖包 `.../secureclock/aidl`（`TimeStampToken`）、`.../sharedsecret/aidl`；冻结版本用 `aidl_api/android.hardware.security.keymint/5`（或 `current`）。编译所用版本必须与目标机 keystore2 编译时所用版本一致（本仓库生成物即 V5，18 个方法）；**不要**为了兼容旧设备改编译旧版本，旧设备上少的方法靠运行时探测跳过（见下）。
- 编译器：`aidl.exe`（build-tools 36.0.0），必须 `--lang=ndk --structured --stability=vintf`，`-I` 同时给 keymint/secureclock/sharedsecret 三个 aidl 根；命令可直接复用 `IKeyMintDevice.h:3` 的逐字记录。
- 版本门禁点（保留 GOT 单槽方案时必须补）：
  1. 首次 transact 时用「探测 + 缓存」确定远端版本：V2 才有 code 14–16，V4 才有 code 17；不要在未探测前把 14–17 转发给 V1/V3（否则 keystore2 收到 UNKNOWN_TRANSACTION）。
  2. `destroyAttestationIds` 在 `aidl_version >= 500` 时 TA 语义是 Unimplemented（`ta/src/lib.rs:905-909`），转发路径必须与之保持一致。
  3. `deviceLocked` 在 V5 已标 deprecated（`BnKeyMintDevice.h:70`），保留转发但不要新增依赖。
  4. 未知 code 必须返回 `STATUS_UNKNOWN_TRANSACTION` 而不是崩溃或静默成功；`Redirect` 目前天然满足（本地 Bn 的默认返回）。
  5. binder 生命周期：stub 方案仍需以 proxy 指针为 key 缓存本地对象，必须加死亡通知（`AIBinder_DeathRecipient`）或按 `AIBinder` 强引用持有，避免 `g_locals` 悬挂（现状 `keymint_hook.cpp:71-73,96-118` 无清理）。
- stub 内必须复刻的语义：magic 前缀与 `is_ours` 分流（`kl_km_is_ours` 无 handle，全局 magic）、`ErrorStatus` 的 rc→错误码映射（`keymint_local.cpp:298-307`）、`ForwardingGuard` 防递归（`:309-312`）、begin 的 `challenge == op_handle`、`chars_` 以 keyblob 为 key 的缓存、`.kl-attest.log` 审计（`:314-335`）。
- 不再需要的部分：`Redirect` 的 header 拼接与 `AParcel_appendFrom`（生成的 `BnKeyMintDevice::onTransact` 自己消费 header）、手写 parcel 布局、`AParcel_getDataSize` 偏移假设。唯一还需要手写的是 GOT 补丁本身（`keymint_hook.cpp:167-242`）与 `dl_iterate_phdr` 过滤（`:244-256`）。
- 兼容风险：stub 生成的 descriptor 必须与 `"android.hardware.security.keymint.IKeyMintDevice"` 完全一致，否则 keystore2 的 `IsKeyMintProxy` 与 HAL 侧校验都会失效；`createKey` 类返回值含 binder（`BeginResult.operation`），relay 必须返回本地 stub 的 binder 而不是 proxy 的，否则后续 operation 调用会穿到真 HAL。
