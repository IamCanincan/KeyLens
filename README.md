# KeyLens

> **存档说明（2026-12-03）**：这个版本（v5.0.0）到此冻结，不再继续开发。
> 代码、文档、构建链与真机验证都留在仓库里，tag `archive-v5.0.0` 对应这一版；
> 后续方向调整为「给密钥模块做插件」，不在这个仓库里继续迭代主模块。

[![Build CI Module](https://github.com/IamCanincan/KeyLens/actions/workflows/build_ci.yml/badge.svg)](https://github.com/IamCanincan/KeyLens/actions/workflows/build_ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/IamCanincan/KeyLens?label=release&color=green)](https://github.com/IamCanincan/KeyLens/releases/latest)
[![License](https://img.shields.io/github/license/IamCanincan/KeyLens?color=green)](LICENSE)

> 自托管的软件 KeyMint：按 UID 把选中的应用路由到模块内的参考 KeyMint TA，用你自己的 keybox 签出完整证词链；其他调用原样交给真 TEE。

KeyLens 不再依赖 Tricky Store / TEE Simulator / OhMyKeymint。它把 AOSP 的 `kmr-ta` 嵌进 keystore2 进程，只接管目标名单里的调用者（含 Android isolated 进程 90000–99999），名单外的一切走真硬件。

## 工作方式

- 开机由 `service.sh` 把 `libkeylens.so` 同步到 keystore2 的私有目录，ptrace 注入后在 `AIBinder_transact` 上打 GOT 补丁。
- 目标 UID 的 KeyMint 请求走进程内软件 TA；`generateKey` / `importKey` / `begin/update/finish` / `deleteKey` / `upgradeKey` 由 TA 处理，其余原样转发。
- 每次安装生成随机种子，KEK/KAK、keyblob magic 都从种子派生；设备之间不共享任何密钥材料。
- keybox、目标名单、HAL 信息都由 inotify 事件驱动重载，空闲时没有轮询。

## 架构

v5 把命令层整个收进一个常驻核心里，运行时只剩一棵树：

```
module/            运行时（唯一一棵树，就是刷进去的东西）
  bin/keylens-core     Rust 核心：32 条命令 + 开机编排 + 路由判定
  bin/keylens-inject   ptrace 注入器
  bin/keylens-watch    servicemanager / 包变更常驻
  lib/ zygisk/ webroot/
core/              Rust 核心源码（零依赖、musl 静态）
native/            注入器、参考 KeyMint TA（keylens-km）、身份模块
webui/             界面源码（原生 JS + MD3 Expressive，esbuild 打成单文件 webroot/index.html）
schema/paths.json  所有路径与状态键的唯一源（生成 Rust 常量与 C 头）
tools/build.sh     唯一构建入口（WSL）
```

- 界面 → `bin/keylens-core <命令> k=v` → 单行 JSON `{"ok":true,"api":5,…}`；失败时用 `error.code` 与退出码区分「业务失败（0，看 JSON）/ 运行时错（1）/ 参数错（2）/ 未知或未实现（3）」。
- 路径、属主、SEAndroid 标签只在 `schema/paths.json` 写一次，`tools/gen.mjs` 生成 Rust 常量与 C 头；写盘统一走 `write_atomic`（chown 在 rename 之前），把「先 chown 再 mv 会丢 inotify」的老坑封死。
- 开机只做两件事：`post-fs-data.sh` 调 `keylens-core boot early`（种子、身份属性），`service.sh` 等开机完成后调 `boot late`（HAL/IDS/keybox/名单/同步 lib/注入），然后守着 `keylens-watch`。
- 界面直接吃契约：`webui/src/api.js` 解析 JSON 信封并校验 `api` 版本，页面按 `contract` 里的命令表渲染；`cargo test` 里的跨层闸门会核对「界面调用的每个命令都在注册表里、`API_EXPECTED` 等于契约版本」。

## 功能

- **目标名单**：第三方/系统应用两档，整份列表可搜；行只认勾选框；新装第三方应用自动纳入，可关。名单之外还可以「排除」：被排除的应用强制走真 TEE，优先于固定目标与自动同步（排除 GMS/Vending 会失去三绿，界面上有提示）。
- **身份**：只填两样——指纹与安全补丁。厂商、机型、各级补丁与首次 API（`DEVICE_INITIAL_SDK_INT`）由随包指纹目录的同一条目自动补进配置；Google 机型指纹目录每日在设备上检查一次，有更新自动套用。伪装范围固定在 GMS（DroidGuard）与 Play 商店两个进程，不铺系统属性。 需要时还能按应用覆盖：只给一个应用换机型、指纹或补丁级别（写在 profiles/<包名>.prop），证词仍是全局身份。
- **配置档案**：把「一份 keybox + 一套指纹与补丁」存成一份档，换机器或换机型时点一下整体切换；也可以指派给单个应用（那只应用单独用这份箱子与身份）。档案只存在本机，可导出成一段 JSON 抄到别的机器再导入。
- **迁移**：从 TrickyStore 过来时用 `import-ts` 一次性导入它的 `target.txt` 与 `keybox.xml`（只拷贝、不共用路径，导入的 keybox 落在池里，切不切换由你决定）。
- **证词启动状态**：RootOfTrust 的来源四档可选——跟随生效 keybox 的扩展、跟随本机真实 vbmeta、由安装种子派生，或手动填 vbmeta 摘要/公钥、verified boot 状态与设备锁定。改动写进 `.kl-rot`，hook 检测到文件变化会重开 TA，下一次出证即生效，不用重启 keystore2。
- **证词保真**：证词记录版本跟随设备声明的 KeyMint HAL 版本；写入 brand/device/product/manufacturer/model 与真机序列号/IMEI；身份保存后即时生效，不用重启。
- **keybox**：多份池、选中编辑、启停与热换；导入支持直接贴 XML 或从文件选择（同内容不会重复）。成功启用的选择跨重启保留，过期或文件丢失时自动选池内到期最晚的一份；导入时先过校验，根不是 Google / 链断 / 已过期的箱子只入池、不启用（不会顶掉正在生效的那份）；首页会盯有效期与证书链。
- **自动维护**：管家每 6 小时清一次过期箱子、对照吊销名单、再重新选箱——换箱后自动重启 GMS/Vending 并重签目标应用的旧链。池里放一份长期有效的 Google 根 keybox，到期会自己接上，不用手动维护。
- **排障**：首页只显示模块运行状态和需要处理的问题，详情见日志。命令行 `doctor` 与 `pi` 留给验收与排障；`pi` 是本地预检，不是 Google 判定。
- **单入口 WebUI**：所有命令都只在 WebUI 里出现；命令层契约与界面由自检闸门双向核对。

## 安装

1. 在 KernelSU / APatch / Magisk（需要 Zygisk）里刷入模块并重启。
2. 打开 WebUI，进入 **功能 → keybox 与出证 → 导入 keybox**。XML、设备路径或 HTTPS 链接任选一种。按应用绑定和维护选项位于「高级维护」。
3. 在 **应用名单** 里勾选需要软件证明的应用；默认已含 GMS、Play 商店、GSF 等。
4. 回到 **主页**确认模块已加载；如果有提示，按提示处理。需要验证实际完整性结果时，用 Play 商店的完整性检查。

要求：Android 12+、arm64。`su` 下运行，模块目录 `/data/adb/modules/keylens`，状态文件在 `/data/misc/keystore/.kl-*`。

## 构建

```sh
# 整体打包（自动进 WSL）：schema → core（含单测与契约对拍）→ WebUI → 原生层
# （有 NDK 就重编，KL_SKIP_NATIVE=1 沿用现有产物）→ 组装 → 自检 → ZIP
wsl -d Debian --cd '<repo>' -- sh tools/build.sh

# 默认仅打包。dist/update.candidate.json 是候选清单，仓库根目录的清单只在正式发版后更新。
powershell -File tools/release.ps1
# 显式热更新并验收
powershell -File tools/release.ps1 -Install
powershell -File tools/release.ps1 -Install -ThreeGreen

发版（需要 gh 已登录或有 GH_TOKEN，且能 push）：

```powershell
powershell -File tools/publish-release.ps1 -DryRun   # 先看它会做什么
$env:GH_TOKEN = 'ghp_...'
powershell -File tools/publish-release.ps1           # 构建 -> gh release -> 推进 update.json
```

`tools/build.sh` 只写 `dist/update.json`（候选）；根 `update.json` 是线上渠道，只有 `publish-release.ps1`（或手工 `node tools/make-update-json.mjs --write-root`）才会推进它。

# 单独调原生层（在 WSL 里跑）
sh tools/build-native.sh          # 或 --only km|hook|inject|watch|identity|selftest

# 一次性拉真机上的两份「NDK 没有」的库到 native/out/device-libs（可重复执行）
sh tools/pull-device-libs.sh

# 真机：adb root 直装 dist/module。整机重启需显式传 -Reboot。
powershell -File tools/install-device.ps1

# 装完验收（文件权限 / 契约 / 注入 / 体检 / keybox 链 / 判定就绪 / HAL 门禁 / 健壮性，共 26 项）
powershell -File tools/verify-device.ps1

# 不打开 Play，只检查模块能看到的本地前置条件
adb shell /data/adb/modules/keylens/bin/keylens-core pi

# 换 keybox：从电脑推一份进去并立即生效（不用在界面里贴 base64）
powershell -File tools/keybox-import.ps1 -File C:\path\keybox.xml

# 判定验收（推荐，走 Play 商店自带的检查，需要先解锁）
node tools/pi-play.mjs

# 备选：SPIC 检查器（锁屏也能跑，但侧载包拿不到 appRecognitionVerdict）
powershell -File tools/three-green.ps1 -NoUnlock -TapRequest
```

`pi-play.mjs` 自动走 Play 商店的「头像 → 设置 → 常规 → 开发者选项 → 检查完整性」，
读到 `Labels: [...]` 就打印 `play: 3/3 [BASIC DEVICE STRONG]`，并把界面树与截图存到
`dist/pi-play.xml` / `dist/pi-play.png`。2026-11-28 真机实测三项全过。

`three-green.ps1` 会一直等解锁（默认 10 分钟），然后用 `resolve-activity` 找到检查器组件启动，
轮询 `uiautomator dump` 直到 `MEETS_BASIC/DEVICE/STRONG_INTEGRITY` 三行都出现，
把 UI 树存到 `dist/three-green.xml` 作为证据。设备没有解锁时它只会失败退出，不会瞎点。

产物在 `dist/`：`module/`（解包后的树）、`KeyLens-vX.Y.Z.zip`、`sha256sum.txt`、`update.candidate.json`。构建末尾会跑结构校验、AArch64 ELF 断言、`webui-build --check`、`ui-style-check`（JS 用到的类名都有样式）、`ui-render`（73 项页面渲染）、`check-release.mjs`（模块版本与更新通道不自相矛盾）、`check-uninstall.mjs`（schema 里的 keystore 运行期文件必须都由 `module/uninstall.sh` 清掉）、`check-revoke.sh`（吊销隔离）、`check-robust.sh`（坏输入下不许 panic）、`check-km-tests.sh`（TA 单测交叉编译）。本机若装了 Chrome 系浏览器，可以再跑 `node tools/ui-layout-check.mjs --shot --dark` 用无头浏览器真排版一遍（横向溢出、导航位置、点击目标、最小字号、对比度），截图落在 `build/shots/`。

原生层只有两处无法在纯 CI 里复现：`keylens-watch` 需要真机的 `libbinder_ndk.so`（NDK 的 stub 不导出 `AServiceManager_registerForServiceNotifications`），`keylens-km-selftest` 需要 aarch64 的 `libcrypto.so`。跑一次 `sh tools/pull-device-libs.sh` 把它们放进 `native/out/device-libs/` 后，`tools/build-native.sh` 会自动使用，缺任一份就明确跳过对应产物。

## 已知边界

- 只接 keystore2（Android 12+），不含 Android 10/11 的旧 keystore 路径。
- 只有证书生成模式，没有「重签真机硬件证词」的 patch 模式。
- 单一全局身份：指纹 + 安全补丁两项，其余字段推导；按应用覆盖只改该应用进程看到的机型/属性，证词仍是全局身份；不提供身份作用域。
- 换 keybox 后，旧应用已存的证书链不会自动重签；`doctor` 的「旧链」行会点名这类应用，重建其密钥即可。
- 判定的持续性取决于 keybox：池里必须有一份长期有效的 Google 根 keybox。只有自制根时会退到
  BASIC（模块会照常自动选箱、清过期项，但救不回 STRONG）。
- 证词的 verified boot key/hash 优先取 keybox 叶证书里的 attestation 扩展（签发方当时的真机取值），
  没有该扩展时回落本机种子派生；module hash 仍由种子派生，未从真 TEE 采集。

## 文档

- `docs/v5/ARCH.md`：v5 架构定稿（单树、契约、路由、构建、阶段）。
- `docs/v5/HANDOFF.md`：**接手指南**（当前状态、构建/装机/验收命令、坑、待办）。
- `docs/v5/survey-native.md`：重构前的原生层盘点（其余盘点已归档到 `docs/v5/archive/`）。
- `docs/HANDOFF.md`：v3/v4 时期的施工记录，单树收口后不再更新（保留备查）。
- `docs/OMK-PIF-GAP.md`：与 OMK + PIF 的功能差距及后续优先级。
- `docs/DETECTION-SURFACE.md`：检测方能看见什么、我们挡到哪一步、哪些是故意不挡的。
- `docs/COMPAT-MATRIX.md`：真机兼容性矩阵与采集方式（`node tools/collect-report.mjs`）。
- `CHANGELOG.md`：逐版变更。
- `tests/fixtures/`：真机采下来的 core JSON 夹具，供界面渲染自检与回归对比。

## License

见 `LICENSE`。第三方组件与许可见 `THIRD_PARTY_NOTICES.md`。
