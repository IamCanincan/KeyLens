# KeyLens v5 交接说明（2026-11-29）

给下一个接手的 agent。目标：读完这一页就能继续干活，不用翻会话记录。

---

## 1. 项目是什么

KeyLens 是一个 Android KernelSU / Magisk 模块：**自托管的软件 KeyMint**。它把选中的应用
（默认 GMS / Vending / GSF 等）的密钥认证请求路由到模块内的参考 KeyMint TA，用用户自己的
keybox 签出完整证明链；其余请求原样交给真 TEE。目的是让 Play Integrity 在
userdebug / 第三方 ROM 上拿到 **BASIC + DEVICE + STRONG 三绿**。

本地开发版本 **v5.0.0**（versionCode 2026112800）保存在 `codex/local-unreleased-2026-11-29`。
公开的 `origin/main`、Release 和更新清单以 **v3.0.7** 为准。下文的真机记录是此前对 v5 的实测。
当前设备提供电脑网络热点，真机装机和验收前需考虑连接是否会中断。

## 2. 现在的真实状态（别怀疑，都实测过）

- 真机 **XQ-DQ72 / Android 17 (SDK 37) / arm64**，`adb root` 可用（设备上没有 `su`）。
- 模块已安装：`/data/adb/modules/keylens`，keystore2 已注入、库文件注入后已 unlink
  （`/proc/<pid>/maps` 里是 `… .kl-keylens.so (deleted)`），`status.lib_state=loaded`。
- **Play Integrity 三绿**：`node tools/pi-play.mjs --wait 40` →
  `play: 3/3 [BASIC DEVICE STRONG]`（需要手机解锁）。
- `tools/verify-device.ps1` → `total=27 fail=0 warn=4`（warn 是 keybox 5 天到期、旧链、
  身份 Pixel 10 vs 真机 Sony）。
- `doctor` = 22 项 `bad=0 warn=3`；`cargo test` 69 项；`tools/ui-render.mjs` 35 项。
- 命令延迟（2026-11-30 复测、同机、每项 3 次取最快）：`status` 103–136ms、`doctor` 127–130ms、
  `targets` 22–40ms、`keybox-pool` 22–38ms、`pi` 47–52ms、`keybox-verify` 30ms、`env` 34ms、
  `audit` 76ms、`attest-log` 22ms；`boot late` 约 320ms。这些是**冷进程**数字——每条命令都是
  一次 fork+exec，`/proc` 扫描和 `getprop` 全表的固定成本就占了大头（进程内缓存只在同一条命令
  里生效）。真要再压，得先量出 status/doctor 里哪一段最贵，别凭感觉改。

## 3. 目录结构（单树）

```
module/      运行时树：module.prop、post-fs-data.sh、service.sh、webui.sh、customize.sh、
             uninstall.sh、sepolicy.rule、identity.prop、bin/（keylens-core、inject、watch、
             selftest）、lib/libkeylens.so、webroot/index.html（构建产物）
core/        Rust 唯一命令实现（bin = keylens-core），零依赖
native/      TA 与注入层：keylens-km/（Rust TA）、keymint_hook.cpp、keymint_local.cpp、
             inject.cpp、keylens-watch.cpp、keylens-identity/、third_party/keymint/（AOSP 参考 TA）
webui/       MD3 界面源码（app/api/ui/screens…），构建成单文件 index.html
schema/      paths.json：所有运行时路径的唯一来源
tools/       构建/装机/验收脚本（见 §6）
tests/       只剩 fixtures/（真机 JSON 夹具），供 u-render 用
docs/v5/     ARCH.md（决策与现状）、PI-DEBUG.md（三绿根因）、DUCK-COMPARE.md、
             RELAY-PLAN.md、survey-*.md
```

## 4. 关键机制

- **路径唯一来源**：`schema/paths.json` → `node tools/gen.mjs` 生成
  `core/src/gen/paths.rs` 与 `native/keylens-km/include/keylens_paths.h`。改路径只改 json，
  `gen --check` 会在构建里校验。
