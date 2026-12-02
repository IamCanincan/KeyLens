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
             uninstall.sh、sepolicy.rule、identity.prop、bin/（keylens-core、toolbox、
             selftest；inject/watch/keys 是 toolbox 的 exec 包装）、lib/libkeylens.so、
             webroot/index.html（构建产物）
core/        Rust 唯一命令实现（bin = keylens-core），零依赖；根目录 fingerprints.json
             是随包的种子指纹清单（identity-refresh 的离线兜底）
native/      TA 与注入层：keylens-km/（Rust TA）、keymint_hook.cpp、keymint_local.cpp、
             inject.cpp、keylens-watch.cpp、keylens-identity/（identity.cpp）、
             third_party/keymint/（AOSP 参考 TA）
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
  退出码 0 成功 / 1 运行时 / 2 参数 / 3 未知或未实现。共 **32 条命令**，注册表在
  `core/src/registry.rs`（`contract` 命令输出全表，界面按它做契约对拍）。2026-11-30
  按 AlwaysStrong / OMK 的功能面对齐收口了一次，删掉 16 条诊断与便利命令（见 §24）；
  2026-12-02 先补回三条按应用粒度的能力（`deny-apps`、`profile`、`import-ts`，见 §28），
  当天晚些又按「只留必要的」砍掉 `profile`、`identity-scope`、`props`（见 §29）。
- **开机**：`post-fs-data.sh` → `core boot early`（种子、属性）；`service.sh` 等
  `sys.boot_completed` → `core boot late`（HAL/IDENT/选箱/名单/同步库/注入），再起
  `keylens-watch` 与六小时一轮的管家（prune 过期池项、吊销检查、重跑 boot late）。
- **拦截**：ptrace 注入 libkeylens.so，给进程内**每个**导入 `AIBinder_transact` /
  `AServiceManager_getService` / `AServiceManager_waitForService` 的模块补 GOT，并按映射基址跳过
  自己（注入后 .so 已 unlink，不能按文件名判断）；注入之后才 dlopen 的 AIDL 客户端由后台线程
  每 2 秒重扫（2 分钟后每 30 秒）。目标 UID 走本地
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
- **反检测**：模块目录 0700、文件 0600（`state::ensure_dir_private`）；库注入后 unlink；
  不写任何 keylens 专属系统属性。原来逐项自查的 `audit` 命令已在 §24 的收口里删除，同类断言
  （权限位、属性泄漏、注入库越界）现在由 `tools/verify-device.ps1` 在构建验收里跑。
- **身份自动更新**：`identity-refresh` 从 `IDENTITY_REFRESH_URL` 拉指纹清单（PIF 风格 JSON
  或 `KEY=VALUE` 清单），按「补丁最新 → 同设备 → 字典序」挑一条，只写
  `FINGERPRINT` 与 `SECURITY_PATCH` 两个键（厂商、机型、各级补丁与首次 API 由 core 按随包目录补全，见 §29.2），
  然后走 `identity::save` 的同一套校验与 GMS 重启。清单缓存在 `identity.cache`（0600），
  `IDENTITY_REFRESH_DAYS` 天内不联网；拉取失败退回旧缓存并标 `stale`。详见 §12。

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
| `tools/verify-device.ps1` | 26 项真机验收（注入、库、契约、体检、keybox、pi、hook 门禁、健壮性、keybox 导入） |
| `tools/pi-play.mjs` | 走 Play 商店 → 头像 → 设置 → 常规 → 开发者选项 → 检查完整性，读 Labels |
| `tools/three-green.ps1` | 备选入口（侧载 SPIC）；SPIC 恒 `UNEVALUATED`，**不能当证据** |
| `tools/check-robust.sh` | 18 项坏输入健壮性自检（构建里跑） |
| `tools/check-revoke.sh` | 吊销自动化自检（构建里跑） |
| `tools/check-km-tests.sh` | TA 交叉编译单测（需设备 libcrypto） |
| `tools/host-tests.sh` | KeyMint 侧 host 单测，离线可跑（自动补 `hex` 替身，56 项） |
| `tools/webui-build.mjs` | 界面打包成单文件，`--check` 供 CI 断言不过期 |
| `tools/ui-render.mjs` | 73 项界面渲染自检（假 DOM，无浏览器） |
| `tools/ui-style-check.mjs` | JS 里出现的每个 `kl-*` 类都必须在 `style.css` 里有规则（挂在构建里） |
| `tools/ui-layout-check.mjs` | 无头浏览器 + CDP 真排版：溢出/导航/点击目标/字号/对比度，`--shot --dark --width` |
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
   1–2 份长期有效的 keybox（WebUI 粘贴 XML 或从文件选择导入）。
   2026-12-03 按用户要求删掉了自动联网拉取那条链路：`keybox-fetch` / `keybox-sources`
   两条命令、`keybox.sources` 文件、界面「自动拉取来源…」「拉取候选」入口与管家里的 6 小时拉取，
   全部移除（见 §34）。
2. **发布链闭环**：根目录 `update.json` 是已发布版本的更新入口，目前指向 v3.0.7。构建只生成 `dist/update.candidate.json` 候选清单。正式发布时先上传并核对 ZIP，再更新根目录清单。
3. **可选项**：注入提前到 keystore2 启动前——**评估后不做**：RELAY-PLAN M0 实测入口 B 已覆盖全部
   现有调用（零 `relay miss`），入口 A 只在 HAL 迟连/重连时起作用，preload 不会改变任何可观测行为，
   反而要动 init/装载层。真机 UI 手点一遍仍待做（脚本只验文本；需解锁屏幕）。
   多模块 GOT 已完成（2026-11-30，真机 keystore2 里补到 8 个模块，含
   `android.hardware.security.keymint-V5-ndk.so`、`android.security.compat-ndk.so`、
   `android.system.keystore2-V6-ndk.so`、`rkp-V3-ndk.so` 等）。
4. **spoofSignature 的覆盖面**：默认只改 in-scope 进程（商店与 DroidGuard）看到的商店签名。
   已经加了 `SPOOF_SIG_SCOPE=all`（只铺 binder hook、不做机型伪装，见 §11.1），还没在
   真机上长时间验证「所有应用都装 hook」的稳定性与开销。**32 位已决定放弃**（与 NeoZygisk
   同样的取舍，只做 64 位；见 §9），不再补 armeabi-v7a 的 zygisk 构建。
5. **身份自动更新已落地（2026-11-30）**：`identity-refresh` + `IDENTITY_REFRESH_URL` /
   `IDENTITY_REFRESH_DAYS` + 管家每 6 小时检查 + WebUI「身份自动更新」卡片，真机跑通
   联网/缓存/过期缓存/校验四条路径（见 §12）。还差的是「清单从哪来」——和 keybox 一样是
   外部资源，模块只负责拉和校验。下一步见 §12.4。
6. **和主流 PIF / TrickyStore 对齐的剩余差距**（2026-11-30 起逐项做）：
   - ② 锁屏 / 早启 / 清空密钥语义：**已完成**（见 §15）。`deviceLocked` 经 AIDL 取证是伪缺口
     （Android 从不调用），真正补的是 `earlyBootEnded` 之后拒 `EARLY_BOOT_ONLY`（-73）。
   - ① 认证绑定密钥（`USER_SECURE_ID` / `USER_AUTH_TYPE`）：**已有开关**（见 §16）：
     `auth-token mode=strict` 保持原来的「转发真 TEE」，`mode=relaxed` 让它们也走软件 TA
     （TA 跳过 authToken 的 MAC，其余检查照旧）。默认 strict。
   - ③ isolated 进程 / SDK sandbox / PCC：**已完成**（见 §17.1）：解析调用方 `/proc/<pid>/cmdline` 的包名，
     按 `/data/user/<uid/100000>/<pkg>` 再回落 `/data/data/<pkg>` 反查宿主 uid，宿主不在名单就交还真 TEE；
     解析失败仍 fail-open（宁可少接管，不打断 DroidGuard）。
   - ④ bootkey / boothash / module hash：**已完成**（见 §17.2）：`boot-source mode=system` 取
     `ro.boot.vbmeta.digest` / `public_key_digest` / `verifiedbootstate` / `device_state` 写 `.kl-rot`，
     自检证明两个摘要逐字节进了证词叶证书；默认仍 `keybox`（与伪装指纹不再自洽）。
   - ⑤ 多用户 / 工作资料：**已完成**（见 §18.2）：targets 走 `pm list users` + `pm list packages -U`
     `--user <id>`，真机在用户 15 装 QQ 后 `targets resolve` 出现 `1510287` 一类 uid；顺带修了带模块时
     `pm create-user` 建不出 FBE storage key 的 bug。
   - ⑥ 根隐藏 / 反检测：只到 `FORCE_DENYLIST_UNMOUNT`，没有 Shamiko 级的挂载/模块/zygisk 痕迹隐藏；
  模块侧能做的是「自己不留痕」，`audit` 现在已覆盖模块目录/keystore 文件权限、属性泄漏、注入库越界、
  `TracerPid`、未 unlink 的映射五项（见 §18.3），真机 274 项检查全绿。
   - ⑦ `spoofVendingFinger` / `spoofVendingSdk`：**已完成**（见 §18.4），真机日志与三绿都验过。
   - ⑧ 应用 PKCS#8 EC 导入：**已完成**（见 §19）：内层 SEC1 缺曲线参数时按 PKCS#8 的 OID 补齐再交给
     BoringSSL，导入不再回落真 TEE；真机日志 `imported key served by software TA`。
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
- **32 位支持（armeabi-v7a zygisk + ARM32 inline hook）**：2026-11-30 决定放弃，与
  NeoZygisk 同样的取舍——只做 arm64-v8a。理由：32 位进程只剩极老的商店/检测器，笔尖要
  另写一套 ARM32 指令搬迁与 trampoline（现成那份是 AArch64 的 5 条指令 + `bti`/`ldr x16`
  模板，不能直接复用），回归面翻倍；而认证链本身与位数无关，掉队的是 spoofSignature 这
  一层，32 位进程查到的商店签名就是真值（本身也没被重签）。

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

## 11. spoofSignature：已实现并上机验证（2026-12-02 起界面不再暴露，代码保留）；spoofProvider：论证后不做（2026-11-30）

> 2026-12-02 的身份精简只动了界面与命令面：`spoofSignature` 开关不再出现在 WebUI、
> `identity-save` 也不再接受这个键，但 `native/keylens-identity/sig_spoof.*` 与 native 的
> 配置读取都还在，`identity.prop` 里手写 `spoofSignature=true` 仍然有效（见 §29.3）。

### 11.1 spoofSignature

目标：应用查「Play 商店签名」时拿到 Google 原版证书。商店被重签（第三方商店、改过的
Play）时回落到官方证书；原版商店上一个字节都不改。

拦截落点：应用查 PackageManager（`IPackageManager.getPackageInfo` /
`getPackageInfoVersioned` / `getPackageInfoFlags`）最终都走
`android::BpBinder::transact`。`android.os.BinderProxy.transact` 的 JNI 符号在
libandroid_runtime.so 里导不出来；libbinder.so 的
`_ZN7android8BpBinder8transactEjRKNS_6ParcelEPS1_j` 是导出的。它走 vtable、被 blr 调用，
PLT hook 抓不到，只能 inline hook：`bti c / ldr x16,#8 / br x16` 覆盖开头 20 字节，
原 5 条指令搬进 trampoline，末尾 `ldr x16,#8; br x16; <target+20>` 跳回
（native/keylens-identity/identity.cpp 的 InlineHook）。

回包改写：`reply` 由 IPCThreadState 的 `mIn` 缓冲支撑，必须在 orig 返回之后动。
Parcel 的 `data()` / `dataSize()` / `objectsCount()` / `setData()` /
`setDataPosition()` 全部从 libbinder.so dlsym（本机 libbinder 用
`llvm-readelf --dyn-syms` 确认是 GLOBAL DEFAULT）。改写走 `Parcel::setData`：
`restartWrite` 先 `freeData()` 再分配自有堆缓冲，然后 memcpy、设 mDataSize、置
mFdsKnown=false；前提是回包没有 fd/binder 对象（`objectsCount()==0` 把关，
PackageInfo 满足）。写完 `setDataPosition(0)` 并回读 memcmp 复核。

不靠事务码：回包开头是 `[int32 status=0][int32 presence=1][string8 packageName]`，
只要 packageName == `com.android.vending` 就当它是 PackageInfo 回包。这样一次覆盖
getPackageInfo / getPackageInfoVersioned / getPackageInfoFlags，也覆盖
`PackageInfo.signatures` 与 `SigningInfo.apkContentsSigners` /
`signingCertificateHistory`（都是 `int32 长度 + DER + 补 0 到 4 字节` 的 byte-array）。

证书定位：不解析整个 PackageInfo（字段太多、各版本还会变），只在 4 字节对齐的偏移上找
「前 4 字节长度 == DER 自己的 TLV 长度（`30 82 hi lo` → `4+((hi<<8)|lo)`）且对齐填充
全 0」的 byte-array 块。

官方证书：current（v3 signer，1484 字节）与 legacy（v2 signer，轮换前证书，1095 字节）
都当真实证书原样保留，其它来源的证书替换成 current。注意 `dumpsys package` 的
`signatures=[98deb0ca]` 是 `Hex(Arrays.hashCode(DER))`，不是 SHA-256 前缀。证书取自
本机原版 base.apk 的签名块；当时用一个生成脚本把两本证书写成常量头文件，脚本与头文件都在
2026-12-02 晚一并删除。

文件（2026-12-02 晚回滚后仍在仓库里，只是界面不再暴露）：

- `sig_spoof` 的 `.h/.cpp`（定位/替换逻辑，纯 C++、不接 Android 头）。
- 主机单测 9 个用例（真证书不动、假证书替换、legacy 保留、signingInfo 历史、非商店包、
  异常/短缓冲不越界、非证书 byte-array、幂等）；当时输出
  `sig_spoof: all checks passed (current 1484 bytes, legacy 1095 bytes)`。
- 官方证书常量头文件 `play_cert.h`（生成文件，别手改）。
- `native/keylens-identity/identity.cpp`：InstallSigHook / SigTransact / PatchReply。

安全阀：dataSize < 16 或 > 8MB 直接跳过；每张证书都有边界检查；解析失败只记日志不改写；
`setData` 之后回读不一致就只记 `verified=0`（不改第二次）。inline hook 落笔前还会扫
target 开头 5 条指令，碰到 PC 相对指令（adr/adrp、b/bl、b.cond、cbz/cbnz、tbz/tbnz、
ldr/ldrsw 字面量）就拒装，记 `sig-hook: prologue has PC-relative insn at +N, refusing`：
这类指令搬进 trampoline 后相对基准就变了，宁可没有 spoofSignature 也不让商店/守护进程
崩在 binder 上。本机 A17 的 `BpBinder::transact` prologue 不含这类指令，拒装分支只在
主机侧读过代码、没在真机上走到过。

真机验证（XQ-DQ72，2026-11-30 09:25，重启后 zygisk 载入新 so）：

```
scope hit com.android.vending (scope=play targets=0 profile=0)
sig-hook installed (BpBinder::transact, parcel=1)
Build spoofed for Play Store
sig-spoof: genuine com.android.vending certs=4 kept=4 round-trip=1
```

`certs=4` = signatures 里的 current+legacy 与 signingInfo 历史里的 current+legacy；
`kept=4` 说明原版商店路径没改任何字节；`round-trip=1` 说明 setData 之后调用方还能
正常读。本机 `needs_spoof_signature=false`，替换分支只有主机单测覆盖；换到商店被重签的
机器上同一条日志会变成 `certs=4 replaced=2`（假证书换成官方 current+legacy 对）。
日志 tag：`KeyLensIdentity`。

已知限制（按设计）：默认 hook 只装在 in-scope 进程（Play 商店与 DroidGuard），其它应用
进程查商店签名仍看到真值。要让所有应用都看到改写后的签名，把 `SPOOF_SIG_SCOPE` 设成
`all`（`identity-save` 写一行 `SPOOF_SIG_SCOPE=all`，WebUI 身份页也有开关）：这样每个
64 位应用进程都只装 binder hook，Build / 属性 / 名单卸载一概不碰，不会把机型伪装带进
别的应用；代价是每个进程启动多一次 companion 读配置 + 一次 inline hook。仍有两个死角：

- 32 位应用进程不装（模块只有 arm64-v8a 的 zygisk so，没有 armeabi-v7a 版本）；
- `com.android.vending:background` 这类子进程仍 skip——Build/SDK 伪装只服务主进程是
  刻意的，别顺手放宽。要用重得多的老办法把机型也铺开，才动 `IDENTITY_SCOPE=all`。

本机实测（2026-11-30）：`SPOOF_SIG_SCOPE=all` 下启动 `com.android.settings` 得到
`sig-only hit com.android.settings (scope=play)` + `sig-hook installed (… parcel=1)`，
且没有 `Build spoofed` 行；改回 `play` 后同一应用变成 `skip com.android.settings`。
商店路径没变（`scope hit` + `sig-spoof: genuine … kept=4`）。

