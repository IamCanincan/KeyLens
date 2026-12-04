# 兼容性矩阵

这份表记录「哪台机器上跑通过、跑的是什么、卡在哪」。只有真机跑出来的结论才往里写——模拟器与云机不算数，它们的 keystore2 行为跟真机差得远。

## 怎么采集

连着设备（`adb` 能在 `adb devices` 里看到 `device`）后跑：

```sh
node tools/collect-report.mjs            # 打印报告并写 build/compat-report.md
node tools/collect-report.mjs --timing   # 额外测三次 status 的耗时
node tools/collect-report.mjs --serial XXXX   # 多台设备时指定
```

脚本会读 `/system/build.prop`（不是 `getprop`，后者拿到的可能是模块伪装过的假身份）、模块版本、管理器版本、Zygisk 模块名，再跑一次 `doctor` 汇总成一行 Markdown。把那一行贴到下面表格里，`设备` 列保留厂商+型号。

## 表

| 设备 | 系统 | 管理器 | 模块 | 体检 | 三绿 | 备注 |
|---|---|---|---|---|---|---|
| Sony XQ-DQ72 | Android 17 (SDK 37) | v3.3.1-64-g6e2a78db | v5.0.0 | 0 bad / 3 warn | 链到 Google 根 · 名单含 GMS/Vending | 内核 5.15.211；KernelSU + Zygisk（zygisk_vector / zygisksu）。三条 warn 都是已解释项：vbmeta 摘要是真值、身份为 Pixel 9 Pro、设备里存的旧预设补丁比构建新（重新挑预设即可） |

## 已知前提

- **内核**：需要支持 `kprobe`/`fexit` 的 KMI（5.10+ 常见），且 `keystore2` 在本进程内完成 attestation。本机 5.15.211 通过。
- **管理器**：KernelSU（`me.weishu.kernelsu`）或 Magisk 均可；WebUI 通过管理器的 WebView 打开，需要管理器暴露 `ksu.exec`。KernelSU 3.3.1 的 `ksu.enableEdgeToEdge` / `listPackages` / `getPackagesInfo` 是可选的加速与布局能力，缺了会自动退化成兼容路径。
- **Zygisk**：per-app 身份伪装需要 Zygisk 在跑（`doctor` 的「身份层」行会直接说）；只做全局属性的话没有 Zygisk 也能用。
- **keybox**：需要 Google 根的证书链（`doctor` 的「keybox链」行会报根 CN），否则 Play 的 STRONG 不会绿。

## 没验过的组合（有人跑通就补一行）

- Pixel 8 / 8a / 9 系列（Tensor G3/G4，Android 14–16）
- 一加 / OPPO（ColorOS，Android 14–15）
- 小米 / 红米（HyperOS 2）
- 三星 Exynos 机型
- armv7 / 32 位用户态（当前只出 aarch64 静态二进制）

## 已知限制

- 只出 `aarch64` 静态 musl 二进制；32 位设备与 x86 平板不支持。
- 需要 root（keystore2 注入），因此无法覆盖「无 root 但想过 Play Integrity」的场景。
- 按应用绑 keybox 依赖 `/proc/<pid>/cmdline` 读包名；若某机型的内核不给读，会退回 uid 匹配（`doctor` 的「身份层」与 keybox 相关行会体现差异）。
