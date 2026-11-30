# Duck Detector 对照（2026-11-28）

设备 XQ-DQ72 / Android 17。同一份检测器（`com.eltavine.duckdetector`，Build
`2026.11.28-40404dc16fc5`），两次完整扫描：

| | 卸载模块（基线，13:43） | 装模块 v5（22:56 / 23:03） |
|---|---|---|
| Overall | `[✖ DANGER]` | `[✖ DANGER]` |
| Danger | 5 | 3 |
| Warning | 6 | 8 |
| Ready | 20 | 20 |

结论：模块把 **Bootloader** 与 **System Properties** 两项危险降掉了；剩下的三项危险
（Mount / SELinux / TEE）都不是模块引入的。

## 逐项差异

* **Bootloader：DANGER → 不再命中。** 基线是 `ro.boot.verifiedbootstate=orange` +
  `Key attestation: Unavailable (Failed to generate key pair.)`；现在
  `verifiedbootstate=green`、`Key attestation: TEE (RootOfTrust availability: true.)`，
  `ro.boot.flash.locked=1`、`ro.boot.vbmeta.device_state=locked` 三源一致。
  值来自属性伪装 + 软件 TA 出的证词链（ROT 由 seed 派生，手机真实 ROT 是 orange，这里是有意伪装）。
* **System Properties：DANGER → WARNING。** 基线的 `Build.TYPE=userdebug` 与指纹尾部
  `user` 的 type drift 已消除（`Build.TYPE=user`、`ro.build.type=user`、
  `ro.build.tags=release-keys`、`ro.build.flavor=frankel_beta-user`）。这条里剩下的两个
  review 信号是 `persist.sys.usb.config=adb` 与 `service.adb.root=1`——都是「正在 adb root
  调试」这件事本身，不是模块留下的（关掉 adb 调试即消失）。

## 剩下的三项危险（与模块无关）

* **Mount**：`/apex/com.android.art/bin/dex2oat64 [f2fs; root=/adb/modules/zygisk_vector/bin/dex2oat64]`
  ——是 **zygisk_vector** 模块挂在 zygote_next 视图里的记录。报告里 `/data/adb` 对应用
  不可读（`Restricted`），没有出现任何 `keylens` 字样。
* **SELinux**：`service.adb.root=1` 与 `adbd -> adbroot binder: Allowed`、`shell -> su`
  这类 adb root 痕迹；KSU 专属 context（`u:r:ksu:s0`、`u:object_r:ksu_file:s0`）在两个
  检测器探针里都是 INVALID——这是 KSU 自己的策略面，不是本模块加的。
* **TEE**：`Headline: Attestation aligned; local probes need review`。证词链与信任路径
  对齐（Play 三绿、`verify-device` 的 selftest 都过），被点名的是
  `RKP map[3]=nubia, Build.MANUFACTURER_FOR_ATTESTATION=Sony: mismatched` —— 真机 RKP
  把厂商报成 nubia，而系统属性/构建常量报 Sony（这台机器本身的 ROM 与硬件标识不一致，
  模块没有改厂商）。另有 `Module hash: Unavailable (INFO_NOT_AVAILABLE)`：keystore2
  向 HAL 要 supplementary attestation info 时我们的 TA 返回 UNSUPPORTED。

## 模块自身的痕迹检查

* `keylens-core audit` → `{"ok":true,"checked":25,"summary":"没有可被其他应用读到的模块痕迹"}`。
* `/data/adb/keylens` 下所有目录 0700、文件 0600；`/data/misc/keystore/.kl-*` 与 keystore
  目录同属主同权限；没有任何 `keylens` 专属系统属性。
* 库文件注入后立即 `unlink`，`/proc/<keystore2>/maps` 只剩 `(deleted)` 映射。

## 可继续做的（需要产品决策）

1. **给 TA 补 `getSupplementaryAttestationInfo(MODULE_HASH)`**：让那条 `Unavailable`
   变成可用值（hash 由 seed 派生，与 bootkey/boothash 同一套伪装逻辑）。这样检测器的 TEE
   段会少一条「取不到」，但也会多出一条「模块哈希是多少」——值本身是假的，是否值得要看
   目标检测器怎么用。
2. **`persist.sys.usb.config` / adb root**：只在调试时需要，正常工作状态下关掉 adb 即可，
   模块不该去改它（改了反而妨碍调试）。
3. **zygisk_vector 的挂载暴露**：不属于本模块，动它风险高。

## 2026-11-30 复测（同一台机器、同一个检测器版本）

装模块状态下重跑一次，卡片级结果：

| 卡片 | 结论 | 与 11-28 的差别 |
|---|---|---|
| 挂载 | DANGER（1 个关键挂载信号） | 不变，仍是 zygisk_vector 的 dex2oat 挂载 |
| SELinux | DANGER（Enforcing with recognized privileged contexts） | 不变，adb root / KSU context |
| TEE | DANGER（Attestation 结果一致；本地探针仍需复核） | 不变，RKP 厂商不一致 |
| Zygisk | DANGER（System ptrace evidence detected） | 新增提示，但 keystore2 的 `TracerPid=0`、注入库映射只剩 `(deleted)`，见 `keylens-core audit` 的新增两项 |
| ADB 运行时 | WARNING | 不变，调试本身造成 |

模块侧本轮做的事：

* `audit` 增加 `tracer_pid` 与「未 unlink 的映射路径」两条检查，真机全绿
  （`checked=274 / issues=[] / tracer_pid=0`）。
* `KlDevice::setAdditionalAttestationInfo` 现在会把框架下发的 `MODULE_HASH` 存进软件 TA
  （新增 `kl_km_set_additional_attestation_info`）。本机还没观察到框架真的下发，所以
  `Module hash: Unavailable` 暂时不会消失；等它出现 `setAdditionalAttestationInfo:
  stored in software TA` 日志后，再复测这一条。
* 结论没变：Mount / SELinux / TEE / Zygisk 四项都不是本模块引入的，模块自身痕迹只剩
  `/data/adb/keylens`（0700/0600）与注入后的 `(deleted)` 映射。