all 模式短跑（2026-11-30，解锁后）：`all` 下新起的 Settings 与 `com.tencent.mobileqq`
都是 `sig-only hit` + `sig-hook installed (… parcel=1)`，期间没有 `FATAL EXCEPTION` /
`ANR in`；跑完立刻改回 `play`，`identity.prop` 复核为 `SPOOF_SIG_SCOPE=play`。只是
冒烟级别，不是长时间压测（压测仍列在 §8.4）。

开关：`spoofSignature=true`（总开关，WebUI 身份页 / `identity-save` 都能写），配
`SPOOF_SIG_SCOPE=play|all`（play 只跟身份作用域，all 铺到每个 64 位进程）。改身份层
**代码**必须重启手机（zygote 启动时加载 zygisk/arm64-v8a.so）；只改这两个键不用重启，
新启动的进程就按新配置走。

验证顺序（下次改这块照做）：先看 `sig-hook installed … parcel=1`，再看一条
`sig-spoof: …` 日志，最后 `node tools/pi-play.mjs --wait 40` 三绿回归。

### 11.2 spoofProvider：不做（结论 + 理由）

PIF 的 spoofProvider 不是「在 PackageManager 里伪造 provider 包存在性」：

- `EntryPoint.spoofProvider()` 用 `Security.insertProviderAt` 把 `AndroidKeyStore` JCA
  Provider 换成 CustomProvider，KeyStore service 指向 CustomKeyStoreSpi；
- `CustomKeyStoreSpi.engineGetCertificateChain` 遍历当前线程栈，只要某个 frame 的类名
  小写包含 `droidguard` 就抛 `UnsupportedOperationException` —— 让 DroidGuard 拿不到
  证书链，用「attestation 失败」换旧版 DEVICE 判定（USNF 老机制）。

这与 KeyLens 的路线直接冲突：本模块靠真 keybox 签完整链过 STRONG，把链藏起来等于自己
拆掉自己的证明。另外真机（原版商店、三绿）上 `store-check` 的
`integrity_provider_seen=false`，GMS 里根本没有名字带 integrity 的 provider，
「provider 被删」不是可检测的真实差异项——原来 `store-check` 里那几项只是启发式
（该命令已在 §24 的 47 → 31 收口里删除，不再对外暴露）
诊断。故不实现 PIF 式 spoofProvider；`docs/OMK-PIF-GAP.md` 的缺口记录保留，标注为
「按设计不做，理由见 HANDOFF §11.2」。

## 12. 身份自动更新（identity-refresh，2026-11-30）

### 12.1 要解决的问题

PIF 那类方案的身份数据来自云端清单，机型/补丁会跟着上游更新；KeyLens 原来只能手改
`identity.prop`，补丁级别会越放越旧，`doctor` 的「补丁时效」项会一直往下掉。这一节是
把「从清单自动挑一条最新可用的指纹」搬进模块自己。

### 12.2 命令与配置

```sh
keylens-core identity-refresh                    # 读配置，按缓存天数决定联不联网
keylens-core identity-refresh url=<http(s)> [force=1] [dry_run=1]
```

- `url`：本次临时指定来源，不写进配置；缺省读 `IDENTITY_REFRESH_URL`。
- `force=1`：无视缓存新鲜度，强制联网。
- `dry_run=1`：只算「会不会改」，不落盘。
- 输出：`source`（`net` / `cache` / `cache-stale`）、`entries`、`eligible`、`release`、
  `fingerprint`、`security_patch`、`same_device`、`changed[]`、`applied`、`reason`、
  `cache_age_secs`；退回旧缓存时多一个 `stale: true`。
- 配置键（`identity-save` 可写，WebUI 有卡片）：
  - `IDENTITY_REFRESH_URL`：空 = 关掉自动更新；只收 `http(s)://`。
  - `IDENTITY_REFRESH_DAYS`：0–365，默认 7；`0` = 只在手动调用时联网，管家只用缓存。
- 管家：`module/service.sh` 每 6 小时一轮，**只有 prop 里 URL 以 `http` 开头时**才跑
  `identity-refresh`（避免没配置时每轮都报错）。

### 12.3 选择规则与落地范围

- 清单两种格式都吃：PIF 风格 JSON（`[{…}]` / `{"version":1,"fingerprints":[{…}]}`，
  递归扫，所以嵌套对象也能收）与 `KEY=VALUE` + 空行分段 + `#` 注释的 prop 块。
- 每条候选先过 `valid_entry`：`FINGERPRINT` 必须 6 段且内部自洽（另标的 BRAND /
  PRODUCT / DEVICE 要和指纹一致）；版本段是数字时必须等于当前系统大版本；`SECURITY_PATCH`
  必须是 `YYYY-MM-DD` 且不晚于今天（UTC）；代号版（`:CANARY/`）只接受与当前身份同一个代号。
- 选中顺序：补丁最新 → 同设备 → 指纹字典序（稳定）。缺 `OS_VERSION` 时按大版本补
  `{rel}0000`（17 → `170000`），预览包不补。
- 只写 `FINGERPRINT` 与 `SECURITY_PATCH` 两个键（见 §4/§29）；`changed` 为空时
  `applied=false, reason=身份已是最新`，不写盘。
- 写入走 `identity::save`：按指纹补全目录字段、校验、0600 写盘 + `.prop.bak`、刷新 HAL 信息、
  重启 GMS unstables 与商店。
- 缓存：`identity.cache`（0600，首行 `# keylens identity source: <url>` 让来源可追溯）。
  新鲜度按 mtime 算；`source=cache` 时完全不联网。

### 12.4 真机验证（XQ-DQ72，2026-11-30）

测法：PC 上 `node build/refresh-test/serve.mjs 8791` 起静态服务，`adb reverse tcp:8791
tcp:8791` 让设备用 `http://127.0.0.1:8791/fingerprints.json` 走真实 curl。清单里放三条：
本机（Pixel 10、补丁 2026-11-20）、另一台（Pixel 9、补丁 2026-11-25）、未来补丁
（2026-12-05，应被过滤）。

```
dry_run: source=net entries=3 eligible=2 fingerprint=…tokay… security_patch=2026-11-25 same_device=false
         changed=[FINGERPRINT,MODEL,SECURITY_PATCH] applied=false
第二次  : source=cache cache_age_secs=7（没有第二次 HTTP 请求）
正式跑  : applied=true note=新启动的应用立即用新身份；GMS 与商店已重启
          落盘：identity.cache 994B/0600、identity.prop.bak 391B，prop 里 MODEL=Pixel 9
停掉服务 + force=1: source=cache-stale stale=true same_device=true changed=[] reason=身份已是最新
坏 url  : E_USAGE 指纹来源必须是 http(s) 链接
天数 999: E_USAGE IDENTITY_REFRESH_DAYS 只能是 0–365，0 = 只在手动调用时刷新
配 url 后不带参数跑: source=cache（走配置路径）
```

测完把身份改回 Pixel 10 / 补丁 2026-11-05、清空 `IDENTITY_REFRESH_URL`、删掉测试缓存与
`.bak`。踩到的坑：`identity-refresh` 一开始漏在 `core/src/cmd/mod.rs` 的分发表里，命令
虽然注册了却回 `E_NOT_IMPLEMENTED`——以后新增命令要同时补 registry 与分发。

### 12.5 文件

- `core/src/fingerprints.rs`：解析 / 校验 / 选择 / 缓存 / 取数（含 9 个单测）。
- `core/src/identity.rs`：两个新键进 ALLOWED/SHOWN，`save()` 校验 URL 与天数，
  `identity` 输出 `refresh_url/refresh_days/refresh_cache_age_hours/refresh_entries`。
- `core/src/cmd/identity.rs` + `core/src/cmd/mod.rs`：命令分发。
- `core/src/registry.rs`：命令登记（`writes` 含 `identity_cache`）。
- `schema/paths.json`：新增 `identity_cache`（HOME，0600）。
- `fingerprints.json`（仓库根）：种子清单，`seed_list_stays_usable` 会持续校验它。
- `module/service.sh`：管家里的条件调用。
- `webui/src/pages/identity.js`：地址 / 天数 / 保存 / 试跑 / 立即更新。

### 12.6 还没做的

- 清单来源仍是外部资源：模块不内置也不代管云端清单，用户要么自建静态清单，要么用
  别人维护的。可以和 keybox 的 `keybox.sources` 一样，考虑「多个来源 + 每个来源各自缓存」
  （现在一个 URL 一份缓存）。
- 多设备/多 ROM 回归：目前只在这一台 XQ-DQ72 / Android 17 上跑过，换机器要重验
  `release` 过滤与代号匹配这两条。
- 32 位进程仍不参与任何身份层伪装（zygisk 只有 arm64-v8a）——**已决定放弃 32 位**，
  见 §9 的否决记录。

## 13. keybox 自动获取与轮换（2026-11-30）

### 13.1 要解决的问题

PIF / TrickyStore 那类方案把 keybox 当云端资源，坏了自动换；KeyLens 原来只能手放
`keyboxes/*.xml`。`keybox-fetch` 早就存在（读 `keybox.sources` 逐条 curl、验链后入池），
但**没有任何命令或界面能写 `keybox.sources`**——WebUI 点「拉取候选」只会提示「没有配置」。
这一节补的是这个缺口，链路的其余部分（验链、入池、轮换、过期归档）原本就在。

### 13.2 命令与配置

```sh
keylens-core keybox-sources                 # 读：configured/file/count/sources/path
keylens-core keybox-sources data=<b64 正文>  # 写：整份替换；空正文 = 清空
keylens-core keybox-fetch                   # 按清单逐条拉，第一条通过校验的入库
keylens-core keybox-fetch url=<http(s)>     # 临时指定一条，不读清单
```

- 正文格式：一行一个 `http(s)` 链接，空行与 `#` 注释忽略；去重；最多 32 条；单行 ≤512 字节；
  非 http(s) 直接报 `E_USAGE`（带行号）。落盘统一带注释头，0600。
- WebUI：keybox 卡新增「自动拉取来源…」（textarea 预填当前清单 + 保存）。
- 管家：`module/service.sh` 每 6 小时 `keybox-fetch` → `keybox-revoke-check`
  → `identity-refresh`（配了来源才跑）→ `boot late` → `keys all=1`；清过期与换箱都在
  `boot late` 里（`core/src/boot.rs` 的 prune + `proactive_rotate`，到期前 24h 自动换池里更晚的一份），
  管家不再单独 `keybox-prune`。
- 验链门禁（`keybox::fetch_sources` → `x509::analyze_xml`）：证书 ≥2 张、叶→根连续、
  根是 Google Key Attestation CA、叶未过期；同一份内容按 sha 复用池里旧条目，不产生重复。

### 13.3 真机验证（XQ-DQ72，2026-11-30）

```sh
# 读（初始为空）
keybox-sources → {"configured":false,"file":false,"count":0,"sources":[],"path":"/data/adb/keylens/keybox.sources"}
# 写两条假链接
keybox-sources data=<b64> → {"configured":true,"count":2,"sources":["https://example.invalid/kb-a.xml","http://example.invalid/kb-b.xml"],"saved":true}
ls -l → -rw------- root root … keybox.sources（142 字节）
# 本地起服务 + adb reverse 喂真实 keybox 与坏 XML
keybox-fetch → {"imported":true,"tried":["http://127.0.0.1:8791/keybox.xml"],"rejected":[],
                "keybox":{"file":"integritybox.xml","certs":4,"google_root":true,"linked":true,"ordered":true}}
keybox-fetch（只放坏 XML）→ {"imported":false,"rejected":["http://127.0.0.1:8791/bogus.xml: 证书少于 2 张"]}
```

- 池文件数不变：重复内容按 sha 复用 `integritybox.xml`，没有写出第二份。
- 测完把 `keybox.sources` 删掉、`adb reverse --remove-all`。

### 13.4 文件

- `core/src/keybox.rs`：`parse_sources` / `show_sources` / `save_sources`（+4 个单测）。
- `core/src/cmd/keybox.rs` + `core/src/registry.rs`：命令分发与登记（命令数 55）。
- `webui/src/pages/evidence.js`：「自动拉取来源…」编辑器。

### 13.5 还差的

- **候选链接从哪来**仍是外部资源：模块只负责拉和验，不内置、不代管社区 keybox 源。
- 「多来源各自缓存 + 按来源分别重试」没做（现在一条通过就停，失败只记 URL + 原因）。


## 14. 兼容自检与「吊销就换箱」（2026-11-30）

### 14.1 compat：换设备 / 换 ROM 前先跑

> **2026-11-30 注**：compat 命令已在 §24 的 47 → 31 收口里删除，这一节保留作为设计记录；
> 现在换机先跑 doctor 与 	ools/verify-device.ps1。

模块只在 **XQ-DQ72 + Android 17** 上完整验证过。`compat` 把「哪些环境假设被验证过」逐条量出来，
让新机器上的失败能定位到具体一层，而不是笼统的「三绿没了」：

| 项 | 判据 | 不满足时 |
| --- | --- | --- |
| 架构 | `ro.product.cpu.abilist`（或 `ro.product.cpu.abi`）含 `arm64-v8a` | bad：模块只做 64 位（32 位已决定不做，见 §9） |
| 系统版本 | `ro.build.version.sdk` ≥ 31 | warn：Android 12 以下没有稳定的 AIDL keystore2 + KeyMint HAL v5，未验证 |
| keystore2 | 进程存在，且 maps 里有 `.kl-keylens.so` | 进程不在 → bad：这个 ROM 不是 AIDL keystore2 |
| KeyMint HAL | `.kl-hook-state` 的 `hal_version` / `supported` | 无版本号 → warn（重启让 hook 重写）；门禁拒绝 → bad |
| SELinux | `/sys/fs/selinux/enforce == 1` | permissive → warn（「私有目录 + 不写专属属性」这层掩护意义打折） |
| 身份层文件 | `zygisk/arm64-v8a.so` 存在且非空 | bad：身份层（spoofBuild / spoofSignature）靠它 |
| keybox | 当前生效箱的链根是 Google | 根不是 Google → bad：STRONG 一定不过 |
| 身份 | 伪装 `MODEL` vs 真机厂商（只展示） | 伪装机型与真机不同是设计，不算错 |

输出：`checks / bad / warn / ready / note` + `rows[]`（每行 `name/status/detail/hint`）。
`ready = bad == 0`。首页「兼容自检」按钮直接给结论。

真机（2026-11-30）：

```text
$ keylens-core compat
{"checks":8,"bad":0,"warn":0,"ready":true,
 "rows":[{"name":"架构","status":"ok","detail":"arm64-v8a · 有 arm64-v8a"},
         {"name":"系统版本","status":"ok","detail":"SDK 37"},
         {"name":"keystore2","status":"ok","detail":"pid 18867 · 已注入"},
         {"name":"KeyMint HAL","status":"ok","detail":"v2 · 门禁通过"},
         {"name":"SELinux","status":"ok","detail":"enforcing"},
         {"name":"身份层文件","status":"ok","detail":"zygisk/arm64-v8a.so 400952 字节"},
         {"name":"keybox","status":"ok","detail":"integritybox.xml · 4 张 · Google 根"},
         {"name":"身份","status":"ok","detail":"伪装 Pixel 10 · 真机 Sony"}]}
```

### 14.2 吊销就换箱

原来 `keybox-revoke-check` 遇到「正在生效的那份被吊销」只把它挪进 `revoked/`，换箱要等下一次
boot late。现在当场换：

- `core/src/keybox.rs` 新增 `fn pick_best(paths) -> Option<String>`（未过期、非当前生效、
  Google 根优先、到期更晚优先；纯选择，不落盘）与 `pub fn rotate_to_best(paths) -> Result<Option<String>>`；
  `pub fn next` 改成 `pick_best` + `use_name`。
- `core/src/revoke.rs`：循环里记 `active_revoked`，之后 `rotate_to_best`，输出新增 `rotated` /
  `rotate_error`；summary 五档——换了备用箱 / 换箱失败去放新 keybox / 池里没有可换的 / 已隔离 /
  没命中吊销。换箱走 `use_name` 那套（同步给 keystore2、重启 GMS/Vending）。

### 14.3 联网统一带重试（真机踩到的坑）

设备上没有 HTTP 库，联网一律调系统 curl。真机实测 `keybox-revoke-check` 会回
`network:"cache-fallback"`，stderr 是：

```text
curl: (35) TLS connect error: error:00000000:invalid library (0):OPENSSL_internal:invalid library (0)
```

但同一分钟内手工 `curl -o /dev/null` 又是 `200`——`/system/bin/curl` 是
`curl 8.16.0-DEV (Android) libcurl/8.16.0-DEV BoringSSL`，DNS 解析到 `198.18.0.140`（假 IP 段），
所以是代理 / 假 IP 那一层在抖，不是设备或 BUNDLE 问题。

一次失败就退回过期缓存，用户看到的就是「没联网」。现在五个调用点（吊销名单、`keybox-fetch`、
`keybox-save url`、指纹清单、更新通道）统一走 `core/src/net.rs` 的 `net::command()`：

```text
-fsSL --connect-timeout 5 --retry 2 --retry-delay 1 --retry-all-errors
```

带重试后同样的抖动里 `keybox-revoke-check force=1` 回 `network:"fetched"`（stderr 里仍能看到
第一次握手的 35，curl 自己重试成功）。

### 14.4 文件