- **命令契约**：`keylens-core <命令> k=v …`，输出单个 JSON：
  成功 `{"ok":true,"api":5,"version":"5.0.0","data":{…}}`；
  失败 `{"ok":false,…,"error":{"code":"E_…","message":"…"}}`。
  退出码 0 成功 / 1 运行时 / 2 参数 / 3 未知或未实现。共 **42 条命令**，注册表在
  `core/src/registry.rs`（`contract` 命令输出全表，界面按它做契约对拍）。
- **开机**：`post-fs-data.sh` → `core boot early`（种子、属性）；`service.sh` 等
  `sys.boot_completed` → `core boot late`（HAL/IDENT/选箱/名单/同步库/注入），再起
  `keylens-watch` 与六小时一轮的管家（prune 过期池项、吊销检查、重跑 boot late）。
- **拦截**：ptrace 注入 libkeylens.so，GOT 补 `AIBinder_transact` +
  `AServiceManager_getService` + `AServiceManager_waitForService`；目标 UID 走本地
  `KlDevice : BnKeyMintDevice`（类型化 relay），其余转发真 HAL；认不出的方法回落真 HAL。
  HAL 版本门禁读 `.kl-hal-info` 的 `attest_version`，只接管 v1–v5，结果写 `.kl-hook-state`。
- **三绿的真正根因**（已修，见 `docs/v5/PI-DEBUG.md`）：TA 里
  `AuthorizationList::new` 曾用 `requested_ids.check_match(...)` 把调用方按真实属性
  （Sony）请求的 attestation IDs 否掉，导致 `CANNOT_ATTEST_IDS`、Play 只给 BASIC。
  现在**回显调用方请求的 ID**，并在证书里写出去。属性伪装负责 DEVICE 线
  （`ro.build.type=user`、`tags=release-keys`、`flavor` 跟随身份）。
- **keybox**：池 `keyboxes/`，`selected` 记选中；选箱优先级 = Google 根 > 选中 > 到期最远；
  过期项 6 小时一轮挪进 `keyboxes/expired/`；命中吊销名单（`attestation/status`，缓存 12h）
  的挪进 `keyboxes/revoked/`；换箱后自动重启 GMS/Vending 让它们重建链。
- **反检测**：模块目录 0700、文件 0600（`state::ensure_dir_private`）；`audit` 命令自查
  `/data/adb` 与 keystore 目录；库注入后 unlink；不写任何 keylens 专属系统属性。

## 5. 构建与装机（都在 WSL 里跑）

```sh
# 构建（唯一入口）：NDK 用 /opt/android-ndk/android-ndk-r27d
wsl -d Debian --cd 'D:\Github Repositories\KeyLens' -- sh tools/build.sh
# 产物：dist/KeyLens-v5.0.0.zip、dist/module/、dist/sha256sum.txt、dist/update.candidate.json
#   KL_SKIP_NATIVE=1 沿用现有原生产物；KL_REBUILD_NATIVE=1 强制重编原生层

# 装机（Windows 侧，热更新，不重启；改 sepolicy/post-fs-data 才加 -Reboot）
powershell -NoProfile -ExecutionPolicy Bypass -File tools\install-device.ps1

# 验收
powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify-device.ps1   # 31 项
node tools/pi-play.mjs --wait 40                                             # 三绿（需解锁）
```

原生层单独编：`sh tools/build-native.sh --only km|hook|inject|identity|watch|selftest`。
`watch` 需要真机 `/system/lib64/libbinder_ndk.so`、`selftest` 需要 aarch64 `libcrypto.so`，
用 `sh tools/pull-device-libs.sh` 拉到 `native/out/device-libs/`（CI 上这两项跳过）。

`tools/release.ps1` 默认只打包。显式加 `-Install` 才热更新并验收。热更新失败会报错，整机重启需直接调用装机脚本并显式传 `-Reboot`。

## 6. 工具清单

