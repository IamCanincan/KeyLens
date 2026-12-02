# KeyLens 与 PIF / TrickyStore / OMK 的能力对照

核对日期：2026-12-02（v5.0.0 工作树）。列为**能力**而不是「谁抄谁」：三者与本模块的目标不同，
有些能力是架构决定的（KeyLens 按 UID 把整条 KeyMint 请求路由到内嵌软件 TA，OMK 在
IKeystoreService 层逐方法拦截），照抄没有意义。本表只回答「同一件事，用户能用什么入口、做到什么程度」。

对照对象：PlayIntegrityFork（PIF 原仓库已不可用，以仍在维护的 PIFork 为准）、TrickyStore（闭源，
按其 README 与配置文件核对）、qwq233/OhMyKeymint 与 ITxiao6666 的第三方版（按其 README 与
`CONFIGURATION.md` 核对）。**不代表三方在同一设备上的 Play Integrity 实测**，也不把上游文档的
声明当作已验证结果。

## 1. 目标粒度与名单

| 能力 | PIFork | TrickyStore | OMK | KeyLens |
|---|---|---|---|---|
| 按应用指定「要拦」 | 不适用（进程级开关） | `target.txt`，支持 `?`/`!` 双模式 | `[packages]` + 每应用 `?`/`!` | `targets` + 名单页；固定目标（GMS/Vending/GSF/supervision/DuckDetector）每轮补回 |
| 按应用指定「不拦」（排除） | 不适用 | `!` 前缀 | `!` 前缀 | `deny-apps`（`home/deny`），层级 **排除 > 固定目标 > 自动同步**；全部排除时快照只留 root |
| 新装应用自动纳入 | 不适用 | 需手工 | 有 | `autosync`，可关（`autosync mode=off`） |
| 按应用独立 keybox | 不适用 | 不适用 | 不适用 | `keybox-bind`（每 uid 一行） |
| 多用户 | 不适用 | 有 | 有 | 有（名单按 UID 展开副用户） |
| isolated 进程 | 不适用 | 不适用 | 按 PID 查宿主 | 按 `/proc/<pid>/cmdline` 包名反查，默认 `by-package`，读不到即拒 |
| 导入现有 TrickyStore 配置 | 不适用 | — | 不适用 | `import-ts`：一次性读 `target.txt` 与 `keybox.xml`，**只拷贝不共用路径** |

## 2. 身份与属性

| 能力 | PIFork | TrickyStore | OMK | KeyLens |
|---|---|---|---|---|
| 整机机型/属性伪装 | 有（`*.prop`） | 不做（只动证词） | 有（TOML） | 只填指纹 + 安全补丁，机型/品牌/构建号/补丁级别全部推导；伪装固定作用于 GMS（DroidGuard）与 Play 商店两个进程，不铺整机属性 |
| 按应用身份覆盖 | 不做 | 不做 | 有（每应用配置） | **不做**（2026-12-02 删除 `profile`；按应用 keybox 保留） |
| 指纹数据自动更新 | 云端清单 + 任务 | 不做 | 不做 | `identity-refresh` + `IDENTITY_REFRESH_URL/DAYS`，设备上每日检查，只写指纹与安全补丁 |
| 商店指纹（只改商店进程） | `spoofVendingFinger` | 不做 | 不做 | 固定行为：vending 进程换 `Build.*`；不提供开关 |
| 商店 SDK 版本 | `spoofVendingSdk`（32） | 不做 | 不做 | **不做**（2026-12-02 删除） |
| 签名伪装 | `spoofSignature` | 不做 | 不做 | **不做**（2026-12-02 删除 `sig_spoof`，见 HANDOFF §29） |
| `spoofProvider` | 有 | 不做 | 不做 | **按设计不做**：它让 DroidGuard 拿不到证书链，与本模块「用真 keybox 链过 STRONG」的路线冲突（§11.2） |
| 作用域开关 | 不适用 | 不适用 | 不适用 | **不做**（固定 GMS unstable + vending 两个包） |

## 3. 证词、密钥与生命周期