- `core/src/net.rs`（新文件，1 个单测：重试参数在）、`core/src/cmd/diag.rs`（`compat`）、
  `core/src/keybox.rs`（`pick_best` / `rotate_to_best`）、`core/src/revoke.rs`、
  `core/src/cmd/mod.rs` + `core/src/registry.rs`（命令数 55）、
  `webui/src/pages/home.js`（「兼容自检」按钮）、`webui/src/api.js`（compat 30s 超时）。

### 14.5 还差的

- 多设备 / 多 ROM 真机回归还是要第二台机器：`compat` 只保证「能定位到哪一层不满足」，
  不保证新机器上三绿。
- `compat` 里的 KeyMint HAL 版本来自 hook 写的状态文件；冷启动第一次 hook 之前跑，只能看到 warn。

## 15. 锁屏 / 早启 / 清空密钥语义（2026-11-30）

这三个接口以前是原样转发真 TEE。查完 AIDL 才看清哪个是真缺口、哪个不是。

### 15.1 AIDL 说了什么

取证文件：`native/third_party/interfaces/security/keymint/aidl/android/hardware/security/keymint/IKeyMintDevice.aidl`
（配套 `ErrorCode.aidl`、`Tag.aidl`）。

- **`deviceLocked()` 是伪缺口**。AIDL 里明确标了 `@deprecated`，写着「Android 从未调用、也不能开始调用」，
  理由是设备锁状态是**每个用户各自**的，而且弱解锁（class 1/2 生物识别、trust agent）根本不产生
  authToken。所以 `UNLOCKED_DEVICE_REQUIRED` 的「锁屏即失效」在真机上从来不会发生——
  这里不实现门禁才是和真 TEE 一致的行为。
- **`earlyBootEnded()` 是真缺口**。「设备已离开早启状态」之后，所有带 `Tag::EARLY_BOOT_ONLY`
  （`BOOL | 305`）的密钥，使用必须失败并返回 `Error::EARLY_BOOT_ENDED`（`-73`）。
- **`deleteAllKeys()` 只需要清缓存**。AIDL 原文：StrongBox 必须让旧密钥永久不可用；TEE 只要求带
  `ROLLBACK_RESISTANCE`（`BOOL | 303`）的密钥永久不可用，没有这个标志的「可以也可以不」。
  我们的 keyblob 都没有 `ROLLBACK_RESISTANCE`，真正的 blob 删除在 keystore2 侧，
  所以这里清掉进程内的授权缓存就够。

### 15.2 实现（`native/keymint_local.cpp`）

- 文件级帮手：`ParamBool(params, tag)`（先看 `value.getTag()` 再取值，不靠异常）、
  `AnyLevelEarlyBootOnly(chars)`、`kErrEarlyBootEnded = -73`。
- `KlDevice` 新增 `std::mutex boot_mu_; bool early_boot_ended_ = false;` 与两个方法：
  - `EarlyBootEnded()`：读标志。
  - `EarlyBootOnlyKey(keyBlob)`：先查 `chars_` 缓存，没有就问 TA
    （`kl_km_get_key_characteristics`）；读不出来就 fail-open 并 `LOGW`——
    宁可放行让真 TEE 自己拒，也别把直启里的系统应用弄坏。
- `earlyBootEnded()`：先把标志置位（日志 `early boot ended: EARLY_BOOT_ONLY keys are now rejected`），
  再转发真设备。
- `deleteAllKeys()`：先清 `chars_`（日志 `deleteAllKeys: software key cache cleared`），再转发。
- `deviceLocked()`：只记一次 `deviceLocked: deprecated + never called by Android; …`，照常转发。
- `begin()`：走软件 TA 的 keyblob 先过 `EarlyBootEnded() && EarlyBootOnlyKey()`，命中返回 `-73`
  （日志 `reject EARLY_BOOT_ONLY key use after early boot`）。
- `generateKey()` / `importKey()`：参数里带 `Tag::EARLY_BOOT_ONLY` 且早启已结束，直接返回 `-73`。

### 15.3 真机验证

- 重编 `libkeylens.so`（2409960 字节，sha256 `ee0aa126f237f7321684a7f4b75e6ff8b18b96546485ced215635fb04573b1d2`），
  push 到 `/data/adb/modules/keylens/lib/libkeylens.so`（root:root 0644），`kill <keystore2 pid>`
  让 watchdog 重注入：日志 `keymint hook installed in 8 module(s), keybox expires …, attestation v200, ids 7`。
- 普通密钥不受影响：`keystore_cli_v2 generate/list/delete --name=kl-earlyboot-check` 全部正常。
- `doctor` 23 项 bad=0 warn=3；`tools/verify-device.ps1` total=32 fail=0 warn=4。
- **早启拒绝分支在本机没法命中**：`EARLY_BOOT_ONLY` 只有系统在直启阶段才会设，设备早就过了早启。
  所以这条只证明了「没有回归」，拒绝路径本身没有真机证据。

### 15.4 还差的

- 要给「早启拒绝」补一条真机证据，只能在直启阶段用系统应用抓（或者加一条只读自测命令，本轮没做）。
- 认证绑定密钥（`USER_SECURE_ID` / `USER_AUTH_TYPE`）的默认行为仍是整体转发真 TEE，见 §16。

## 16. 认证绑定密钥的 authToken 策略（2026-11-30）

银行、密码管理器这类应用会建「用之前必须解锁」的密钥（`USER_SECURE_ID` + `USER_AUTH_TYPE`）。
默认的 fail-closed 行为把它们交给真 TEE，所以这些应用看到的是 Sony 真链——与「对齐主流方案」冲突。
这一节就是把该行为变成可选的。

### 16.1 为什么不能真的验 MAC

`HardwareAuthToken` 的 HMAC 用一把**只在真 TEE 里**的设备密钥签（`kmr-ta` 的
`check_auth_token` 也只能用同一把密钥验）。软件 TA 在普通进程里跑，拿不到它，
所以「完全等价于真 TEE」的校验做不到。可选的只有：

- 继续 fail-closed（strict，默认）；
- 跳过 MAC，其余检查照旧（relaxed）。

### 16.2 命令与文件

```text
keylens-core auth-token                 # 只读：mode / effect / file
keylens-core auth-token mode=relaxed    # 写 .kl-auth-mode
keylens-core auth-token mode=strict
```

- 文件：`/data/misc/keystore/.kl-auth-mode`（`schema/paths.json` 的 `auth_mode`，
  `keystore:keystore` 0600，label `keystore_data_file`）。
- 生效时机：`native/keymint_local.cpp` 在进程启动时读一次（`AuthRelaxed()` 缓存），
  改完要 **重启 keystore2 或重启手机**。`auth-token` 的返回里也写了这句。
- relaxed 的日志：`authToken policy: relaxed (MAC not verified; the real TEE key is unavailable)`
  （tag `KeyLensKeyMint`）。

### 16.3 实现

- `native/third_party/keymint/ta/src/auth_policy.rs`（新）：进程内全局
  `AtomicBool RELAXED` + `set_relaxed()` / `relaxed()`，默认 strict。
- `ta/src/operation.rs` 的 `check_auth_token`：`!auth_policy::relaxed()` 时才做
  `verify_device_hmac`；认证类型、user/authenticator id、时间窗、challenge 全部保留。
- `native/keylens-km/src/capi.rs`：新导出
  `kl_km_set_auth_token_relaxed(int)` / `kl_km_auth_token_relaxed()`，并加了一个 ABI 往返单测。
- `native/keymint_local.cpp`：常量 `kAuthMode`、`AuthRelaxed()`、构造 `KlDevice` 时
  `call_once` 把策略推给 TA；`generateKey` / `importKey` 的转发条件从 `user_auth`
  改成 `user_auth && !AuthRelaxed()`，命中软件路径时打
  `auth-bound key served by software TA (authToken policy: relaxed)`。

### 16.4 真机验证（做到了哪一步）

- `auth-token` 读写正常：默认 `strict`；写 `relaxed` 后文件是
  `-rw------- keystore keystore u:object_r:keystore_data_file:s0`，内容 `relaxed`，
  返回里 `takes_effect` / `note` 齐全。
- `kill <keystore2>` 让 watchdog 重注入后，日志出现
  `11-30 11:51:42 W KeyLensKeyMint: authToken policy: relaxed (MAC not verified; …)`，
  同时 `keymint hook installed in 8 module(s)` 正常。
- 普通密钥不受影响：`keystore_cli_v2 generate/list/delete` 正常。
- **没验到的**：真正的认证绑定密钥（带 `USER_SECURE_ID`）走软件 TA 的端到端路径。
  `keystore_cli_v2` 不接受 auth 相关参数（`--bogus` 也被忽略），仓库里没有能在真机上造
  这类密钥的客户端。`kmr-ta` 侧的单测现在可以离线跑（`sh tools/host-tests.sh`，56 项），
  但仍然造不出一把「带 `USER_SECURE_ID` 且 MAC 有效」的密钥——那需要真 TEE 的 HMAC 密钥。

### 16.5 还差的

- 补一个真客户端的端到端证据（用 `KeyGenParameterSpec.setUserAuthenticationRequired(true)` 的
  小 app，或给 `keystore_cli_v2` 打补丁支持 `user_secure_id`）。
- relaxed 模式下「每个用户/超时/每次使用」的语义靠 TA 现有实现，没有单独测过。
- 默认值要不要改成 relaxed 属于产品决策：改成 relaxed 才能让银行类应用也拿到软件链，
  代价是丢掉「没有生物识别就用不了」的保证。

## 17. 沙箱进程归类与证词 ROT 来源（2026-11-30）

### 17.1 isolated 进程按宿主判定（`IsTarget`）

以前 `native/keymint_local.cpp` 的 `IsTarget()` 对 appId 90000–99999（isolated 进程）
是 **fail-open**：一律当成目标应用。真机上这类 uid 是 WebView 的
`com.google.android.webview:sandboxed_process0:…`（`ps` 里能看到 99001/99002/99006），
它们不碰 keystore，但等于「任何 isolated 进程都被接管」。

现在改成先反查宿主：

1. `ProcName(pid)` 读 `/proc/<pid>/cmdline` 第一个字符串；
2. 取 `:` 前那段当包名（isolated 进程名形如 `包名:组件:实例`），并做字符白名单校验；
3. `stat("/data/data/<包名>")` 的属主就是 app uid（`/data/data` 指向 `/data/user/0`），
   再套 `keylens_is_target(host_uid)`。

解析失败仍 fail-open（日志里不静默），因为 DroidGuard 之类的调用方一旦被打回真 TEE，
现有 BASIC 通路就没了——这条安全网是刻意保留的。SDK sandbox（appId 20000–29999）与
PCC（30000–39999）仍走原来的算术逆映射，没有改。

真机证据：本机只有 3 个 isolated 进程且都不调 keystore，所以「解析成功 → 非目标 → 转真 TEE」
这条分支**没有真机命中过**；已确认的是没有回归（`keystore_cli_v2 generate/list/delete` 正常、
`doctor` 23 项 bad=0 warn=3、`verify-device.ps1` total=32 fail=0 warn=4）。

### 17.2 证词 RootOfTrust 的来源（`boot-source`）

以前证词里的 `verifiedBootKey` / `verifiedBootHash` 只有两种来源：生效 keybox 叶证书的
attestation 扩展（本机箱子没有），否则 `sha256(seed||label)` —— 两边都不是真机取值。

新命令 `boot-source` 三档：

| mode | 取值 | 说明 |
| --- | --- | --- |
| `keybox`（默认） | 叶证书的 attestation 扩展 | 没有扩展时回落 seed，行为与旧版一致 |
| `system` | 本机真实 vbmeta | `ro.boot.vbmeta.digest` → vb_hash，`ro.boot.vbmeta.public_key_digest` → vb_key，`ro.boot.verifiedbootstate` → state，`ro.boot.vbmeta.device_state` → locked |
| `seed` | `sha256(seed||label)` | 强制回落种子派生 |

- 落盘：`/data/misc/keystore/.kl-boot-source`（`keystore:keystore` 0600）+
  `/data/misc/keystore/.kl-rot`（内容首行 `source=keybox|system`）。
- 命令写完立刻刷新 `.kl-rot`，TA 在进程初始化时读一次（`native/keylens-km/src/lib.rs`
  的 `load_rot()` / `set_boot_info`），所以**重启 keystore2 或手机**才生效。
- 真机验证（system 档）：`.kl-rot` 里 `vb_hash=654166ac…0b5f`、`vb_key=bca93bea…7f6b`
  与本机 `getprop` 完全一致；`keylens-km-selftest` 加 `KL_SELFTEST_ROT=<rot 文件>` 后
  逐字节在证词叶证书 DER 里找这两个 32 字节摘要，输出
  `rot_source=source=system` / `rot_hash_in_cert=yes` / `rot_key_in_cert=yes`。
  改回 `keybox` 后 `.kl-rot` 被删、回到 seed，自检仍 `selftest=ok`。
- 注意：`system` 档会把「本机真实 vbmeta」写进证词，于是证词里的 boot 取值与伪装机型
  （Pixel 10 指纹）不再自洽；要不要长期开着由使用场景决定（默认仍是 `keybox` → 实际回落 seed）。

### 17.3 命令数

`boot-source` 是第 **57** 条命令（`HANDOFF` §4 / `README.md` 已同步）。

## 18. 多用户、反检测面审计、商店指纹开关（2026-11-30）

### 18.1 FBE storage key 必须留在真 TEE（修 work profile 建不出来的 bug）

`targets` 快照的第一行是 `0`，意思是「uid 0 也算目标」——这是给 `keystore_cli_v2` /
`app_process` 这类 root 自测用的。但 keystore2 在替 **vold** 做文件级加密时，HAL 调用的
调用方 uid 恰好也是 0：于是 `generateKey` 落到软件 TA，参数里带 `Tag::STORAGE_KEY` 和
厂商扩展 tag（本机是 `0x70003F49`，Sony 的 FBE 标记），TA 按 `INVALID_ARGUMENT` 拒掉，
`vold` 报 `keystore2 Keystore generateKey returned service specific error: -38`，
`pm create-user` 直接失败（`Failed to protect CE key for user N`）。

修法：`generateKey` / `importKey` 开头先看参数里有没有 `Tag::STORAGE_KEY`，有就原样转发
真 TEE（日志 `system-level key creation forwarded to the real TEE`）。storage key 的 blob
之后由真 HAL 做 begin/finish，软件 TA 本来也用不了；非 storage key 的路径不变。

真机证据：修之前 `pm create-user KLMultiTest` 报 `Failed to protect CE key for user 10`，
把 `libkeylens.so` 移走再重启 keystore2 就能建成功；修之后（hook 正常注入）`pm create-user`
直接 `Success: created user 15`。

### 18.2 多用户 / 工作资料的名单

`core/src/targets.rs` 原本就有副用户解析（`pm list users` + `pm list packages -U --user <id>`），
本轮真机验证了一遍：建临时用户 15 → `pm install-existing --user 15 com.tencent.mobileqq`
→ `targets resolve` 的 `uids` 里出现 `1510099 / 1510101 / 1510148 / 1510213`（GMS、商店、
GSF 等目标包在用户 15 的 uid）→ `pm remove-user 15` 后快照回到只剩用户 0 的 uid。
isolated 进程的宿主反查也补了副用户路径：先 `stat("/data/user/<uid/100000>/<包名>")`，
再回落 `/data/data/<包名>`（`native/keymint_local.cpp` 的 `IsolatedHostUid(pid, caller, host)`）。

### 18.3 反检测面审计（`audit` 扩展）

> **2026-11-30 注**：`audit` 命令已在 §24 的收口里删除；这些断言现在由
> `tools/verify-device.ps1` 在构建验收里跑（模块目录权限、keystore `.kl-*` 权限、注入库越界）。

`audit` 原来只查「模块/keystore 目录里有没有 group/other 可读的文件」和「属性里有没有
keylens 字样」。本轮补两项：

- `injected_procs`：扫 `/proc/*/maps` 里映射 `.kl-keylens` 的进程，非 keystore 域（uid≠0
  且进程名不以 `keystore` 开头）就记一条 issue——用来发现 GOT 补丁铺得过宽；
- `selinux_enforcing`：permissive 下任何隐藏都失效，单独给一条 note；
- `tracer_pid`（第二轮补）：读 `/proc/<keystore2>/status` 的 `TracerPid:`，非 0 就记
  issue。注入器 detach 之后这里必须是 0，否则读 `/proc` 的检测器能直接看到「系统进程
  正在被 ptrace」（Duck Detector 的 Zygisk 卡片就是这条）；
- 未 unlink 的映射（第二轮补）：`/proc/<pid>/maps` 里凡是 `.kl-keylens` 又不带
  `(deleted)` 的行都记 issue——库注入后要立刻 `unlink`，路径名不该留在 maps 里。

真机输出：`{"ok":true,"checked":274,"issues":[],"injected_procs":1,"tracer_pid":0,"selinux_enforcing":true}`。

另外把框架下发的补充证词信息接进软件 TA：`KlDevice::setAdditionalAttestationInfo`
原来只转发真设备，现在先把参数存进软件 TA（`kl_km_set_additional_attestation_info`
→ `PerformOpReq::SetAdditionalAttestationInfo`）、再转发真设备；真 TEE 不认识
`MODULE_HASH` 时也不会把我们的链弄坏。这一项是 Duck Detector「Module hash:
Unavailable (INFO_NOT_AVAILABLE)」的对策，但本机还没观察到框架真的下发（`logcat -s
KeyLensKeyMint` 里没有 `setAdditionalAttestationInfo: stored`），所以记为「已接线、
待框架触发」。

