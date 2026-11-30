# KeyLens 与 OMK + PIF 的差距

核对日期：2026-11-28。KeyLens 指当前工作树的 v4 自托管实现；PIF 原仓库已不可用，
本次以仍可获取的 PlayIntegrityFork 为对照。以下是代码/公开配置对照，
不代表三者在同一设备上的 Play Integrity 判定实测，也不将上游文档声明视为已验证结果。

## ITxiao6666 版 OMK

`ITxiao6666/OhMyKeymint` 自述是基于 `qwq233/OhMyKeymint` 修改的第三方版本。2026-11-28 查询 GitHub 时，仓库有 915 个 star，11 月 26 日发布的最新版 `v1.4.6-274-a6afaa5` 的 ZIP 有 9,838 次下载。活跃用户数未知。

- 双方都标注 Android 12+。该版本 README 列出了多用户应用配置、每应用独立设置和运行状态诊断。KeyLens 已有应用目标列表、日志页与按应用 profile（`profiles/<包名>.prop`，见 `docs/v5/HANDOFF.md`）；多用户隔离仍待补。
- 该版本发布记录提到 `KEY_ID` 范围与原版 keystore2 对齐、WebUI 交互改进，以及在日志中区分 StrongBox HAL 缺失和配置禁用。KeyLens 可优先验证原生兼容性、诊断能否解释失败原因，以及 v4 安装包能否稳定交付。
- 该版本 README 已列出 Pixel PIF 配置。与独立 PIFork 的功能重叠程度仍待逐项核对。

来源见[固定版本 README](https://github.com/ITxiao6666/OhMyKeymint/blob/v1.4.6-274-a6afaa5/README.md)、[发布记录](https://github.com/ITxiao6666/OhMyKeymint/releases)和[版本资产数据](https://api.github.com/repos/ITxiao6666/OhMyKeymint/releases/tags/v1.4.6-274-a6afaa5)。

## 先补什么

| 优先级 | 缺口与代码证据 | 下一步及验收 |
|---|---|---|
| P0 | 隔离进程范围过宽：`native/keymint_local.cpp` 的 `IsTarget()` 将 appId 90000–99999 全部放行，未确认宿主是否在名单；SDK sandbox/PCC 只有 UID 算术映射。OMK 文档描述了按 PID/UID 查宿主，并应用 scoop/deny 与授权检查。 | 建立可核验的宿主映射；覆盖名单内外宿主、映射失败、多用户、PID 复用、grant 与隔离进程重启。不能只依靠 UID 落在某个区间。 |
| P0 | 认证与生命周期未闭环：`begin()` 对软件 keyblob 调用 FFI 时未传 `authToken`；`deviceLocked()`、`earlyBootEnded()`、`deleteAllKeys()` 等仍转发真实设备。`generateKey()` 对部分认证密钥回真 TEE，只能覆盖部分路径。 | 逐项明确软件 TA 与真实设备的状态归属，再验证认证密钥、锁屏/解锁、操作中途重载、删密钥、keystore2 重启后的行为。 |
| P1 | 旧 keybox 绑定密钥：目前有「旧链」提醒，但没有 OMK 文档中的按旧 keybox 身份回收客户端密钥策略。 | 先增加可预览的关联诊断；删除/作废涉及应用已有数据，不能直接默认执行。 |
| P1 | 启动度量来源：KeyLens 的 `bootkey` / `boothash` / module hash 主要从安装种子派生；OMK 配置提供 auto/random/显式值，并描述了从系统来源解析的顺序。 | 标明每项值的来源与采集失败原因；补真实设备采集与证词/属性一致性验收。 |
| P1 | PIF 高级控制不齐：KeyLens 有 `spoofBuild`、`spoofProps`、`spoofVendingBuild`；PIFork 另有 `spoofProvider`、`spoofSignature`、`spoofVendingFinger`、`spoofVendingSdk`。后两者与当前整组 vending Build 开关并不等价。 | `spoofSignature` 已实现并上机验证（在 `BpBinder::transact` 上 inline hook，改写 PackageInfo 回包里的证书，见 `docs/v5/HANDOFF.md` §11.1）；`spoofProvider` 按设计不做——PIF 的做法是让 DroidGuard 拿不到证书链，与本模块用真 keybox 链过 STRONG 的路线冲突（§11.2）。`spoofVendingFinger`/`spoofVendingSdk` 仍需按具体兼容问题逐项验证，不要默认启用。 |
| P1 | 指纹/机型数据来源：PIF 用云端清单自动更新，KeyLens 原来只能手改 `identity.prop`，补丁级别会越放越旧。 | 已补 `identity-refresh` + `IDENTITY_REFRESH_URL`/`IDENTITY_REFRESH_DAYS` + 管家轮询 + WebUI 卡片，缓存/降级/校验都过真机（`docs/v5/HANDOFF.md` §12）。剩余的是清单本身由谁维护——模块只负责拉取与校验，不代管内容。 |
| P1 | 发布链仍混合 v3/v4：CI 已覆盖 `native/**` 并验证 v4 WebUI 构建和脚本语法。v4 ZIP 已在本地打包，CI 仍缺少原生交叉编译和 ZIP 产物；`update.json` 仍指向 v3.0.7。 | 将 v4 原生构建、WebUI、测试与打包接入同一发布闸门，再更新发布通道。 |

## 本轮已修

- WebUI 成功导入/启用的 keybox 写入池内 `selected`；开机优先采用该项，过期或文件缺失时回落到自动选择。兼容没有 `selected` 的旧池。
- 首次启用被拒绝时移除候选文件；存在旧 active 时恢复旧文件；失败不会改写开机选择。
- 开机与 WebUI 共用临时 inode + rename 发布，避免 inotify 读取复制中的 XML；复制失败保留原文件。
- 清单拒绝越出池目录的文件名；复制与清单写入错误返回失败。

这些修复覆盖模块/WebUI 路径。`tools/install-keybox.cjs` 的旧 adb 直写流程没有接入
hook 确认与 `selected` 提交，仍是后续待收敛路径。

## 本项目的其他边界

KeyLens 当前缺少硬件证词 patch 模式；按应用 profile 已补（`profiles/<包名>.prop`）。
ITxiao6666 版 README 明确列出了
每应用独立设置，硬件证词 patch 的覆盖范围仍待核对。qwq233 版 README 要求 Android 13+，
ITxiao6666 版和 KeyLens 都声明 Android 12+，实际兼容性仍需真机验证。当前主要缺少同设备、同身份、同 keybox、
同应用请求的对照，不能用“链自检通过”推导服务器一定返回 DEVICE 或 STRONG。

## 对照来源

- [OMK README](https://github.com/qwq233/OhMyKeymint/blob/master/README.md)
- [OMK 配置指南](https://github.com/qwq233/OhMyKeymint/blob/master/docs/CONFIGURATION.md)
- [PIFork README](https://github.com/osm0sis/PlayIntegrityFork/blob/main/README.md)
- [PIFork 配置模板](https://github.com/osm0sis/PlayIntegrityFork/blob/main/module/example.pif.prop)

以上按访问当天的分支内容核对，不作为固定 release 的行为保证。