| 能力 | PIFork | TrickyStore | OMK | KeyLens |
|---|---|---|---|---|
| 硬件证词 patch 模式 | 不做 | 有（`?`/`!` 之外的拦截面） | 有（逐方法） | **不做**：只接 keystore2、只做证书生成；这是与 TS 最大的路线差异，不打算补 |
| RootOfTrust 来源 | 不适用 | 固定/可配置 | `auto/random/显式` | `boot-source keybox|system|seed`（默认 keybox 扩展，否则本机真实 vbmeta，再否则种子派生） |
| 模块哈希进证词 | 不适用 | 不做 | 有 | 有（`MODULE_HASH` 分支，`native/keymint_local.cpp:1005-1029`） |
| 锁屏 / 早启语义 | 不适用 | 有 | 有 | 有：`earlyBootEnded` 后 `EARLY_BOOT_ONLY` 一律失败，`deviceLocked` 记日志转发 |
| 认证绑定密钥（authToken） | 不适用 | 不适用 | 不适用 | `auth-token mode=strict|relaxed`；strict 转发真 TEE |
| 删全部密钥 | 不适用 | 不适用 | 有 | 转发真 HAL 并清软件侧授权缓存 |
| 换 keybox 后旧链 | 不适用 | 不做 | 默认删绑定密钥 | `keys list/dump/set` 用当前 keybox **重签同公钥**，并备份到 `home/keys-backup/<uid>/<alias>/` |
| keybox 池与自动换箱 | 不适用 | 单文件 | 单文件 | `keybox-pool/use/next/verify/prune/fetch/sources/revoke-check` |

## 4. 交付与工程

| 能力 | PIFork | TrickyStore | OMK | KeyLens |
|---|---|---|---|---|
| 模块自更新通道 | 有 | 有 | 有 | 有但**未发 v5**：根 `update.json` 仍是 v3.0.7（这是准确的，GitHub 上最新 release 就是 v3.0.7）；`check-release.mjs` 防止通道指向没构建过的版本 |
| 挂载 / zygisk 痕迹隐藏 | 不做 | 不做 | 不做 | 只做到 `FORCE_DENYLIST_UNMOUNT`；更深的隐藏属 KSU/Magisk 职责 |
| 32 位支持 | 有 | 有 | 有 | 只发 arm64-v8a |
| 常驻 socket / 逐操作拦截开关 | 不适用 | 不适用 | 有（`[intercept]` 十项） | 不做：拦截层是 UID 路由，不是方法级开关；WebUI + CLI 已覆盖需要的能力 |
| Action 按钮脚本 | 不做 | 不做 | 有 | 不做：装机/换箱/重签都在 WebUI 或 `keylens-core` 里，管理器里的 Action 只留提示 |

## 5. 仍然缺的

1. **真机对照**：同设备、同身份、同 keybox 下三方判定结果的横向实测，目前只有 KeyLens 自己的
   `pi-play` 3/3 记录（XQ-DQ72 / Android 17）。
2. **硬件证词 patch**：与 TrickyStore 的核心差异，属路线选择，不计划补。
3. **keybox 供应**：唯一可用的 Google 根叶证书 2026-12-04 到期，successor 未知。这不是功能问题，
   但会直接决定 STRONG 还能维持多久（见 HANDOFF §8）。

（按应用 patchlevel 曾于 2026-12-02 补上：`profile` 写补丁键 → core 摊平成 `.kl-uid-patch` →
hook 按 uid 在出证前推给 TA。当晚随 `profile` 一起删除入口，`.kl-uid-patch` 只剩全局 `default`
行，native 的查表机制保留（HANDOFF §28.8、§29）。）

## 对照来源

- [OMK README](https://github.com/qwq233/OhMyKeymint/blob/master/README.md)
- [OMK 配置指南](https://github.com/qwq233/OhMyKeymint/blob/master/docs/CONFIGURATION.md)
- [ITxiao6666 版 README](https://github.com/ITxiao6666/OhMyKeymint/blob/v1.4.6-274-a6afaa5/README.md)
- [PIFork README](https://github.com/osm0sis/PlayIntegrityFork/blob/main/README.md)
- [PIFork 配置模板](https://github.com/osm0sis/PlayIntegrityFork/blob/main/module/example.pif.prop)

以上按访问当天的分支内容核对，不作为固定 release 的行为保证。