顺带澄清一个容易误读的日志：`import: TA failed rc=3, forwarding to real TEE` 只出现在
**没请求证词**的导入（`if (!attesting && real_ != nullptr)`）。带证词的导入不会回落，而是
直接把 TA 的错误返回——所以「导入路径泄漏真机链」不成立。回落本身是为了保住应用导入能力；
当时 EC 那一支会命中回落（细节与修复见 §19），现在 EC PKCS#8 导入已经不再回落，回落只剩
「TA 真的不支持这种封装」的兜底。


**没有做** Shamiko 级的挂载/命名空间隐藏，理由：本模块不往应用命名空间挂任何东西
（identity 走 Zygisk、认证链走 keystore2 内的 HAL 代理），应用侧能看到的残留只有
Zygisk 本身与 root 方案自身的痕迹，那属于 KernelSU/Magisk 的隐藏职责；在模块内做
mount 层伪装既没有对应挂载点可藏，也容易把自己搞坏。

### 18.4 `spoofVendingFinger`（2026-12-02 晚已删除）

> 历史记录：这两个开关及其 native 配置项已在 §29 的精简里删掉，现在商店进程的伪装是固定行为。

PIFork 的 `spoofVendingFinger` 与 `spoofVendingBuild` 不等价：前者只换商店进程看到的
`Build.FINGERPRINT`，后者整套换。本轮把前者补上（`native/keylens-identity/identity.cpp`
的 `spoof_vending_fingerprint()` + `Config::spoof_vending_finger`），`identity.rs` 的
`ALLOWED` / `SHOWN` 加 `spoofVendingFinger`。分支顺序：`spoofVendingBuild` 优先（它已经
覆盖指纹），其次 `spoofVendingFinger`。

真机证据（关掉 spoofVendingBuild、只开 finger）：商店进程日志
`KeyLensIdentity: Vending FINGERPRINT spoofed`；再开 `spoofVendingSdk` 日志出现
`Vending SDK_INT spoofed to 32`。两项验证完已恢复 `spoofVendingBuild=true`、
`spoofVendingFinger=false`、`spoofVendingSdk=false`。`node tools/pi-play.mjs --wait 40`
在这轮改动之后仍然是 `play: 3/3 [BASIC DEVICE STRONG]`。
## 19. PKCS#8 EC 导入补齐：应用导入的密钥也留在软件 TA

### 19.1 症状与根因

`com.eltavine.duckdetector` 每次启动，`KeyLensKeyMint` 都会出现 3 次
`import: TA failed rc=3, forwarding to real TEE`——应用导入的 EC 私钥被软件 TA 拒收、
回落到真 TEE。真 TEE 的 keyblob 后续按 magic 判定自动走真 HAL，功能不坏，但对「所有
密钥都在自己链上」这个目标是缺口。

根因不在「DER 被当标量」，而在**内层 SEC1 缺曲线参数**：

- 标准 PKCS#8（OpenSSL / Java 导出）里，`AlgorithmIdentifier` 带曲线 OID，内层
  `ECPrivateKey` 通常**不带** `parameters`。
- `kmr-common` 把内层 DER 原样塞进 `NistKey`，BoringSSL 用
  `d2i_ECPrivateKey` 解析，缺参数直接 `MISSING_PARAMETERS`
  （`ec_asn1.cc:107`），TA 于是报 `BoringSslError`。
- AOSP reference TA 用纯 Rust 实现，把 `privateKey` 当**裸标量**用；所以这段代码在
  reference TA 上「看起来能用」，在 BoringSSL 后端上不行。

### 19.2 修法

`native/third_party/keymint/common/src/crypto/ec.rs` 新增 `nist_key_der()`：解析内层
SEC1，若 `parameters` 缺失，就从 PKCS#8 的 `AlgorithmIdentifier` 取曲线 OID，重新编码成
带 `[0] namedCurve` 的 `ECPrivateKey` 再交给 BoringSSL；解析不出 SEC1 的（裸标量写法）
原样返回，保持与 reference TA 兼容。四个曲线分支统一改用它。

配套（都只为真机可验证）：

- `native/keylens-km/src/capi.rs`：`process()` 提升为 `pub(crate)`；新增
  `kl_km_last_error_text(buf, cap)`，把 `kmr-ta` 最近一次错误的可读文本拷出来
  （`kl_record_err` / `kl_err_text` 在 `native/third_party/keymint/ta/src/lib.rs`，
  no_std 的 400 字节静态缓冲）。
- `native/keymint_local.cpp`：导入回落日志带上 TA 的错误文本；导入成功打
  `imported key served by software TA (keyblob N bytes, chain M)`（在
  `sink.Fill(out)` 之后打，否则是 0）。
- `native/keylens-km/src/lib.rs` + `src/bin/selftest.rs`：`import_pkcs8_test()` 与
  `kl-selftest import <keybox.xml> <pkcs8.der>` / `import-parse <pkcs8.der>`，真机上
  没有别的客户端能直接喂 PKCS#8。

### 19.3 真机验证

- `openssl pkcs8 -topk8 -nocrypt -outform DER` 生成 P-256 密钥（`privateKey` 内层是
  `306B0201010420…` 的 SEC1）。
- 修复前：`kl-selftest import` → `import=fail error=ta error code -38 (ta: Der(TagUnknown
  { byte: 43 }))`（我把标量直接喂给 BoringSSL 时的形态）；换成原样 DER → `-30000
  BoringSslError: private_key_from_der_for_group … MISSING_PARAMETERS`。
- 修复后：`kl-selftest import` → `import=ok keyblob_bytes=299`；`import-parse` → ok。
- 应用侧：重启 keystore2 后启动 Duck Detector，日志变成 3 条
  `imported key served by software TA (keyblob 300~307 bytes, chain 1)`，回落日志消失。
- 回归：`keystore_cli_v2 generate/sign-verify` 正常（`Sign: 256 bytes` / `Verify: OK`）；
  `doctor` 23 项 `bad=0 warn=3`；`compat` 8 项 `bad=0 warn=0 ready=true`。

### 19.4 文件

- `native/third_party/keymint/common/src/crypto/ec.rs`（`nist_key_der`）
- `native/third_party/keymint/ta/src/lib.rs`（`kl_record_err` / `kl_err_text`）
- `native/keylens-km/src/capi.rs`、`native/keylens-km/include/keylens_km.h`
- `native/keylens-km/src/lib.rs`、`native/keylens-km/src/bin/selftest.rs`
- `native/keymint_local.cpp`

### 19.5 还差的

- `native/keylens-km` 的 host 单测**跑不了，原因比缺头文件更深**：装上 `libssl-dev`
  + `pkg-config`（openssl 3.5.7）之后，它的路径依赖 `kmr-crypto-boring` 编不过——
  这个 crate 的非 `soong` 路径是按 BoringSSL 的声明写的，而 `openssl-sys` 绑的是系统
  OpenSSL，签名对不上（`HMAC_Init_ex` 的 `key_len` 是 `i32` 不是 `usize`，
  `CMAC_Update` 的指针类型也不同）。要跑就得用仓库里的 BoringSSL 源码编译
  （`soong` 那条路），属于 Android 构建环境，不在 host 测试范围。
- 因此那层的覆盖靠两件事：`tools/host-tests.sh` 的 56 项（kmr-ta/common/wire，
  它们是 keylens-km 的全部逻辑依赖）+ `tools/check-km-tests.sh`（交叉编译 `keylens-km`
  测试到 arm64，只保证编得过，真机不能跑）。
- `kmr-ta` / `kmr-common` / `kmr-wire` 的 host 单测**已经能离线跑**：
  `sh tools/host-tests.sh` 会在 `/tmp` 里复制一份工作区、补一个最小的 `hex` 替身
  （crates.io 不可达），当前 **28 + 21 + 7 = 56 项全过**。脚本不碰仓库文件，可重复跑。
- 只验证了 P-256；P-384 / P-521 / Ed25519 的导入路径没单独跑。

## 20. 界面分层与开关语义合一（2026-11-30）

### 20.1 为什么改

47 条命令、4 个 tab、14 个二级页本身不算错，但**同一件事有两条入口**才是真问题：
属性伪装当时有 `props-on/off`（开关文件）与 `spoofProps`（身份层改写进程属性）两份记录，
关掉一个另一个还在生效；证据页的 keybox 操作区一口气 8 个按钮并排，日常动作被淹。
这一轮先做「不动契约」的分层，外加修掉那份双记录（命令本身的收敛见 §20.6 / §20.7）。

### 20.2 折叠组件

`webui/src/ui.js` 新增 `disclosure(label, build, opts)`：标题行 + 延迟渲染的容器，
展开前不构建内容（`build()` 只在第一次展开时调用），样式在 `webui/src/style.css`
的 `.kl-fold*`。用法就一句：

```js
page.appendChild(disclosure('高级：作用域、签名范围、自动更新', () => advSections, { hint: '配一次就不常改' }));
```

### 20.3 页面改动

- **身份页**：日常只留「伪装项」「按应用的身份」「明细」；身份层作用域、商店签名范围、
  身份自动更新收进「高级」折叠。
- **证据页**：keybox 操作区 8 个按钮收成 3 个主按钮（保存新 keybox / 启用下一份 /
  吊销检查）+「更多 keybox 操作」折叠（从链接导入、清理过期、重签旧链、自动拉取来源…、拉取候选）。
- **首页**：新增「先做这两件」引导卡，只在「没有 keybox」「keybox ≤7 天」「名单为空」
  时出现，各自带跳到对应 tab 的按钮；平时不占首屏。
- **更多页**：体检描述改成 23 项（原来写 21 项）。

### 20.4 props 与 spoofProps 合一

- `core/src/identity.rs` 新增 `pub fn set_flag_quiet(paths, key, value)`：只换 identity.prop
  的一行（校验 `ALLOWED`、没文件时不凭空造），是「改开关不重启 GMS」的口子。
  另有私有 `sync_props_flag(paths, on)`：`on` 删 `props_off`，`off` 写 `props_off`。
- `identity::save()` 写完 identity.prop 后按 `spoofProps` 调 `sync_props_flag`，
  `props::set_masking()` 写完开关文件后调 `set_flag_quiet`——**两个方向都同步**，
  谁先改都不会出现「一个关了一个还开着」。
- 单测 `identity::tests::props_flag_and_spoof_props_stay_in_sync` 覆盖四种状态
  （无文件时不动、save 写 true、set_masking(false)、set_masking(true)）。

### 20.5 验证

- `cargo test --offline` → 94 passed（原 93 + 新增同步用例）。
- `node tools/ui-render.mjs` → 35 项通过（含 home/identity/evidence/more 四个页面渲染）。
- `node tools/doc-check.mjs` 通过；全量 `sh tools/build.sh`（dist zip 3235444 字节、
  sha256 `94cce4273b446d5f473908b079874a0311df67adcd292c5453801214a1aef1c2`）与真机
  `install-device.ps1` / `verify-device.ps1` 见提交记录。

### 20.6 命令契约收敛（同日第二刀，57 → 55）

- `keybox-save` 吸收 `keybox-import`：`data=<b64>` / `path=<XML>` / `url=<https>` 三选一，
  下载临时文件用完即删；`keybox-import` 已删除，`tools/check-keybox-import.sh` 改打 `keybox-save`。
- `profile-show` 并进 `profile-list pkg=…`：列表照旧，带 `pkg` 时额外返回 `pkg`/`keys`/`fields`。
- 注册表命令数 57 → 55，`registry::tests::names_unique_and_sorted_groups` 与
  HANDOFF/README 的计数同步。

### 20.7 命令契约收敛（同日第三刀，55 → 51）

- `props` 由「查/应用/开/关」四条合成一条：不带 `mode` 只读、`mode=on|off` 开关、
  `mode=apply` 重新应用；`props-apply` / `props-on` / `props-off` 已删除。
- `autosync` 由两条合成一条：不带 `mode` 读当前状态（以前读不到）、`mode=on|off` 开关；
  `autosync-on` / `autosync-off` 已删除。
- 调用点同步：`webui/src/pages/settings.js`（属性伪装开关）、`webui/src/pages/targets.js`
  （自动同步开关）、`webui/src/demo.js` 的演示契约、`tools/dev-core-smoke.sh`、
  `tools/ui-render.mjs` 的用例名。
- 注册表命令数 55 → 51，`registry::tests::names_unique_and_sorted_groups` 与
  HANDOFF/README 的计数同步。

### 20.8 还没做的

- 剩下的重复都是「语义不同、只是名字像」：`doctor`（23 项，问「现在还好吗」）与
  `compat`（8 项，问「这台机器能不能用」）各有各的行文本，只有底下的
  `keystore2_probe()` 共用；`keybox-pool` 与 `keybox-verify` 一个看池、一个看链完整性；
- 再往下合就会把「状态」和「动作」揉进同一条命令（比如把 `doctor` 也塞 `mode=`），
  只会让契约更难读，所以停在这里。

## 21 界面：一套布局，没有「简单 / 完整」两档

### 21.1 为什么改掉模式开关

曾经做过「简单模式 / 完整模式」两套：默认收起身份页、体检、备份与设置，再用一个开关放出来。
真机用下来结论是反的——**没有人会为了少看两个入口去拨一个开关**，而只要给了开关，就得维护
两条路径（底栏 4/5 项、页面两套分支、自检两套断言）。用户原话：「就不应分简单模式和完全模式，
任何人都会更偏爱简洁美观的界面」。

所以这一版把「两档」改成「一套 + 折叠」：

- 底栏恒为四页：`首页 / 名单 / 证据 / 更多`；身份页不占底栏，从「更多 → 身份」进，页内有返回。
- 首页恒有「开始用」清单（放 keybox → 选应用，做完变「都设置好了」）；`doctor.bad > 0` 时多一行异常提示。
- 「证据」页首屏只留当前链、keybox 池与三个主按钮；按应用 keybox、启动度量、出证记录收进
  「更多细节」折叠；「更多 keybox 操作」仍是折叠。
- 「更多」页直接列 身份 / 体检 / 日志 / 更新 / 备份 / 设置 / 关于，没有模式开关。
- 体检页仍只列「需要处理」「可以留意」，全表折进「全部 N 项明细」。

什么也没删：所有命令、页面、深层设置都在，只是默认折叠或不占底栏。

### 21.2 实现

| 文件 | 改动 |
| --- | --- |
| 原 `webui/src/` 下的 mode.js | **删除**（连同 `simple()` / `setSimple()` / `localStorage['kl-simple']` / `kl-mode` 事件） |
| `webui/src/app.js` | `TABS` 用 `nav: true/false` 决定是否进底栏（identity 为 false）；删掉 `navTabs()`、`refreshShell()`、`rebuild()` 与 `kl-mode` 监听 |
| 原「更多」页（已拆成功能/日志/设置/体检） | 删「显示 → 完整模式」开关；入口列表不再带 `simple` 标记 |
| `webui/src/pages/evidence.js` | 按应用 keybox / 启动度量 / 出证记录改为 `disclosure('更多细节', …)`；首屏不再判断模式 |
| `webui/src/pages/home.js` | 删 `simple()` 分支：清单常驻；启动度量改为 `disclosure('启动度量来源', …)` |
| `webui/src/pages/identity.js` | 页头加「返回 → 更多」（它不再是底栏页） |

每个页面只有一条渲染路径，`ui-render.mjs` 里也不再需要「切模式再重建外壳」的断言。

### 21.3 验证

- `node tools/ui-render.mjs` → 见 §27.4（底栏与入口的断言已随四项底栏重写）；
- `node tools/webui-build.mjs` → `module/webroot/index.html` 113797 字节；
- `cargo test --offline`（core）→ 本轮未改 core；
- 真机：装机后底栏 4 项，名单/证据/身份都从「功能」进，返回键回「功能」。

### 21.4 没做的

- 没有做「首次启动引导页」（靠首页那张两步卡，点到哪步算哪步）；
- 「证据」页仍然保留 keybox 池列表——它是换箱的唯一入口，收起来反而不好找；
- 语言/字号这类可访问性设置仍在设置页，没有提到首屏。

### 21.5 体检：界面已删，命令保留（2026-12-01）

用户先问「体检这种真的有必要做吗」，随后直接要求「自检和体检能不能删了，感觉一点用都没有」。
处理结果：

- **界面全删**：原 doctor 页（webui/src/pages/doctor.js）整个删掉，「功能」页从四个入口减到三个
  （目标名单 / keybox 与出证 / 身份伪装）；首页不再拉 `doctor`，也不再放「重新自检」按钮和
  「三绿就绪」卡片——三绿状态改由首页顶部 `hero` 的 BASIC/DEVICE/STRONG 徽标回答，数据仍来自
  自动加载的 `pi`，零点击。
- **命令保留**：`doctor` 与 `pi` 都还在 `core`。`tools/verify-device.ps1` 的 26 项里有体检相关
  断言、`boot late` 的失败日志也靠它点名，删命令等于把真机验收和排障能力一起删掉；命令行里
  `keylens-core doctor` 随时可跑。