| 脚本 | 用途 |
|---|---|
| `tools/build.sh` | 唯一构建入口（core 单测 → 原生 → 界面 → 组装 → ZIP → 自检） |
| `tools/build-native.sh` | 原生层按需编译 |
| `tools/install-device.ps1` / `.sh` | 热更新装机（推文件 → 重启管家 → 重启 keystore2） |
| `tools/verify-device.ps1` | 31 项真机验收（注入、库、契约、体检、keybox、pi、hook、rkp、审计、备份回环、健壮性、更新渠道、keybox 导入） |
| `tools/pi-play.mjs` | 走 Play 商店 → 头像 → 设置 → 常规 → 开发者选项 → 检查完整性，读 Labels |
| `tools/three-green.ps1` | 备选入口（侧载 SPIC）；SPIC 恒 `UNEVALUATED`，**不能当证据** |
| `tools/check-robust.sh` | 18 项坏输入健壮性自检（构建里跑） |
| `tools/check-revoke.sh` | 吊销自动化自检（构建里跑） |
| `tools/check-km-tests.sh` | TA 交叉编译单测（需设备 libcrypto） |
| `tools/webui-build.mjs` | 界面打包成单文件，`--check` 供 CI 断言不过期 |
| `tools/ui-render.mjs` | 35 项界面渲染自检（影子 DOM，无浏览器） |
| `tools/gen.mjs` | schema → Rust / C 头生成，`--check` 校验 |

## 7. 踩过的坑（会浪费你半天的那种）

- **PowerShell 5.1 会把无 BOM UTF-8 当 ANSI**：`Get-Content -Raw | -replace | Set-Content`
  会加 BOM、把中文写成乱码、甚至截断文件。**中文文件只用 edit/write 工具改**；必须在 PS 里
  写纯 ASCII 时用 `[System.IO.File]::WriteAllText(..., UTF8Encoding($false))`。
  `.ps1` 正文保持纯 ASCII，否则解析器会在后面报 `Missing closing '}'`。
- **PS 里不能跑 `sh`**（Windows 没有），一切 shell 走
  `wsl -d Debian --cd 'D:\Github Repositories\KeyLens' -- sh <脚本>`；adb 只在 Windows 侧有。
  内嵌管道/引号会被 PS 拆散（`zsh: no matches`），复杂命令写进 `tools/*.sh` 再调。
- `.gitattributes` 强制 `.sh` 用 LF；本机 `core.autocrlf=true`，别手改行尾。
- `git rm` 只要有一个 pathspec 不存在就整体中止。
- `dist/` 被 `.gitignore` 且每次 build 清空；真机夹具从 `tests/fixtures/` 来。
- 真机 `/data/local/tmp` 里的二进制要 `chmod 755` 且必须是 aarch64（主机编的是 x86_64）。
- 装机脚本的「重启成功」必须用三重证据（uptime 变小、boot_id 变化、`lib_state != stale`），
  只等 `adb wait-for-device` 会拿到上一轮状态。
- **PowerShell 里 `git commit -m "中文…"` 会把提交信息写成 GBK**：本地 `git log` 看着正常，
  GitHub 上全是乱码。中文提交信息写成 UTF-8 文件再 `git commit -F <文件>`
  （写文件用 `[System.IO.File]::WriteAllText(..., UTF8Encoding($false))` 或 write 工具）。
- **WebUI 只能按 KernelSU 声明的形态调**：`ksu.exec(cmd, optionsJson, callbackName)`，
  `options` 是 JSON **字符串**（`'{}'`），第三个参数是**全局函数的名字**（Java 侧拼成
  `callbackName(code, stdout, stderr)` 再 `loadUrl` 执行），传函数对象会得到
  `Java exception was raised during method invocation`。`webui/src/api.js` 现在会探测
  三种形态并缓存命中的那种；改完必须 `node tools/webui-build.mjs` 重建随包页面，
  否则 `tools/webui-boot-check.mjs` 测的还是旧页面（这个坑真的踩过）。

## 8. 还没做的事（按价值排序）

1. **keybox 供应（唯一硬风险）**：池里唯一 Google 根那份叶证书 **2026-12-04 到期**，
   `pi.successors=0`（没有更晚的 Google 根可接替）。到期当天 STRONG 会掉，需要用户放
   1–2 份长期有效的 keybox。
2. **发布链闭环**：根目录 `update.json` 是已发布版本的更新入口，目前指向 v3.0.7。构建只生成 `dist/update.candidate.json` 候选清单。正式发布时先上传并核对 ZIP，再更新根目录清单。
3. **可选项**：多模块 GOT；
   注入提前到 keystore2 启动前（现在入口 A 只是兜底——keystore2 启动时就把 HAL 取进缓存，
   证据见 `docs/v5/RELAY-PLAN.md` 的 M0 结论）；真机 UI 手点一遍（脚本只验文本）。

