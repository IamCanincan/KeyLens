# Play Integrity 三绿排查记录（2026-11-28）

2026-11-28 下午的结论：**三绿达成**（BASIC + DEVICE + STRONG），真机实测
`Labels: [MEETS_BASIC_INTEGRITY, MEETS_DEVICE_INTEGRITY, MEETS_STRONG_INTEGRITY]`
（`dist/pi-play.xml`、`dist/pi-play.png` 是当次证据）。下面记录根因与复现方式。

## 根因：`CANNOT_ATTEST_IDS`

`logcat` 里 GMS 生成完整性密钥时一直在报：

```
E keystore2: ... security_level.rs:811
  1: Error::Km(r#CANNOT_ATTEST_IDS) for AppUid(10101)
```

调用链是这样的：Play 商店的「检查完整性」让 GMS 生成带证词的密钥 → keystore2 →
我们的软件 TA → `AuthorizationList::new()` 里有一段「调用方请求的 ID 必须与厂商
预置值一致」的检查（AOSP 参考实现里是 `check_match`）。GMS 是按**它看到的属性**
请求 ID 的（真实机型：Sony / XQ-DQ72），而模块预置的是伪装身份（Google / Pixel 10）。
只要身份伪装没生效（Zygisk 没开），两边必然打架 → `CannotAttestIds` → 密钥生成失败
→ Play 拿不到可用的证词链 → 只给 `MEETS_BASIC_INTEGRITY`。

之前 SPIC 里看到的「全字段 UNEVALUATED」也是同一个原因的下游表现。

## 修法

`native/third_party/keymint/ta/src/cert.rs` 的 `AuthorizationList::new()`：删掉
`requested_ids.check_match(attestation_ids)?`，改成「回显请求」——证书里写的就是
调用方要的值。模块是自托管 TA，本来就不该拿厂商预置值去否定调用方；这样无论身份
伪装开没开，证词都与应用看到的属性自洽。

改完要重编 TA 静态库与 hook 库，再打包含新库：

```sh
sh tools/build-native.sh --only km
sh tools/build-native.sh --only hook
KL_REBUILD_NATIVE=1 sh tools/build.sh
powershell -File tools/install-device.ps1     # 装 + 重启 + 三重证据校验
```

## 怎么验收（不需要 SPIC，也不需要解锁后的手动点按）

Play 商店自带一条：头像 → 设置 → 常规 → 开发者选项 → 检查完整性。
`tools/pi-play.mjs` 把这条路径自动化了：

```sh
node tools/pi-play.mjs --wait 40     # 打印 play: 3/3 [BASIC DEVICE STRONG]
```

前提是手机已解锁（Play 商店不能从锁屏启动）。脚本按 dump 里的中文找节点，
最后会 dump 界面到 `dist/pi-play.xml` 并截图 `dist/pi-play.png`。

**最近一次复验（2026-11-28，最终构建：注入后 unlink 库文件 + 入口 A 接线）：
`play: Labels: [MEETS_BASIC_INTEGRITY, MEETS_DEVICE_INTEGRITY, MEETS_STRONG_INTEGRITY]`、
`play: 3/3 [BASIC DEVICE STRONG]`；同版 `tools/verify-device.ps1` = `total=25 fail=0 warn=5`。**

锁屏也能用的备用路径是 SPIC（`tools/three-green.ps1 -NoUnlock -TapRequest`），
但侧载包拿不到 `appRecognitionVerdict`，只能当参考——本机实测它恒为 `UNEVALUATED`，
**不能**用它的结果当作三绿证据。

**最近一次人工复验（2026-11-30 02:38，用户手动点「检查完整性」）：三绿。**
这是「以应用身份重签 Vending 的 `integrity.api.key.alias`」之后的构建，说明写回旧链
没有破坏 Play 的判定（Play 自己走 GMS 临时生成的证词密钥，重签只影响已有密钥的链）。

## 排查过程中排除掉的可能

| 假设 | 证据 |
| --- | --- |
| 注入没生效 | `status` 显示 `injected:true`、`lib_state:synced` |
| GMS 没走我们的 TA | `.kl-attest.log` 每次请求都有 10101/10099 的 generate |
| keybox 链断了 | `keybox-verify` / `selftest` 都报链完整、根是 CA1 |
| keybox 被吊销 | `node tools/keybox-revocation.mjs … --proxy …` 对 Google 官方吊销名单（2228 条）逐张比序列号：4 张全 `ok` |
| isolated 进程被拒（90000+） | `IsTarget()` 对 90000–99999 是 fail-open |
| 名单里没有 GMS | `targets refresh=1` 后 `uids` 含 10101 / 10099 / 10148 |
| 单份 keybox 的问题 | 换 8e9c（自制根）同样是 `NO_INTEGRITY` |
| 是 v5 回归 | 「GMS 走真 TEE」的对照实验同样 `NO_INTEGRITY` |

## 遗留

- Google 根那份 keybox（`059a99e975644ba3.xml`）的叶证书 **2026-12-04 到期**；
  到期后会自动回落到没有 Google 根的自制根那份，三绿会再次变成 BASIC。
  需要补一份长期有效的 keybox。
- SPIC 在锁屏下仍可当「快速看一眼」用，但只信 Play 商店这条。
