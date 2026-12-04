# 可检测面与处置结论

这份文档回答一个问题：**装了 KeyLens 之后，一个检测方（Play Integrity / 风控 SDK / 白嫖检测）能看见什么，我们挡到哪一步，哪些是我们故意不挡的。**

写它的目的不是「教会检测」，而是让我们每次改伪装逻辑时知道边界在哪 —— 尤其是「为了让某项过检去改某个 prop」这种改法很容易在别处露馅。

## 结论先说

- 我们能保证的是**出证链路自洽**：keybox 链、RootOfTrust、身份字段、系统属性四处同源，`doctor` 23 项检查里 0 项 bad。
- 我们**不防**「有 root 的检测」：模块目录、注入库、进程参数对 root 用户完全可见。想防这一层只能靠隐藏模块（Zygisk 的 denylist / KernelSU 的 umount），那是管理器与框架的职责，不是本模块的。
- 我们**不修改**系统里本来就真实的值（vbmeta 摘要、厂商名、内核版本）。改这些会把「本来一致的两处」改得不一致，反而更容易被抓。

## 检测方能看到什么

| 观测面 | 应用沙箱内 | 需要 root | 我们的现状 |
|---|---|---|---|
| `getprop` / `SystemProperties` | 是（白名单之外大多可读） | — | 17 项伪装，真机 dump 与期望一致 |
| `Build.*` 静态字段 | 是 | — | 由身份指纹推导，`ro.build.flavor` 跟着改，避免 type drift |
| 证词证书链与扩展 | 是（应用自己出证） | — | 链到 Google 根，RootOfTrust 与身份同源 |
| `PackageManager` 的签名/包名 | 是 | — | 未改（Play 生态里改签名弊大于利） |
| `/proc/cmdline` | 视内核（本机可读） | — | 本机 cmdline 不含 `androidboot.vbmeta.*`，没有可交叉核对的摘要 |
| 模块目录 `/data/adb/modules/*` | 否 | 是 | 存在，名字是 `keylens` |
| keystore2 进程的映射库 | 否 | 是 | 注入后磁盘副本已删，只留 `/proc/<pid>/maps` 里的 `.kl-keylens.so` |
| 网络侧（Play 服务端） | — | — | 服务端只校验链与扩展，不校验本机文件 |

## 各层处置

### 1. 系统属性（`core/src/props.rs`）

17 项，都是 `ro.*` / `vendor.*` / `sys.*` 的真名，没有 `keylens.*` 之类自造前缀。期望值表与 TA 写进证词的 bootkey/boothash 同源（`seed` 派生），所以属性页看到的和出证用的不会打架。

两处刻意的选择：

- **厂商名默认不动**。Play 会拿证词里的 `manufacturer` 和系统自报的厂商对照，实测改过之后从 3/3 掉到只剩 BASIC。只有用户在身份里显式写 `PROP_MANUFACTURER=<厂商>` 才伪装（用于对齐 RKP 链里写死的厂商）。
- **`ro.build.flavor` 跟着身份指纹改**。`ro.build.type=user` 而 flavor 还留着 `-userdebug` 尾巴，是检测器最爱抓的 type drift。

### 2. 证词（`native/keymint_local.cpp` + `core/src/keys.rs`）

- 证书链来自 keybox，`RootOfTrust` 的 `verifiedBootState` / `deviceLocked` / `verifiedBootHash` 与上面那 17 项同源。
- `keybox 链` 检查会解析根 CN 与链接关系：非 Google 根直接报「STRONG 必红」。
- 软件 TA 的安全等级是 Software —— 这不是缺陷，而是这个方案的前提；真 TEE 出证我们不动。

### 3. 身份（`core/src/identity.rs` + `webui/src/presets.js`）

- `doctor` 的「指纹自洽」会做四件事：指纹必须六段式（`brand/product/device:release/build_id/incremental:type/tags`）、`type/tags` 必须是 `user`/`release-keys`、**补丁日期不能晚于构建日期**、随包目录里同指纹那条的派生字段（厂商/机型/OS 版本）不能与身份文件不一致。
- 第三条是实测抓到的真问题：仓库里 21 条预设原本都是「构建 2026-10-16 / 补丁 2026-11-05」，补丁比构建新 20 天。已全部改成构建月份的 05 号（`2026-10-05`），并在 core 单测里加了一条「目录每一条都必须自洽」，防止以后再写回去。

- 身份只认随包目录里的预设，不允许手改指纹（手改很容易拼出「补丁比构建新」这种自相矛盾）。
- `身份一致性` 检查会对比身份里的厂商与真机厂商，不一致时报 warn 并说明「检测方可交叉核对原生字段」。

### 4. 名单与路由（`core/src/targets.rs`）

- 按包名路由（不是 uid），GMS / Vending / GSF 三件套固定在名单里。
- 新装应用默认自动加入名单（可在名单页关掉自动同步）。

## 已知不一致（真机实测，2026-12-04）

`keylens-core doctor` 在 Sony XQ-DQ72 / Android 17 上跑出 25 项、0 bad、2 warn：

1. **属性**：1 项与期望不符。真机 dump 的 18 项里，除 `ro.boot.vbmeta.digest` 外全部匹配；这一项是 bootloader 写入的真值，与 seed 派生的期望值不同。
   - 处置：不追。把它强行改成 seed 派生值只会让「getprop 与 bootloader 记录」不一致，反而多一个把柄；现在的状态是「属性页说 1 项不符」这种可解释的差异。
2. **身份一致性**：身份是 Pixel 9 Pro / Google，真机是 Sony。
   - 处置：有意为之。全局身份换机型是这类模块的常规用法，Play 的 STRONG 只校验证词自洽，不做真机型号对照；真正做对照的是某些风控 SDK，那属于用户自己要权衡的取舍。

3. **证词标识 vs 身份**（本次修掉的一类）：`.kl-attest-ids` 是身份指纹的派生物，TA 直接读它。
   旧版本只在文件缺失时补写，历史身份留下的旧值会一直挂着 —— 实测出现过「证词说 caiman（Pixel 9 Pro）、
   身份文件说 frankel（Pixel 10）、属性说 XQ-DQ72 / Sony」三份互不相同的情况。
   - 处置：doctor 增「证词标识」一行比对 brand/device/product/manufacturer/model 与当前身份，不一致就 warn 并提示重存身份或重启；
     `identity-save` 每次都会重推派生物；随包的默认身份 `module/identity.prop` 也改成与构建日期自洽
     （补丁 2026-10-05 ≤ 构建 2026-10-16），并有单测盯着，避免开箱一条 warn。

## 如何复核

```
keylens-core doctor     # 25 项体检，看 bad/warn
keylens-core status     # 守护进程、注入、keystore2
keylens-core auth-token # 出证链路探针
```

WebUI 里「功能 → 设备身份」页能看到当前身份与推导出的字段；«keybox 与出证» 页能看链根、到期时间与吊销检查。

## 明确不做

- 为了绕检测去改 `/system`、`vendor` 分区的只读属性（会破坏 verity 或留下不可解释的差异）。
- 隐藏模块目录 / 注入痕迹：需要 Zygisk 或 KernelSU 的隐藏能力，属于框架层；本模块保持「装了什么就是什么」。
- 伪造 `hardware-backed` 声明：我们的证词本来就声明 Software 安全等级，谎报反而会被链校验抓到。