`doctor` 的 selftest 成功结果已按开机和输入文件状态缓存。首次体检运行自检。自检程序、keybox 或相关状态变更后重新检查。2026-11-29 在 XQ-DQ72 上用临时 ARM64 二进制和独立 `KEYLENS_HOME` 测了 10 组。整条 `doctor` 命令的中位耗时从冷缓存 142.2 ms 降至热缓存 105.0 ms（约 26%）。每组冷、热输出逐字节一致，热读未重写缓存。临时副本测试已清理，手机在测试前后保持同一开机会话。

## 9. 已验证的否决记录（别重做）

- **memfd 无落盘注入**：keystore 域对 tmpfs 文件没有 `write`/`execute`
  （`avc: denied { write } … name="memfd:keylens-lib"`），放行等于让 keystore 可执行任意
  tmpfs 代码。已改为「注入后 unlink」，这是 SELinux 允许范围内的最大程度无落盘。
- **常驻 socket 守护**：真机延迟无收益（fork+exec 只要几毫秒，耗时在文件读取和 selftest
  子进程），已回退，见 ARCH §6。
- **RKP 伪装**：信任根在芯片出厂钥匙，用户空间造不出；真 TEE 用 RKP 只会写出真实状态
  （orange / 未锁 / Sony），与需要的 green/locked 相反。`rkp` 命令只用于证明「它在跑但
  帮不上忙」。

## 10. 常用真机命令

```sh
adb root
adb shell /data/adb/modules/keylens/bin/keylens-core status
adb shell /data/adb/modules/keylens/bin/keylens-core doctor
adb shell /data/adb/modules/keylens/bin/keylens-core pi
adb shell /data/adb/modules/keylens/bin/keylens-core keybox-verify
adb shell /data/adb/modules/keylens/bin/keylens-core audit
adb shell tail -20 /data/adb/keylens/keylens.log
adb shell cat /data/misc/keystore/.kl-hook-state
```

## 未完成：spoofSignature / spoofProvider（2026-11-30 收口）

目标：应用查询「Play 商店签名 / integrity provider 是否存在」时仍看到 Google 原版，
覆盖「商店被重签」「provider 被删」这类通用环境（不只本机）。

已探明：

- store-check（第 52 条命令）能判定本机是否需要伪装：读 dumpsys package com.android.vending 的
  signatures=[98deb0ca...]，与 Google 原版前缀比对；本机 genuine=true / needs_spoof_signature=false。
- 拦截落点：android.os.BinderProxy.transact 的 JNI 符号在 libandroid_runtime.so 里不可导出（dlsym 失败）；
  可用的是 libbinder.so 的 _ZN7android8BpBinder8transactEjRKNS_6ParcelEPS1_j（导出，约 1072 字节）。
- 它走 vtable、被 blr 调用，PLT hook 抓不到，只能 inline hook。已实现（native/keyelens-identity 目录下的
  identity.cpp 的 InlineHook）：bti c / ldr x16,#8 / br x16 / <trampoline>，trampoline 搬 5 条原指令后跳回 target+20。
- 真机已验证（2026-11-30 08:50）：日志 sig-hook installed (BpBinder::transact)，随后出现
  sig-hook: code=4 / 1599489347 / 29 / 44 / 59，确认能看见应用侧 IPackageManager 事务。

还缺：

1. 引入 binder C++ 头（binder/Parcel.h 最小依赖，或取 AOSP frameworks/native/libs/binder/include 子集），
   让 hook 能对 Parcel* 调 data()/dataSize()/setDataSize()。
2. 按事务码识别 getPackageInfo / getPackageInfoVersioned 的回包，定位 Signature[]（byte[]/DER）替换成 Google 原版；
   同时处理 spoofProvider 的包存在性。
3. 验证顺序：先打印回包大小，再定位签名偏移，再改写，最后跑 pi-play 三绿回归。
4. 身份层每次改动都要重启手机（zygote 启动时加载 zygisk/arm64-v8a.so）；核心与 libkeylens.so 可热换。

开关：identity.prop 的 spoofSignature（当前设备置 true，仅打印前 8 条探测日志，无功能副作用）；
spoofProvider 尚未接线。