- 判断依据：一个「点了也不知道该做什么」的页面比没有更糟；但「机器自己体检」这件事本身有价值，
  只是应该由工具链在验收时做，而不是让用户点。

## 22 keybox 到期：别等它过期了才发现

### 22.1 问题

keybox 有明确的到期时间（本机 `integritybox.xml` 的叶证书 2026-12-04 到期）。到期这件事是
**时间驱动**的：文件内容、mtime 都不变，而 hook 只在文件变了才重读，所以原来那条路是——

- 运行中的 keystore2 完全不感知到期，继续拿过期的链签，`status` 也照样报 `strong_ready=true`
  （它只判「根是 Google、链完整」，没判有效期）；
- 直到下一次重启 keystore2 或重启手机，hook 重读文件时若证书已过期，才算「这把不能用」；
- 用户看到的只是「某天起 Play 完整性突然掉档」，没有任何一条日志说明原因。

2026-11-30 的实验取证（删 keybox、冷启动、再放回）也证实了这一点：运行态永远不会自己发现，
只有重注入才会重新判断。

### 22.2 实现

| 位置 | 改动 |
| --- | --- |
| `native/keymint_hook.cpp` | 新增 `WatchExpiry()` 线程：每 60 秒 `kl_km_not_after(ta)` 读叶证书 `not_after`，过了就 `LOGE("keybox expired at … (now …): attestation will fail until a new keybox is imported and keystore2 restarts")`，6 小时内不重复刷；同时重写 `.kl-status`，新增 `expired=0/1` 字段 |
| `core/src/keybox.rs` | 新增 `chain_ready(chain, now_ms)`：`google_root && linked && not_after > now`；`verify` 与 `status` 共用 |
| `core/src/cmd/status.rs` | `keybox` 对象加 `expired`；`strong_ready` 改用 `chain_ready`（过期即 `false`） |
| `core/src/cmd/diag.rs` | 过期行从 warn 改成 `bad`：`已过期 N 天` + 提示「换一份 keybox，再重启 keystore2（或重启手机）」 |

**不改变路由**：到期后不把请求打回真 TEE。理由写在 `WatchExpiry()` 的注释里——已建在软件 TA
里的密钥一旦被踢回真 TEE，会直接报「密钥不存在」，比「用过期链继续签」更难排查；而且用户
只要补一份新箱、重启 keystore2 就恢复，不需要模块替他做决定。

### 22.3 真机验证

设备时钟是唯一的杠杆（fixture 里的过期箱会被 `boot late` 的选箱逻辑还原，手动注入又被
SELinux `ftruncate errno 13` 拦下）。所以做法是：`adb shell date 120512002026.00`
把机器拨到 2026-12-05，等一个检查周期，再拨回来。

```text
# 拨快之后 15 秒
E KeyLensHook: keybox expired at 1796381660754 (now 1796443215170): attestation will fail
  until a new keybox is imported and keystore2 restarts
$ cat /data/misc/keystore/.kl-status
not_after=1796381660754
expired=1
$ keylens-core status            # keybox 段
{"selected":"integritybox.xml","days_left":-1,"expired":true,"strong_ready":false,…}
$ keylens-core doctor
bad keybox: 已过期 1 天 // 出证会失败：换一份 keybox，再重启 keystore2（或重启手机）
```

拨回 2026-11-30 18:48 并重启 keystore2 后：`.kl-status` 变 `expired=0`，`status` 回到
`days_left=4, expired=false, strong_ready=true`，`doctor` 回到 `bad=0 warn=3`，
Play 完整性 3/3（重启 GMS/Vending 后复测）。

### 22.4 还没做的

- 到期后**不会**自动换成池里另一份还没过期的箱——`keybox-prune` 要在下一轮 `boot late`
  （最多 6 小时）才把过期箱挪进 `expired/` 并选新的，那之前仍在用过期链；
- 没有「到期前 48 小时提醒」这类主动通知（只有 `doctor` 的 warn 与 WebUI 的 `days_left`）；
- 到期日晚于 12-04 的真实场景只能等真到期那天再验一次，本节证据是时钟前移得到的。

## 23 命令收口：51 → 47（2026-11-30）

界面的两档已经并成一套，剩下的冗余在**命令层**：有四条命令界面上没有任何入口，
各自还有一个「同类命令已经回答了这件事」的替身。删掉的是入口，不是能力：

| 删掉 | 为什么 | 现在用谁 |
| --- | --- | --- |
| `icons` | `core/src/cmd/targets.rs` 里一直是 `=> Ok(J::obj())` 的空壳 | 界面自己从桌面缓存取图标 |
| `target-meta` | 只回 `pkg/uid/installed/selected/fixed`，名单行里都有 | `targets` |
| `keybox-read` | 把池里 XML 原文吐给界面，没有界面消费 | `keybox-pool`（有什么）+ `keybox-verify`（能不能用） |
| `backend-info` | 文件头写着「给老界面用的宽表」，关于页只挑 8 个字段 | `status` |

`keybox.rs` 内部的 `read()` 保留（`verify`/`bind`/`next` 还在用），删的只是命令入口。
`关于` 页原来那张「KeyMint HAL」宽表改成「运行状态」：版本、keystore pid 与注入态、
HAL 版本与门禁、keybox 剩余天数、名单条数，全部来自 `status`。

一并删掉 `capture-core.sh`（`tools/` 下的零引用脚本，且它调用的正是上面删掉的命令）。

验证：`cargo test` 95 项（注册表断言 51 → 47）、`ui-render` 43 项、`doc-check` 157 处、
全量构建与真机 `verify-device` 32 项 fail=0（装机后 `contract` 回 47 条）。

### 23.1 还没删、但值得讨论的

- `keybox-bind` / `keybox-bind-list`（按 uid 用不同的箱子）：原生侧 `ta_for_call()` 与
  `.kl-keybox-map` 就是为它存在的，删它要动 native；且「一个池养多个箱子」本身是真需求，
  不建议为了少两条命令动它；
- `store-check`：`spoofSignature` 做掉之后它更像「诊断」，但它是唯一能回答「这台机器的商店
  是不是被重签过」的入口，删了换机时就没法判断要不要开 `spoofSignature`；
- `boot-source` / `auth-token`：两个策略开关，`strict`/`keybox` 是默认且安全的一档，另一档
  是逃生口；删逃生口比删诊断更危险。

## 24 命令面第二轮收口：47 → 31（2026-11-30）

§23 删的是「界面上没有入口」的命令。这一轮按用户给的两个参照重新划了一遍**功能面**：

- [AlwaysStrong](https://gitlab.com/Evokerr/AlwaysStrong)：用户可见的只有一个 Action 按钮
  加一页 Advanced（导入指纹、翻转 PIF 开关、加自定义目标、换 keybox、Reset），剩下的
  每小时自动刷新；
- [OhMyKeymint](https://github.com/ITxiao6666/OhMyKeymint)：恢复的是 AOSP Keystore/KeyMint
  本身，配置是两个 TOML 加替换 `keybox.xml`，没有备份、没有应用内更新器、没有体检页。

两者都**没有**：备份与回滚、应用内更新器、兼容自检、环境审计、RKP 现状、商店诊断页、
按应用身份 profile。这些不是「出证必需」，是排障与便利；保留它们只会在换机/出问题时
多出几条要维护的路径。于是删掉 16 条：

| 删掉 | 为什么 | 现在用谁 |
| --- | --- | --- |
| `env` | 把 `build.prop` 与环境变量原样吐给界面，只有关于页的一半字段在用 | `status` |
| `compat` | 8 项里 3–4 项与 `doctor` 同源，真正独有的是架构与 SDK | `doctor`；换机判断并入 `tools/verify-device.ps1` |
| `store-check` | `spoofSignature` 已经能把假签名改回原版，它退化成「这台机器要不要开」的一次性判断 | 换机时看 `doctor` 的商店行 + `spoofSignature` 开关 |
| `rkp` | 只打印 RKP 现状；本模块从不拦截 RKP（芯片信任根在出厂钥匙里） | 无需命令 |
| `audit` | 模块侧留痕自查，结果只在构建验收里看 | `tools/verify-device.ps1` 的权限/属性断言 |
| `attest-log` / `boot-hash` | 出证审计与启动度量摘要，排障时才看 | 运行日志（`log`）+ `keybox-verify` |
| `backups` / `backup-create` / `backup-restore` / `backup-delete` | 备份 `/data/adb/keylens` 的便利功能，与「出证能不能成」无关 | 手动 `adb pull`（模块目录 0700，本来就要 root） |
| `update-fetch` / `update-install` | 应用内更新器；参照方案都交给 root 管理器就地更新 | 重新刷模块压缩包 |
| `profile-list` / `profile-save` / `profile-delete` | 按应用覆盖身份字段。**按应用 keybox（`keybox-bind`）保留**，身份按应用覆盖去掉 | 全局 `identity-save`（2026-12-02 曾以一条 `profile` 命令部分回补，当晚又删除，见 §29） |

保留的 31 条分成六块：状态与契约（contract、status、doctor、pi、log、clear-log）、
名单（targets、apps、restore-apps、remove-apps、autosync）、身份（identity、identity-save、
identity-scope、identity-refresh、props）、keybox 13 条、两个策略开关（auth-token、
boot-source）、`keys`（换箱后重签旧链，换箱必需）。

代价（明确写下来）：换箱后没有应用内「重签旧链」之外的批量操作入口（`keys` 仍在），
出证审计只能看运行日志，换机前没有一条命令给「这台机器能不能用」的结论（`doctor` +
`verify-device.ps1` 分担）。如果以后要恢复，`git log` 里这两条提交是完整的回滚点。

验证：`cargo test` 81 项（注册表断言 47 → 31）、`ui-render` 40 项、
`webui-boot-check` 3 种通道形态、`doc-check` 通过、真机 `contract` 回 31 条、
`verify-device.ps1` 26 项 fail=0。

## 25. 界面重做：MD3 Expressive，风格照 Opticon（2026-11-30）

上一版的界面是「MD3 基础色 + 青绿主色 + 顶部标题栏 + 等宽底栏」，能用但平；用户要求
「完全重构 md3e 界面，风格参考 `D:\Github Repositories\Opticon`」。Opticon 是一个
Compose 应用，用 `MaterialExpressiveTheme`，它的语言是：大圆角卡片（28dp）+ 1dp
`outlineVariant` 描边、悬浮药丸导航（52dp 行高、6dp 内边距、滚动时收起）、分组行
（首行上圆角/末行下圆角、组内 2dp 缝）、组标题用 primary 色、强调用色块而不是彩色描边。

### 25.1 实现方式：手写 DOM，不用 md3e-web 自定义元素

`tools/md3e-build/` 里确实装好了 `@materialwebunofficial/md3e-web`，但 `tools/ui-render.mjs`
跑在 `tools/ui-dom.mjs` 这个**假 DOM** 上，注释里写明「没有 shadow DOM / 自定义元素依赖」：
自定义元素在假 DOM 里不会 upgrade，shadow root 里的文字也读不到，40 项断言会集体失效。
所以这一版是**照 Opticon 的令牌与形态手写 DOM 组件**（`webui/src/ui.js` 增加 `hero()`、
`tile()`、`menuRow()`、`groupRows()`），样式仍是一份 `webui/src/style.css`，打包进单文件页面。

### 25.2 令牌与组件

- 色板：品牌换成 Opticon 的樱粉 + 墨（浅色 `primary #a23a60`、`surface #fff8f8`、
  容器 `#fff1f3 → #f0e0e4`；深色 `primary #ffb1cb`、`surface #1a1114`、容器
  `#221a1d → #3c3336`），另有 `success` / `warning` 两组容器色专给状态用。
- 形状：`8 / 12 / 16 / 20 / 28` 五档，卡片默认 28；导航药丸 32。
- 卡片：`surfaceContainerHigh` + `1px rgba(outlineVariant, .38)`，**不用阴影分层**；
  深色下靠描边分辨边界。
- 外壳：顶栏是粘性大标题（滚动 18px 后压扁成 17px 并补一条分隔线），底栏是悬浮药丸
  （`64px` 高、`max 440px` 宽、`:active` 缩放 0.96、向下滚 72px 后整颗位移+缩放到 0.94 收起，
  回到顶部再放出）。
- 组件：`kl-card` / `kl-hero`（色块 + CSS 光晕，替代 Opticon 的大图标水印）/
  `kl-entries` 分组行 / `kl-fold` 折叠 / `kl-stat` / `kl-step` / `kl-chip` / `kl-badge` /
  按钮四态（filled/tonal/text/outline + compact 32px）/ `kl-switch` / `kl-sheet` /
  `kl-toast`（反色页底提示，浮在导航之上）。
- 页面：首页 = 结论 hero（运行状态 + 三绿 chips）→ 上手两步 → 关键指标 → 三绿就绪 →
  快捷操作 → 需要留意 → 入口；其余四页沿用原有结构，只是换成新原语（`pageHead('', 副标题)`
  交给顶栏显示页名，列表容器改用 `kl-entries` / `kl-kb-list`，不再「卡片套卡片」）。

### 25.3 新增两道界面护栏

- `tools/ui-style-check.mjs`：扫 `webui/src` 里出现的 `kl-*` 类，逐个对 `style.css` 的选择器，
  JS 用了而 CSS 没有就**构建失败**（重写 700 行样式时最容易漏的就是这一类）。已挂进
  `tools/build.sh` 的「界面自检」段。
- `tools/ui-layout-check.mjs`：用无头 Brave（`--headless=new` + `--remote-debugging-port`）
  真排版一遍，走 CDP 逐页量 —— 横向溢出、药丸导航是否在视口内/是否压住最后一行、
  点击目标（导航 44 / 图标按钮 40 / 紧凑按钮 32）、最小字号 ≥11px、五个取样选择器的
  WCAG 对比度 ≥4.5；`--shot` 会把每页截图写到 `build/shots/`，`--dark` 与 `--width` 可切
  深色与窄屏。模型看不了图，所以图给用户看，达标与否靠这些数字。

### 25.4 验证

- `ui-render` 40 项通过（断言「身份页 · 从更多可进」从找标题改成找副标题，因为页名已交给顶栏）；
  `webui-boot-check` 3 种通道形态通过；`ui-style-check` 166 个 JS 类全部有样式。
- `ui-layout-check`：412×915、360×915、320×915 三档，浅色与深色各 6 页 —— 全部通过，
  最窄 320px 无横向溢出，导航 827–891 落在视口内，最小字号 11px，取样对比度 6.05–13.85。

### 25.5 没做的

- 没在真机上用眼睛看过渲染结果（只有布局数字 + 截图）；深色/浅色都按系统走，没有做
  「跟随壁纸取色」（WebUI 拿不到 Android 的动态色）。
- 没引 md3e-web 的组件（理由见 25.1）；如果以后 `ui-render` 换成真 DOM（比如 jsdom），
  可以考虑直接上官方组件。

## 26 对着 OhMyKeymint 的代码补两项：PKCS#8 curve 校验、早启状态重放

### 26.1 为什么去读它的源码

前面跟 OMK 的对比只读过 README 和配置，被指出「你甚至都没读它们的代码」之后，
把 `qwq233/OhMyKeymint` 整仓拉下来读了一遍（取码方式：`codeload.github.com/<owner>/<repo>/tar.gz/refs/heads/<branch>`
在 Windows 侧 `curl.exe` 能直连，WSL 里对 github 的 TLS 一直是被重置的）。
读下来确认了两件事：一、它的架构是**替换整个 keystore2**（`src/keymaster/` 下有 db / permission /
super_key / maintenance / metrics 一整层，5 万行级），不是像我们这样换 HAL 设备；
二、我们这边确实有两条**具体**的语义缺口，都能在几百行内补齐，于是照它的思路（不抄代码）
在自己代码里重写。

### 26.2 PKCS#8 EC 导入：curve OID 必须一致

`common/src/crypto/ec.rs` 的 `nist_key_der` 原来只做一件事：内层 SEC1 没写 `parameters` 时补上
外层 PKCS#8 的 curve OID。问题在于**内层写了的时候不校验**——外层 P-256、内层 P-384 的畸形输入
会被当作 P-256 密钥收下（密钥其实是 P-384 的标量）。现在：

- `fn nist_key_der(key_info: &pkcs8::PrivateKeyInfo, curve_oid: pkcs8::ObjectIdentifier)`，
  内层 `parameters` 存在就看它是不是同一个 OID，不是就 `ImportParameterMismatch`
  （错误信息里带两个 OID）；只有 `None` 才补参数。
- 真机验证（`bin/keylens-km-selftest import <keybox.xml> <pkcs8.der>`，构造器见
  `build/pkcs8-patch.mjs`）：内层无参数 → `import=ok`；内层 P-256 一致 → `import=ok`；
  外层 P-256 + 内层 P-384 → `import=fail error=ta error code -44 (ta: Hal(ImportParameterMismatch,
  "SEC1 curve OID ObjectIdentifier(1.3.132.0.34) does not match the PKCS#8 curve OID
  ObjectIdentifier(1.2.840.10045.3.1.7)"))`。

### 26.3 早启状态：keystore2 重启后要能重放

`EARLY_BOOT_ONLY` 的密钥在整机离开直启之后必须报 `EARLY_BOOT_ENDED`。框架只会调一次
`IKeyMintDevice.earlyBootEnded()`，而 keystore2 可能在这之后重启（我们注入、watchdog 重注入、
用户清缓存都会），新进程拿不到那次调用 → 原来那个进程内的 `bool` 会重置成 false，
直启期创建的密钥又能用了。OMK 的做法是把状态落到存储里、在 device 初始化时重放；我们照此：

- 落盘标记 `keystore/.kl-early-boot`（`schema/paths.json` 新增 `early_boot` 条目，
  `node tools/gen.mjs` 生成到 `core/src/gen/paths.rs` 与 `native/keylens-km/include/keylens_paths.h`）。
- `core/src/boot.rs`：`early()`（post-fs-data，新一轮开机）删标记；`late()`（`sys.boot_completed`
  之后）写 `ended` —— 开机流程本身就是「早启已结束」的最好证据。
- `native/keymint_local.cpp`：`earlyBootEnded()` 先 `MarkEarlyBootEnded()` 再转发；`KlDevice`
  构造末尾读标记，存在就 `early_boot_ended_ = true` 并记一行
  `early boot: replayed from marker (keystore2 restarted after early boot ended)`。
- `KlDevice` 是**首次 KeyMint 事务时惰性创建**的，所以这行日志出现在第一次真实密钥操作，
  不是注入时（排障时别以为没生效）。
- 真机：`boot late` 之后标记存在（`-rw------- keystore keystore 6 字节`，内容 `ended`）；
  `kill keystore2` 等 watchdog 重注入，`keystore_cli_v2 generate --name=kl-earlyboot-test` 成功，
  同一次操作日志里出现重放行。反例（删标记再重启）复现不出来——watchdog 在 keystore2 重启时
  会跑 `boot late`，标记又写回去了；这是设计上的安全网，真正的「新一次开机不重放」由
  `boot early` 删标记保证。

### 26.4 keybox 到期后自动换箱（watchdog 5 分钟一查）

`native/keymint_hook.cpp` 的 `WatchExpiry` 只负责**报**（过期后每 6 小时一条 ERROR，不动路由：
打回真 TEE 会让已建密钥直接失败，比继续用过期链更难查）。换箱得由 root 侧做，所以：

- `keybox-pool` 增加两个字段：`expired`（生效箱按 `.kl-status` 的 `not_after` 判，过期了没）
  与 `spare_ready`（池里除生效那条之外，还有没有没过期的）。
- `native/keylens-watch.cpp` 新增 `WatchKeyboxExpiry()`：每 5 分钟跑一次 `keybox-pool`，
  `expired=true 且 spare_ready=true` 才跑 `boot late`（prune → apply_selection → 重新注入），
  30 分钟内最多一次。没有备用箱就什么都不做——那本来也换不了。
- 真机验证：把 `.kl-status` 的 `not_after` 改成过去、池里放一份不同内容的备用箱
  （`tests/fixtures/keybox-tricky-aosp.xml`）后，20 秒间隔的临时构建在 35 秒内打出
  `KeyLensWatch: keybox expired and the pool has a usable spare; rotating` +
  `keybox rotate boot late exit=0`；随后恢复池、重启 keystore2，`.kl-status` 回到真实
  `not_after=1796381660577`、`expired=0`。正式构建的间隔是 5 分钟。

### 26.5 没做的

- authToken 没有照 OMK 的「用配置里的 HMAC key 重算 MAC」改：那把 key 在 OMK 里是它自己
  生成的配置项，而我们 TA 的 `device_hmac` 来自 shared-secret 协商/真 TEE，软件 TA 拿不到；
  自己用别的 key 重算再让自己验，和现在 relaxed 模式跳过校验等价，没有功能收益。
- isolated 进程没有改成读 system_server 的 `ProcessRecordProto`：hook 在 keystore 域里，
  没有权限打开那个 socket；现有 `IsolatedHostUid()` 已经覆盖用户 0 与副用户的
  `/data/user/<n>/<pkg>`。
- ML-DSA（OMK 支持 PQC）、每安全级别一份 keybox 也没做——前者没有应用在要求，
  后者我们只有 TEE 场景。

### 26.6 验证汇总（2026-11-30 23:05，commit 152e2da）

| 项 | 结果 |
| --- | --- |
| `cargo test`（core） | 82 passed（新增 `show_reports_expiry_and_usable_spare`） |
| `doc-check` | 180 处引用通过 |
| 全量构建 | zip 3206039 字节 sha256 `30a1cebfff2cb41008e0dcc734395e9d8488d64571ec400dae7952e0d5ac2ce2` |
| `install-device.ps1` | 热更成功（keystore2 重注入，库从映射卸载后 unlink） |
| `verify-device.ps1` | total=26 fail=0 warn=4 |
| `doctor` | 23 项 bad=0 warn=3 |
| `keybox-pool` | `expired=false`、`spare_ready=false`（池里只有 1 份，到期也换不了） |
| `node tools/pi-play.mjs --wait 45` | **play: 3/3 [BASIC DEVICE STRONG]** |
| `.kl-early-boot` | `-rw------- keystore keystore`，内容 `ended`；watchdog 在跑 |

## 27 底栏四项：主页 / 功能 / 日志 / 设置（2026-11-30）

### 27.1 为什么改

上一版底栏是「首页 / 名单 / 证据 / 更多」——三个格子给的都是具体管理面，第四个「更多」里
又塞了身份、日志、设置、关于四个入口。用户的要求是「改为主页 功能 日志 设置 四个」：
把「管理面」和「系统面」分开，底栏只保留四类动作，具体管理面收进「功能」。

### 27.2 布局

- 底栏（nav: true）：home 主页、features 功能、logs 日志、settings 设置；
- 二级页（nav: false，仍可路由）：targets 名单、identity 身份、evidence keybox 与出证；全部从
  「功能」进，页头左侧返回键回「功能」（doctor 体检页已于 §21.5 删除）；
- 「关于」不再是独立页，并进「设置」的最后一段（少一次跳转）；
- 「更多」这个概念整个删掉，原来的 more.js 也随之删除。

### 27.2.1 一个功能只能有一个入口

用户的下一句要求是「每个功能都应只有一个入口」，所以主页改成只做状态展示、不做跳转：

- 删掉主页的「快捷操作」（重新体检、复检 keybox）——这两件事分别只属于「功能 → 体检」
  （该页后来整个删掉，见 §21.5）与「功能 → keybox 与出证」；
- 删掉主页底部的「入口」清单（身份伪装 / keybox / 目标名单），它和「功能」页重复；
- 首页原来的「上手两步」改成只报进度的只读行（kl-step-static，无手型光标、不可点），
  文案写明「在『功能 → …』里做」，不再作为第二个入口；
- 主页曾保留「重新自检」；2026-12-01 连同体检页一起删除，三绿改为 hero 上的只读徽标（§21.5）。

### 27.3 文件

| 文件 | 改动 |
| --- | --- |
| webui/src/pages/features.js | 新增：三个入口（目标名单 / keybox 与出证 / 身份伪装） |
| webui/src/pages/logs.js | 新增：从原来的「更多 → 日志」搬出来，作为一级页，无返回键 |
| webui/src/pages/settings.js | 新增：外观 + 启动属性伪装 + 关于（原「更多 → 设置 / 关于」合并） |
| 原 doctor 页（webui/src/pages/doctor.js） | 曾从「更多 → 体检」搬出来，2026-12-01 整个删除（§21.5） |
| 原 webui/src/pages/more.js | 删除（入口列表与二级页分发都不再需要） |
| webui/src/pages/home.js | 删 quickActions 与 shortcuts；onboarding 变成只读的 setupStatus |
| webui/src/app.js | TABS 改成四项 nav: true + 四项 nav: false；删掉 SUB_TITLE |
| webui/src/ui.js | 图标表新增 apps（四宫格），给「功能」用 |
| webui/src/style.css | 新增 .kl-step-static（只读步骤行不要手型光标） |
| webui/src/pages/targets.js、evidence.js | 页头加返回键（回「功能」），标题改成「目标名单」/「keybox 与出证」 |
| webui/src/pages/identity.js | 返回键目标 more → features |
| tools/ui-render.mjs | 用例改成 features / logs / settings；底栏断言四项；新增「首页不再给功能入口」两条 |
| tools/ui-layout-check.mjs | ROUTES 换成新路由（体检页删除后是七个） |

### 27.4 验证

- node tools/ui-render.mjs → 51 项通过（底栏四项文案、功能页三入口且无体检、首页无入口、
  身份/证据/设置可达、名单页写命令往返、返回键 13 项）；
- node tools/ui-style-check.mjs → js 166 类全覆盖（css 189 类，24 个是伪状态/Badge 变体，正常）；
- node tools/ui-layout-check.mjs → 8 页 × 412/360/320 × 浅深全部通过；
- node tools/webui-build.mjs → module/webroot/index.html 112461 字节；
- 全量构建 → dist/KeyLens-v5.0.0.zip；装机热更后 verify-device 见提交说明。

### 27.5 没做的

- 没有给「功能」页加分组标题（四个入口一屏放得下，加分组反而多一层视觉噪音）；
- 没有做底栏图标之外的过渡动画；
- 「日志」页保留「清空日志」按钮：它是排障动作，留在页内比收进设置更顺手；
- 首页只读展示状态：三绿徽标来自 `pi`、运行态来自 `status`，不再有任何「去体检看看」的入口。

### 27.6 返回键：历史栈必须和层级一一对应（2026-12-01）

这个功能改了三版，前两版都是同一个根因没修干净：**浏览器历史栈的 index 和页面的层级
对不上**。先是 `pushHash()` 只用 `replaceState`，压根不压栈，任意页按返回都会退出 WebUI；
第二版改成「退一格回上一页」，虽然能回退，但平级切换用 `replaceState`、回主页也用
`replaceState`，栈里就留下「已经是主页、但还能再退一格」的幽灵记录——在主页按返回只会
退一格回到同一个主页，按几次都没退出管理器，看起来像「一直持续返回主页」。

最终模型（`webui/src/app.js`）：页面分三层，**历史 index === 层级**。

```
主页 (0)
├── 功能 (1) ── 名单 / keybox 与出证 / 身份 (2)
├── 日志 (1)
└── 设置 (1)
```

- `depthOf(state)`：主页 0、底栏其余三页 1、功能下的二级页 2；`parentOf(state)`：二级页 →
  `features`，底栏三页 → `home`；
- 往深一层：`pushState`；平级：`replaceState`；**往浅了：`stepUp()` 用 `history.go(-k)` 真的
  退回去**（k = 层级差），退完才渲染，主页因此永远停在 index 0；
- `back()` 记下 `backWant` 再 `history.back()`；`onPopState()` 处理 `upHops`（多格上跳时只在
  最后一格渲染）并校正落点，落在更浅的祖先则接受；
- 主页的 `back()` 直接 return，退出交给管理器 —— 此时 `canGoBack()` 已经是 false；
- `seedHistory()` 首次渲染后把地址规整成 `#/home`，深链接进二级页时再压一格。

自检（`tools/ui-render.mjs` 55 项，返回相关 13 项）：底栏进功能压历史、二级页退回功能页、
功能页退回主页、主页按返回不动、平级切换不涨历史、日志/设置退回主页、**主页没有残留历史
（len=1，一次就能退出）**、二级页时 len=3、逐级退回后 len=2 → 1。假 DOM（`tools/ui-dom.mjs`）
为此补了 `history.pushState / replaceState / back / go` 与 `popstate` 派发。

真机侧：`verify-device` 26 项 fail=0 warn=4；能不能真正拦住硬件返回仍取决于管理器的 WebView
是否在自己 onBackPressed 里先 `canGoBack()`（KernelSU 的 WebView 是标准的，会先 goBack）。

### 27.7 导入 keybox 不再静默顶掉生效箱（2026-12-01）

跑 `tools/keybox-import.ps1` 做一次自检时发现的：那份脚本还在调已经合并掉的 `keybox-import`，
改成 `keybox-save` 之后顺手跑了一遍真机，结果把池里一份过期、根还是 AOSP 软件根的箱子导进去——
**它立刻成了生效箱**。再晚一步重启 keystore2，STRONG 就会无声掉掉（过期箱还会被 hook 把
`not_after` 补成 now+1h，事后从 `.kl-status` 根本看不出来）。

`core/src/keybox.rs` 的 `store()` 原来无条件 `activate()` 并把新条目写成 `selected: true`。
现在只有**根是 Google + 链连续 + 叶未过期**才启用，否则只写进池、保持原有选中项不变，返回里给
`activated: false` 与一句人话警告；界面 toast 分成「已启用 X」与「已放进池里但没有启用：<原因>」。

- 测试 `unusable_keybox_is_stored_but_not_activated`（用 `tests/fixtures/keybox-tricky-aosp.xml`
  这份过期 AOSP 箱，断言不写生效文件、池里条目的 `selected` 为 false），`cargo test` 83 项；
- 同时修掉 `core/src/pi.rs` 里「补链：跑 keylens-core keybox-import」这句过期提示；
- 真机验证：`tools/keybox-import.ps1 -File tests/fixtures/keybox-tricky-aosp.xml` 回
  `{"saved":true,"activated":false,…,"warning":"已放进池里但没有启用：…"}`，`keybox-pool` 里原来的
  `integritybox.xml` 仍是 selected + active，测试箱用 `keybox-delete` 删掉即可。

### 27.7 深链接被 onPopState 打回主页（2026-12-01）

一直没被发现的原因：底栏按钮走 `go()` → `pushState` + `apply()`，从不派发事件；只有「直接改地址栏 hash」
（深链接、浏览器前进、WebView 恢复页面）才会走到 `popstate`。

- 根因：`location.hash = '#/features'` 在浏览器里会**同时**派发 `hashchange` 与 `popstate`。
  `hashchange` 先把页面渲染成功能页，紧接着 `onPopState()` 拿它当「返回」，算出
  `want = parentOf(current) = 'home'`，落点 `features` 既不等于 want、深度也不更浅，于是走
  「校正落点」分支 `pushHash('#/home')` + `apply(home)` —— 任何深链接都被顶回主页。
- 修法：`onPopState()` 只保留「一次性上跳」（`upHops`）的处理，其余一律 `route()` 按地址渲染。
  历史栈与层级对不上这个毛病早在 §27.6 就用「index === depth + stepUp」治好了，靠 popstate 兜底
  反而制造了上面这个 bug。`apply()` 自己会比对 `current`，所以和 `hashchange` 撞上不会重复渲染。
- 自检为什么漏了：`tools/ui-dom.mjs` 的假 DOM 里 `location.hash` 只是普通属性赋值，既不压历史也不
  派发事件，所以「改 hash 翻页」在自检里从来没被执行过。现在给它真的 `location` 对象（getter/setter）
  —— 赋值会压一条历史、再依次派发 `hashchange` 与 `popstate`，与 Chrome 行为一致；空 hash 不会被
  补成 `#`。
- 回归测试：`tools/ui-render.mjs` 新增「深链接 · 改 hash 真的翻页」「深链接 · 换一处仍然翻页」，
  自检 51 → 53 项。
- 布局体检同步加严：卡片（`.kl-page > .kl-section, .kl-page > .kl-card`）左右边缘必须只有一种值、
  相邻卡片竖向间距只允许两种且都在 8–32 之间、行首标签左边缘最多两种、字号不许出现非 0.5 的步进；
  每页输出「块 / 间距 / 行首」三个数字，跑通时不再是一句空话。

### 27.8 界面保真度对齐 Opticon（2026-12-01）

起因：「界面没学明白」——此前我只用几何探针和文本断言验证界面，从没看过渲染结果，也没读过
Opticon 的源码。取到源码（`D:\Github Repositories\Opticon`，Kotlin/Compose）后按真实规格重做了一遍。

- 色板：四个色块（`:root` / `prefers-color-scheme: dark` / `data-theme=light` / `data-theme=dark`）
  全部换成 `ui/theme/Theme.kt` 的精确值（浅 `primary #9C4067`、`onSurface #031019`、
  `surface #FFF8F8`；深 `primary #F9A8C4`、`surface #1A1114`）。
- 字号：MD3 只有整数档，界面上所有 `13 / 13.5 / 12.5 / 11.5 / 15 / 17 / 19 / 26` 全部归一到
  `11 / 12 / 14 / 16 / 22 / 28`（顶栏标题 28、折叠 22、页面标题 28、正文 16/14）。
- 卡片不再描边：Opticon 全仓只有底栏药丸用 `BorderStroke`（`outlineVariant@0.38`），
  卡片靠 `surfaceContainerHigh` 与背景区分；行分组用「28 dp 首行 / 8 dp 中间与末行」的
  分段圆角，组内间距 2 dp。
- 底栏改成 Opticon 的**展开式药丸**：未选中项只有 44 dp 圆形光晕 + 24 dp 图标（宽 52），
  选中项横向展开显示 13 sp/600 文字（宽 100 = 52 + 8 + 28 + 12），药丸圆角 32、内边距 6、
  项间距 4、阴影 elevation 4。
- 顶栏成为**唯一标题源**：二级页标题（目标名单 / 身份伪装 / keybox 与出证）、返回箭头都由顶栏
  提供，页内不再画大标题（原来一屏两个 26–28 sp 标题）。二级页不占底栏格子，但底栏停在父页
  「功能」上（Opticon 进二级页时不切换 tab）。
- 自检：`tools/ui-render.mjs` 的断言从 `viewText()` 改 `bodyText()`（标题已搬到顶栏之外），
  新增 `build/nav-probe.mjs` 量药丸几何与展开状态；`ui-style-check` 159 js / 191 css 类。
- 真机实测：主页面板项宽 `100 / 52 / 52 / 52`、halo 44、图标 24、圆角 26/32、选中背景
  `#FFD8E6`；`#/targets` 顶栏标题「目标名单」、返回键可见、底栏「功能」高亮；
  `ui-render` 53 项、`ui-layout-check` 7 页 × 412/320 × 浅深全过、`verify-device` 26 项。

### 27.9 动态取色与底栏拖拽（2026-12-01）

**动态取色**：上一轮我说「WebUI 拿不到壁纸调色板」，被用户当场否掉——系统确实有可读通道。

- 数据源：`dumpsys overlay --verbose` 里 `IDMAP OF ...com.android.systemui:dynamic` 段，每行形如
  `0x0106005e -> color 0xffaad6fe (color/system_primary_container_light)`，真机 188 个角色
  （light + dark 各 94）。`com.android.systemui:dynamic` 本身只有 160 字节，指向
  `/data/resource-cache/com.android.systemui-dynamic-*.frro`（二进制 FRRO，不含资源名），
  所以只能走 dumpsys，不能读文件。
- 备选通道（未采用）：`dumpsys activity service com.android.systemui/.SystemUIService` 的
  `ThemeOverlayController` 段有 `mMainWallpaperColor` 与五套调色板的 tone 表。
- `core/src/cmd/theme.rs`：只解析 dynamic 段（`com.android.systemui-accent-*` 这类映射要排除），
  角色名 `_`→`-`、颜色 `0xffRRGGBB`→`#RRGGBB`，输出 `{dynamic,source,roles,light{…},dark{…}}`；
  没有该覆盖层时输出 `{dynamic:false,reason:…}`，界面保持固定色板。
- `webui/src/dynamic-color.js`：读一次 `theme`，把角色铺成 `--md-sys-color-*`，四段 CSS
  （`:root`、`@media (prefers-color-scheme: dark)`、`html[data-theme="light"|"dark"]`，手动主题优先）；
  `outline-variant` 顺手换算成 `--kl-pill-border` / `--kl-hairline`（0.38 透明）。
  `boot()` 在建壳之前注入，首屏就是对的颜色。设置页有开关，关掉即撤回。
- 真机：`keylens-core theme` → `roles:188`、`light.primary=#366385`、`dark.primary=#aacae9`。

**底栏**：照 `OpticonApp.kt` 的 `FloatingNavBar` / `NavItem` 补两处。

- 活动格圆晕：Opticon 在图标底下垫一层 `surface@0.22`，我们之前没画。
- 整颗药丸可拖拽：`pointerdown` 即可起手（不必按在活动格上），越过 6px（Opticon 的
  `NavDragSlop`）才算拖动；拖动时源格 `secondaryContainer@0.42`、标签淡出、圆晕 0.25，
  目标格 `primary@0.12`、圆晕 `primary@0.22`、内容转主色；44px 幽灵光圈（`primaryContainer`）
  跟手预览目标页图标。松手按最近的一格换页，并吞掉随之而来的 `click`，否则一次拖动会跳两次。
- 无头浏览器实测（`tools/ui-layout-check.mjs` 新增 4 项，用 CDP `Input.dispatchMouseEvent` 真拖）：
  幽灵光圈 `44px | rgb(255, 216, 230)`、松手切到设置、松手后光圈移除、
  活动格圆晕 `color(srgb 1 0.972549 0.972549 / 0.22)`。

## 28. 按 PIF / TrickyStore / OMK 对齐能力面（2026-12-02）

起点是一次只读审计：先分清「架构差异」与「真缺口」。KeyLens 是**按 UID 把整条 KeyMint 请求路由
到软件 TA**，OMK 是**在 IKeystoreService 层逐方法拦截**；所以 OMK 的 `[intercept]` 十项开关、
`?`/`!` 双模式、Action 按钮这些东西换架构才能有，不属于本模块该抄的。真正缺的是三类：
**UI 没暴露已实现的能力**、**名单只有「要拦」没有「不拦」**、**发布/配置链没闭环**。

### 28.1 名单补排除语义（`deny-apps`）

- 新状态文件 `home/deny`（`schema/paths.json` 新增 `deny`），一行一个包名。
- `core/src/targets.rs`：`read_deny` / `set_deny`；`resolve_with` 先减 deny，全排除时快照写 `"0\n"`
  并返回 `"all-denied"`；`ensure_fixed_with` 对 deny 内的固定目标跳过补回；`autosync` 不加入
  deny 内的包并从名单剔除；`seed_list` 不写 deny 内的包。层级固定 **排除 > 固定目标 > 自动同步**。
- `core/src/cmd/targets.rs`：`deny_apps`（`list` / `add pkg…` / `del pkg…`，位置参数传进来后再按
  逗号拆）；`mutate`（restore-apps）会顺手 `set_deny(..., false)`，加入与排除互斥。
- 界面：名单页加「排除」页签、行尾排除按钮、`kl-pkg-off` 虚线行；排除 GMS/Vending 会让三绿失效，
  提示写在页面说明里。
- 单测 3 个：`deny_moves_package_out_of_targets`、`denied_uid_never_reaches_the_hook_snapshot`、
  `denying_everything_leaves_only_root`。

### 28.2 按应用身份覆盖（`profile`，2026-12-02 晚已删除）

- native 早就支持 `profiles/<包名>.prop`，但 core 与界面没有写入口——这是审计里
  「架构已有、入口没有」的典型。当晚按用户「只留必要的」把整条链路删除，见 §29。
- 当时新增的白名单模块：16 个身份键 + 8 个派生键；包名校验；保存时用指纹推导
  BRAND/PRODUCT/DEVICE/RELEASE/ID/INCREMENTAL/TYPE/TAGS；写前把旧文件备份成 `*.prop.bak`；
  目录 0700、文件 0600。单测 3 个（往返、指纹派生、拒绝坏包名与未知键）。
- 当时新增的命令实现：`profile` 一条命令同时承担 list / show / save / delete
  （`pkg=` 且无 `data`/`del` 是单查，`data=<b64>` 是写，`del=1` 是删）。
- 界面：身份页「按应用覆盖」分组，可新建（从已装应用里选）、编辑、删除；保存后提示重启该应用生效。
- 原则：**profile > 全局 > 作用域**；证词仍由全局身份决定。

### 28.3 商店两项伪装接到身份页（2026-12-02 晚已随身份精简删除）

`spoofVendingSdk`（把商店进程的 SDK_INT 报成 32）与 `spoofVendingFinger`（只换商店进程的
fingerprint）native 早已实现，当时只是把 `webui/src/pages/identity.js` 的 `SPOOFS` 表补进
「伪装项」组（当时还写了「开了以后商店按旧版行为工作，返回手势/登录/下载都可能变」的警示）。
当晚这两个开关连同上表的其它伪装项一起删除，native 侧改为固定行为，见 §29。

### 28.4 一次性迁移（`import-ts`）

`import-ts` 读 TrickyStore 的 `/data/adb/tricky_store/target.txt` 与 `keybox.xml`：包名并进
`targets`，keybox 走 `keybox-save file=` 落进池里（不自动切换），已存在的包与同名 keybox 跳过。
**只导入，不共用路径**——软链到 TS 的目录会和真 TS 模块互相踩。

### 28.5 发布链闸（`check-release.mjs`）

`update.json` 停在 v3.0.7 是准确的：GitHub 上最新 release 就是 v3.0.7（2026-11-04），v5.0.0 从未
发布。所以这次不伪造发版，只加一致性闸：

- `node tools/check-release.mjs`：通道版本**不得新于** `module/module.prop`；同版本时还校验
  `zipUrl` 文件名、`sha256` 与 `dist/` 里实际文件一致。`--strict` 要求两边完全一致，
  给 `publish-release.ps1` 发完版当门禁。
- `tools/build.sh` 与 CI 都跑默认模式；`publish-release.ps1` 在 `--write-root` 之后跑 `--strict`。
- `publish-release.ps1` 的 `-Version` 接受 `5.0.0` 或 `v5.0.0`：脚本统一补 `v` 前缀，否则会去找
  `dist/KeyLens-5.0.0.zip`，而构建产物叫 `KeyLens-v5.0.0.zip`。`-DryRun` 可以完整演练到
  `gh release` 之前，不需要凭据。

真发版仍然需要 `gh` 登录或 `GH_TOKEN`：`powershell -File tools/publish-release.ps1 -Version v5.0.0`
（本机 `gh auth status` 是未登录，所以这一步只能由有凭据的人做，或者先 `gh auth login`）。

### 28.6 本轮验证

- `cargo test` **97 项**（注册表断言 35 条；deny 3 个、profiles 3 个、import-ts 2 个、
  dispatch 覆盖 1 个、keybox 取箱 1 个）。
- `node tools/ui-render.mjs` 79 项；`ui-style-check`（162 js / 202 css 类）、`doc-check`
  （204 处引用）、`check-release.mjs`、`check-uninstall.mjs`（14 个 ks 文件全覆盖）通过。
- `sh tools/build.sh` 全绿：结构校验、AArch64 ELF 断言、`check-release`、`check-revoke`、
  `check-robust`、TA 单测交叉编译，产出 `dist/KeyLens-v5.0.0.zip`（3,227,379 B）。
- 真机（XQ-DQ72 / Android 17）：只热换了 `bin/keylens-core` 与 `webroot/index.html`
  （**没有**重启 keystore2、没有换注入库）；`contract` 回 35 条；`deny-apps`（默认 list）、
  `deny-apps add/del`、`profile`（空列表）、`import-ts`（找不到 TS 目录时给出明确用法）都冒烟通过；
  `verify-device.ps1` **26 项 fail=0**、warn=4（keybox 剩 1 天、17 个旧链、身份一致性、
  doctor 的 keybox 提醒，都是已知项）；`attest.selftest` 仍是「chain to Google root, ids echo ok」。
- 没跑 `pi-play.mjs`：本轮没动路由与证词路径，keystore2 进程与注入库都没换，判定的三绿由
  `attest.selftest` + `verify-device` 覆盖；真机三绿留到下次发版前跑一次。

### 28.7 踩到的坑：注册表/界面/夹具全绿 ≠ 真机可用

`deny-apps` 在注册表里、界面能调、`ui-render` 79 项全过、`cargo test` 全过，推到真机却回
`E_NOT_IMPLEMENTED 尚未迁移到 v5 核心`——`cmd::dispatch` 的 `match` 忘了加分支，而它落到
`other =>` 的兜底里静默变成「已登记未实现」。夹具回放与界面检查都只验证「界面发了什么命令」，
不验证「core 认不认这条命令」。

现在 `core/src/cmd/mod.rs` 有一个 `every_registered_command_has_a_dispatch_branch`：遍历
`registry::COMMANDS`，实际调用 `dispatch`（跳过三条联网命令），只要返回 `NotImplemented` 就失败。
它抓不住「分支存在但行为错」，但能抓住「注册了却没接」，这正是最贵的那类漏——
命令面现在是 35 条，而 shell 壳、WebUI、文档三处都按 `contract` 对拍，唯一没对拍的就是 dispatch 自己。

### 28.8 按应用补丁级别（2026-12-02 晚随 `profile` 删除，机制保留）

> 当晚删掉 `profile` 命令后，`.kl-uid-patch` 只剩全局 `default` 一行；hook 仍按 uid 查表，
> 未来若要恢复按应用补丁，只需 core 再写出 `<uid>` 行，native 无需改动。下面是落地时的记录。

主流实现里 TrickyStore 的 `security_patch.txt` 能按包分块；此前 KeyLens 只能全局设四类补丁级别，
`profile` 写了 `SECURITY_PATCH` 也只影响用户态属性，证词里仍是全局值。现在补上了出证侧：

- core 在写 `.kl-hal-info` 的同一处产出 `/data/misc/keystore/.kl-uid-patch`
  （`core/src/identity.rs::write_uid_patch`）：第一行是 `default` 全局四元组，其余行来自
  `profiles/<包名>.prop` 里显式写过的 `OS_VERSION / OS_PATCH / VENDOR_PATCH / BOOT_PATCH`；
  只写 `SECURITY_PATCH` 时按全局同一套规则推导 os/vendor/boot 三个值；没装的包不落行。
  和 `.kl-target-uids`、keybox 绑定表一样放在 keystore 私有目录——hook 读不到 `/data/adb`。
- TA 侧新增 `kl_km_set_patch_levels(handle, osv, osp, vp, bp)`，参数 0 表示该项不改。
  上游 `KeyMintTa::set_hal_info` 只在第一次设置时生效、`set_boot_info` 第二次会报
  `RootOfTrustAlreadySet`，所以不能靠它「每次出证换值」——第一版就是这么写的，真机上完全
  没有效果（证书里永远是全局值）。现在 `native/third_party/keymint/ta/src/lib.rs` 加了
  `override_patch_levels`，原地改写 `HalInfo` / `BootInfo` 里的补丁字段（ROT 的
  verified boot key / state / locked 不动），C API 只是它的薄包装。
- hook 在 generate / import / upgrade 三条出证路径上、紧贴 TA 调用之前按调用 uid 查表并推给 TA，
  推值与出证放在同一个互斥段里（`g_attest_mu`），两个应用并发出证不会互相串值；转发真 TEE 的
  分支不查表。

语义与 TrickyStore 一致的地方：按调用者 uid 生效、只影响证词、不改系统属性。
不一致但刻意保留的：没有 `no` / `device_default` 两个特殊值——留空即「沿用全局」，
比多一套字面量更好解释；`OS_VERSION` 的缺省仍是种子派生的 170000，不回落到真机值。

真机验证（XQ-DQ72 / Android 17，热换 `libkeylens.so` 后只重启 keystore2）：

- `.kl-uid-patch` 写成 `default 170000 202510 20251005 20251005` +
  `10099 170000 202401 20240101 20240101` 时，Play 商店（uid 10099）重新出证后
  attestation record 里读到 `osPatchLevel=202401`、`vendor/bootPatchLevel=20240101`；
- 只留 `default … 202510 20251005` 时，同一把 key 出证读到 `202510 / 20251005`；
- 删掉 profile 后文件自动回到全局 `202611 / 20261105`，`pi-play` 仍 3/3、
  `verify-device` 26 项 fail=0。

### 28.9 卸载自检（`check-uninstall.mjs`）

`/data/misc/keystore/.kl-*` 是运行期产物，卸载必须清干净，否则下一个模块或 app 侧仍可能读到。
以前靠 `uninstall.sh` 里手写 `rm -f` 清单，新增一个文件很容易漏——实际上这次就漏了
`.kl-uid-patch`，另外 5 个旧文件（`.kl-auth-mode` / `.kl-hook-state` / `.kl-attest.log` /
`.kl-boot-source` / `.kl-early-boot`）从来没在清单里。

现在 `tools/check-uninstall.mjs` 直接读 `schema/paths.json`，要求每个 `scope: "ks"` 的文件名都
出现在 `module/uninstall.sh` 里；`build.sh` 与 CI 都跑它。新增 keystore 运行期文件时，要么加
`rm`，要么构建直接失败。

### 28.10 keybox 取箱口径

`keybox-fetch` 原来「第一个通过校验的来源即采纳」，清单里若同时有短命箱和长命箱，先试到短的
就少活几个月。现在把每个可用候选都比一遍，只保存叶证书到期最晚的那一箱（`should_replace`），
与「换下一份」的 `pick_next` 口径一致；下载失败的来源照旧进 `rejected`，不阻塞后面的候选。

## 29. 身份精简：界面只留必要的（2026-12-02 晚）

用户看完「三绿靠什么」的解释后拍板：「多余的就删了吧」「就只留必要的」。最终落到两件事：
**界面只让用户填两项**，**文件里的其余字段由 core 按指纹目录补全**。native 没有跟着删代码——
试过，精简后的 `.so` 在真机上不注入，已整体回滚。

### 29.1 删了什么

- 身份白名单（界面可提交的键）：从 16 项缩到 `FINGERPRINT` 与 `SECURITY_PATCH` 两项。
  MANUFACTURER / MODEL / OS_VERSION / OS_PATCH / VENDOR_PATCH / BOOT_PATCH /
  DEVICE_INITIAL_SDK_INT / PROP_OVERRIDES 与六个 `spoof*` 开关、`SPOOF_SIG_SCOPE`、
  `IDENTITY_SCOPE` 都不再接受用户提交。
- 命令面 35 → 32：删 `profile`（按应用身份覆盖）、`identity-scope`（身份作用域）、
  `props`（属性伪装开关与查看）。`identity-refresh` 保留，只写两项。
- core：删 `profiles` 模块与命令、`props::show`（`props` 模块保留，boot/diag 还在用）、
  `identity::set_scope` 与 `refresh` 的 scope 分支；`.kl-uid-patch` 只写全局 `default` 一行。
- 界面：身份页重写为「当前身份 + 指纹 + 安全补丁 + 推导结果」四块；设置页去掉属性伪装开关；
  功能页入口改名「设备身份」。
- native **保持原样**（`identity.cpp` 仍是 1064 行的 HEAD 版，`sig_spoof` 源码仍在）。

### 29.2 两项输入怎么变成整套字段

- 保存时 core 用 `FINGERPRINT` 去 `<moddir>/webroot/identities.json` 找同一条目，把条目里的
  MANUFACTURER / MODEL / OS_VERSION / OS_PATCH / VENDOR_PATCH / BOOT_PATCH /
  DEVICE_INITIAL_SDK_INT 原样写进 `identity.prop`，再把 `spoofBuild/spoofProps/spoofVendingBuild`
  置 `true`。目录里没有的指纹：厂商/机型按 `brand`/`product` 推导，`DEVICE_INITIAL_SDK_INT` 留空。
- `SECURITY_PATCH=2026-11-05` → OS_PATCH `202611`、VENDOR_PATCH / BOOT_PATCH `20261105`；
  OS_VERSION 缺省 `170000`（Android 17）。
- **`DEVICE_INITIAL_SDK_INT` 是硬约束**：真机上把它去掉、或改成真机自己的 37，Play 完整性都会从
  3/3 掉成只剩 BASIC；必须是该机型出厂 API（Pixel 10 = 36）。这就是「不能只靠两项推导」的原因，
  所以目录条目的其余字段必须整条带进文件。

### 29.3 代价与边界

- `spoofSignature`、商店 SDK/指纹、身份作用域、按应用覆盖都不再暴露给界面；`identity.prop`
  仍可手写这些键（native 的 `Config` 还认），但 WebUI 不写、也不校验。
- 按应用 keybox（`keybox-bind`）不受影响；按应用补丁级别入口随 `profile` 删除，native 的
  按 uid 查表机制保留（见 §28.8）。

### 29.4 验证

- `cargo test` 93 项；`ui-render` 73 项；`ui-layout-check` 21 项；`ui-style-check`、
  `doc-check`、`check-uninstall`（ks 文件 14 个）全过；`tools/build.sh` 重新出包。
- 真机：`identity-save` 只传两项后 `identity.prop` 自动补出 12 个键（含
  `DEVICE_INITIAL_SDK_INT=36`），`pi-play.mjs` **3/3**；`verify-device.ps1` 26 项 fail=0。
- 反向实验（记录在案）：2 键文件 1/3；加回 Build 开关 1/3；加厂商/机型 1/3；加 OS 四值 1/3；
  再加 `DEVICE_INITIAL_SDK_INT=36` 才 3/3；改成 37 又掉 1/3。

### 29.5 三个小工具合成一个多入口二进制

- `keylens-watch`（801,808 B）、`keylens-inject`（787,776 B）、`keylens-keys`（579,600 B）
  各自只有几千行代码，体积几乎全是静态链接的 libc++/binder。合成 `keylens-toolbox`
  （1,020,496 B）后模块树 6.23 MB → **5.28 MB**，zip 2.56 MB → **2.21 MB**。
- 入口分派两种：`keylens-toolbox watch|inject|keys …`；或按 `argv[0]` 末段认旧名字。
  发布包里 `bin/keylens-inject|watch|keys` 是三个 `exec "$(dirname "$0")/keylens-toolbox …"` 包装，
  所以 `paths.json`、`keys.rs`、`boot.rs`、`service.sh` 的调用路径都不用改。
- 注意两点：watch 的进程名变成 `keylens-toolbox`，`service.sh` 与 `uninstall.sh` 的
  `pidof` 已经两个名字都杀；`keylens-watch` 的入口本来就是 `int main()`（不带参数），
  包装脚本多传的参数由 toolbox 丢弃。
- 构建：`native/build-toolbox.sh`（需要设备 `libbinder_ndk.so` + `build/aidl-ks2-ndk`），
  `tools/build-native.sh` 在 keys 之后串一步；`tools/build.sh` 只拷 toolbox 与 selftest，
  并生成三个包装脚本。真机验证：重启后 `status` 显示 `injected:true`、`lib_bytes:1819688`，
  `pidof keylens-toolbox` 有值（watch 在跑），`keylens-keys list 10099` 正常。

### 29.6 名单页的应用名与图标（2026-12-03）

名单页原来只有包名。显示名与图标拿不到，是因为 `pm` / `dumpsys package` 只给字符串引用
（`labelRes` / `icon`），没有现成文本，而 core 自己解析 `resources.arsc` + 二进制 XML 的代价
（800–1200 行、361 个包）不值得。最终走系统自己的入口：

- **按视口懒加载**（2026-12-03 晚补）：一次 `app_process` 约 1 秒，361 个包一次问回来是
  860 KB，第一次上机会明显卡顿。现在列表先按包名画出来，只对进入视口（上下各留 240px）
  的行排队，每批 40 个合并成一次 `app-meta`，一批回来原地换掉这一行的图标与文字，
  并预取下一批；结果留在页面内存里，切页签、重新渲染都不重复问。思路参照
  `Tricky-Addon-Update-Target-List` 的 `IntersectionObserver` 懒加载图标，但它用的是
  `kernelsu-alt` 的 `pm.getPackagesInfo`（KSU 私有 API，跨管理器不通用），这里仍走 core。
- 行内不再挂 `已选 / 排除 / 系统` 药丸（2026-12-03 晚）：选中用行底色、排除用虚线边，
  图标落在行的垂直中轴上，行高也压回一行。
- `tools/build-klapps.ps1` 用 JDK 21 + `android.jar` + `d8 --min-api 30` 编出
  `native/klapps/klapps.dex`（约 4.7 KB，**产物入库**，CI 不依赖 JDK）。
- `core/src/cmd/appmeta.rs` 是 `app-meta` 命令：`pkgs=` 逗号分隔（最多 400 个），
  `Command::new("/system/bin/app_process").env("CLASSPATH", paths.file("bin_klapps"))`，
  stdout 必须以 `[` 开头才算成功。它是纯读命令，不进路由、不改名单。
- `webui/src/pages/targets.js`：先把行画出来，`app-meta` 回来后只重画列表；行首 38px 图标
  （没有图标时用显示名首字），主标题显示名、副标题包名（两者不同才显示），搜索同时匹配包名
  与显示名。三档页签共用这份 `meta`。
- 命令面 32 → **33**（`contract` 同步）；`schema/paths.json` 加 `bin_klapps`，`gen` 重新生成，
  `tools/build.sh` 拷 `bin/klapps.dex`（0644）并加入结构校验。

验证：`cargo test` 93 项、`ui-render` 77 项（新增「显示应用名与图标」）、`ui-layout-check`
21 项、`doc-check` 通过；真机 `app-meta` 回 `微信/ChatGPT/DeepSeek` 与真实图标，`contract`
回 33 条，`verify-device` 27 项 fail=0，`pi-play` 3/3。

## 30. 按应用绑定改成三级页：复用名单模板（2026-12-03）

原来的「绑定应用…」是弹层里两个 `<select>`：应用只能从 `targets` 的 rows 里挑（也就是只能绑定
已经在名单里的应用），没有图标、没有搜索，uid 和包名的对应关系看不出来。

- **页面**：新增 `webui/src/pages/bind.js`，路由 `#/evidence/bind`，是 WebUI 第一个三级页。
  列表直接复用目标名单的板块行：38px 图标、显示名主标题、包名/已绑定信息副标题，第三方与系统两档，
  搜索同时匹配显示名与包名；已绑定的行有主色底、排在最前。
- **选箱子**：顶部把池里的 keybox 竖排成单选（文件名长，横向 segmented 放不下，会溢出卡片），
  选中项加主色描边与「已选」chip。
- **动作**：行内「绑定」写 `keybox-bind uid=<uid> name=<箱子>`，「解除」只带 `uid`；
  写成功后本地更新 `bindOf` 并重画列表，不整页刷新。
- **core**：`apps` 的返回里新增 `rows: [{pkg, uid}]`。界面要用 uid 下命令，原来只有 `packages`
  就得再查一遍 `targets`；`packages` 保留给只关心包名的调用方。`core/src/cmd/targets.rs` 的
  `apps()` 在同一份 `installed_mode()` 结果上同时产出两者，不多扫一次包表。
- **路由**：`webui/src/app.js` 的 `depthOf()` 从「按 tab 定层级」改成「tab 层级 + `sub` 再加一层」，
  `seedHistory()` 在 depth ≥ 3 时补一格父页（否则深链接进来按返回会直接回主页），
  `updateHeader()` 接受 sub 并查 `SUB_TITLES['evidence/bind'] = '绑定应用'`。
- **解绑**：`keybox-bind` 只带 uid 时，核心会把该 uid 从映射表里删掉，hook 下一次就回落到当前
  生效的那份（`.kl-keybox-map` 按 uid 逐行存）。

自检：`ui-render` **88 项**（新增 7 项：顶栏标题、两档、keybox 选择、搜索框、应用行、绑定按钮、
写入 uid 与箱子名）；夹具新增 `apps-system.json`（真机 231 个系统包）与
`corejson-writes/keybox-bind.json`，`apps.json` 用新 core 重新生成（带 rows）。

已知限制：显示名与图标来自一次 `app-meta`（约 1 秒），先出列表、图标后到；绑定记的是 uid，
同一应用在不同用户下 uid 不同，要按用户分别绑。

## §31 按应用覆盖（profile，2026-12-03 晚）

用户先问「OMK 的逐应用配置是什么」，再答「能加就去加」，于是把 2026-12-02 删掉的按应用
身份覆盖按当前口径恢复。它不是新能力：native 的 `identity.cpp` 一直会读
`/data/adb/keylens/profiles/<包名>.prop`（`:47`、`:233-249`），摊平成
`profile.<包名>.<KEY>` 后在 `Config::for_package()` 里叠到全局身份上；core 缺的只是写入口。

- **命令**：`profile`（第三十四条）。无参数列全部覆盖；`pkg=` 单查；`pkg=… data=<b64>`
  写；`pkg=… del=1` 删。写入/删除后都调 `identity::write_uid_patch()`，
  让该 uid 的出证补丁级别立刻跟着变。
- **能写的键**：FINGERPRINT、MANUFACTURER、MODEL、SECURITY_PATCH、OS_VERSION、OS_PATCH、
  VENDOR_PATCH、BOOT_PATCH、DEVICE_INITIAL_SDK_INT，外加指纹派生的 BRAND/PRODUCT/DEVICE/
  RELEASE/ID/INCREMENTAL/TYPE/TAGS。**不带** spoof*/PROP_OVERRIDES —— 那些已经不在界面上，
  native 按「固定只作用于 GMS 与商店两个进程」跑。
- **补丁级别**：`uid_patch_body()` 把 profile 里显式写过的 OS_*/VENDOR_PATCH/BOOT_PATCH 摊成
  `.kl-uid-patch` 的 uid 行；只写 SECURITY_PATCH 时按全局同一套规则推导（前 6 位 / 前 8 位）。
  hook 在出证前按调用 uid 查表，交给 TA 的 `override_patch_levels()` 原地覆盖。
- **界面**：设备身份页底部多一行「按应用覆盖」→ `#/identity/profiles`（第二个三级页，
  `webui/src/pages/profiles.js`）。列表复用名单那套板块行（图标 + 显示名 + 覆盖摘要），
  行内「编辑」开弹层、✕ 直接删；右上角 + 选应用（搜索可用）后进同一个弹层。
  编辑器四个字段：指纹、安全补丁、厂商、机型，留空沿用全局。
- **路由**：`SUB_TITLES['identity/profiles'] = '按应用覆盖'`；`depthOf()` 的「sub 再加一层」
  与 bind 页共用。
- **优先级**：profile > 全局 identity.prop > 固定作用域；证词仍是全局身份（TA 不读 profile 文件）。
- **顺手修掉的老 bug**：`ui.js` 的 `sheet()` 只认 `opts.content`，而身份页「从目录选择」一直传
  的是 `opts.body`，所以那个弹层以前只有标题、没有列表；这次一并改成 `content`。

自检：`cargo test` **98 项**（新增 profiles 3 项）；`ui-render` **94 项**（新增 5 项：入口、
列表、编辑按钮、保存按钮、保存载荷）；`ui-layout-check` 21；`doc-check` 211 处引用。

## §32 功能自检与界面契约（2026-12-03 深夜）

前端准备重做，先把命令面按「能不能用」过了一遍：34 条命令逐条在真机上跑默认参数，
再补参数错误、回滚、幂等三类用例。修掉的问题：

- `apps` 的 `mode` 以前不校验，`mode=bogus` 会静默回全部 362 个包 → 现在 `E_USAGE`，
  只认 user / system / all。
- `keybox-bind` 的 `uid` 以前缺省成 0，等于「解绑 root」还回 `saved:true` → 现在 `uid` 必填、
  必须是数字且 > 0，错误信息给用法。
- `deny-apps add/del` 没带包名时返回成功空转 → 现在 `E_USAGE`。
- **取消排除不回名单**：`set_deny(off)` 只删 `home/deny`，而 `autosync` 只补新装的、
  `refresh` 也不会加回来，界面上「取消排除」看着像没生效。现在解除时若该包在 `ever` 里或仍安装，
  就写回 `targets`（单测 `undeny_puts_the_package_back_in_the_list`）。
- `profile pkg=…` 单查不校验包名、没覆盖时还回一条空的 `profiles` 记录 → 现在校验、
  没覆盖回 `profiles:[]`。
- `import-ts` 导一份与池里同内容的 keybox 时，`save_file` 的 name 提示会把**正在生效**的
  `integritybox.xml` 改名成 `tricky-store.xml`。现在先按 sha 查池，命中就沿用现名并给 note。
- `identity` 的 `manufacturer/model` 以前按指纹的 product 重新推导（`frankel_beta` → `frankel`），
  与 `identity.prop` 里为证书补的 `Pixel 10` 不一致；现在优先读文件里的值。
- `contract` 里 `apps` 只声明了 `q`、`restore-apps`/`remove-apps` 声明成无参数，
  与实现不符；补上 `mode` 与 `pkgs`。

新增 `docs/v5/FUNCTIONS.md`：契约形态、错误码、34 条命令表（参数/返回/写入/页面）、
写命令语义、状态文件、页面↔命令映射、前端必须处理的边界、已知限制。
重做界面时以它为准，不要改命令语义。

自检：`cargo test` **99 项**、`ui-render` 94、`ui-layout-check` 21、`doc-check` 通过、
真机 `verify-device` 28 项 fail=0。真机上额外跑过的功能用例：deny 加/删往返（数量 135↔134）、
keybox-bind 绑定/解绑（map 文件 10246→integritybox.xml 往返）、profile 写/删（uid 行往返）、
import-ts 预览/应用/幂等、identity-save 往返（12 字段）、`apps mode=bogus` 与
`keybox-bind` 缺 uid 的报错。

## §33 指纹来源：优先用设备上已有的 PIF 清单（2026-12-03 深夜）

`identity-refresh` 以前只认 `IDENTITY_REFRESH_URL`，没配就报「未配置指纹来源」。
现在多一条本地来源：设备上装着 PIF / PIFork 时，直接读它的清单，不联网也不写别人的目录。

- 查找顺序：`/data/adb/modules/playintegrityfix/pif.json` → `/data/adb/pif.json` →
  `/data/adb/modules/*/pif.json|pif.prop`（按目录名排序）。
- 结果里 `source:"local"` + `path`；解析、筛选、写回与远程来源同一套（按系统大版本、
  补丁不晚于今天、补丁最新优先），`dry_run=1` 只选不写。
- 都没有时仍然报 `E_USAGE`，消息同时给「配 URL」与「装 PIF」两条路。
- 单测 `finds_pif_json_under_the_modules_dir`；真机验证：临时放一份 `pif.json` 到
  `/data/adb/modules/zz-pif-test/`，`identity-refresh dry_run=1` 返回
  `source:"local"`、`entries:1`、`eligible:1`、`changed:["FINGERPRINT","SECURITY_PATCH"]`，
  验证后目录已删除。

## §34 去掉 keybox 自动拉取与链接导入（2026-12-03 凌晨，用户要求）

用户原话：「导入keybox最后一个方式删了吧，还有keybox自动拉取和来源也删了吧」。

- 导入弹层只剩两种：直接贴 XML、从文件选择。删掉了「或输入链接 / 设备路径」那一栏，
  以及它的校验分支；`keybox-save` 的 `path=` / `url=` 仍保留给命令行一次性导入，
  界面不再暴露。
- 整条自动拉取链路删除：`keybox-fetch`、`keybox-sources` 两条命令（命令面 34 → **32**）、
  `core/src/keybox.rs` 里的 `fetch_sources` / `parse_sources` / `show_sources` / `save_sources`
  与五个相关单测、`cmd/mod.rs` 的 `NETWORK` 项、`schema/paths.json` 的 `keybox.sources`、
  `module/service.sh` 里 6 小时一次的拉取，以及界面「自动拉取来源…」「拉取候选」两个入口。
- 影响：keybox 只能手动导入；管家仍负责清过期、吊销检查、重新选箱与重签旧链，
  只是不再联网找箱。README / ARCH / FUNCTIONS / CHANGELOG 同步。
- 验证：`cargo test` 96 项、`contract` 32 条、真机 `verify-device` 28 项 fail=0。
