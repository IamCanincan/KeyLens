# Play Integrity 三绿排查记录（2026-11-28）

本文件记录 v5 重构后第一次实测 Play Integrity 的过程与结论，方便后续接手的人
不用重新踩一遍。

## 结论摘要

- 三绿**当前不成立**：`Device Integrity` 显示 `NO_INTEGRITY`，原始 token 里
  `appIntegrity` / `accountDetails` / `recentDeviceActivity` 全是 `UNEVALUATED`，
  而且没有 `deviceRecognitionVerdict` 字段。
- 我们自己的链是好的：`keylens-core keybox-verify` 报 `certs=4 / linked=true /
  google_root=true / root_cn=Key Attestation CA1 / strong_ready=true`；
  `bin/keylens-km-selftest` 独立报 `selftest=ok / ids_match=ok / ids_reject=ok`。
- 出证确实走了我们的 TA：`/data/misc/keystore/.kl-attest.log` 在每次请求的同一秒
  都有 `10101`（GMS）/ `10099`（Vending）的 `generate ... 5 300` 记录。
- 「关掉我们的路由、让 GMS 走真 TEE」的对照实验也得到 `NO_INTEGRITY`，
  所以这不是「v5 把出证弄坏了」的回归，更像是 Google 侧不接受这台设备/这份
  keybox 的证明——也就是环境问题。

## 怎么在锁屏状态下验收

设备有安全锁，但这不妨碍验收：

1. `adb shell am start -n com.henrikherzig.playintegritychecker/.MainActivity`
   即使 keyguard 还在，Activity 也会渲染，`uiautomator dump` 能读到完整文本树。
2. `tools/three-green.ps1 -NoUnlock -TapRequest` 会自动：
   - 把 `Check Verdict` 切到 `local`（否则会提示 `no url for server provided`）；
   - 点 `Make Play Integrity Request`；
   - 轮询 dump，找 `MEETS_*`，失败时打印可见文本。
3. 判定细节在 logcat 里：`adb logcat -d | Select-String System.out`
   （SPIC 会把解出来的 JSON 完整打印）。

## 已排除的原因

| 假设 | 证据 |
| --- | --- |
| 注入没生效 | `status` 显示 `injected:true`、`lib_state:synced` |
| GMS 没走我们的 TA | `.kl-attest.log` 每次请求都有 10101/10099 的 generate |
| keybox 链断了 | `keybox-verify` / `selftest` 都报链完整、根是 CA1 |
| **keybox 被吊销** | `node tools/keybox-revocation.mjs … --proxy …` 对着 Google 官方吊销名单（2228 条）逐张比序列号：4 张全部 `ok`，命中 0 |
| isolated 进程被拒（90000+） | `native/keymint_local.cpp` 的 `IsTarget()` 对 90000–99999 仍是 fail-open |
| 目标名单里没有 GMS | `targets refresh=1` 后 `uids` 含 10101 / 10099 / 10148 |
| 只有 059a 这份 keybox 有问题 | 换成 8e9c（自制根）后同样是 `NO_INTEGRITY` |
| 是 v5 回归 | 「把 GMS/Vending 移出名单走真 TEE」的对照实验同样 `NO_INTEGRITY`，且 `.kl-attest.log` 不再增长 |

## 当前最可能的解释

`appRecognitionVerdict=UNEVALUATED` 对**侧载**的检查器是预期的（Google 只认从 Play 安装、
且签名匹配的包），而 `deviceRecognitionVerdict` 整个缺失说明这次请求压根没进入设备评估。
要继续查，需要一个 **从 Play 安装**的检查器，或者用户在 Play 商店/游戏里观察到过三绿的
那个入口。

## 待办

- 需要一份**确定有效**的 Google 根 keybox（现有的 `059a99e9…` 叶证书
  2026-12-04 到期，无法确认是否被 Google 列入黑名单）。
- 需要一个除 SPIC 之外的判定来源交叉验证（SPIC 1.x 在 Android 17 上
  可能只请求了部分字段，见上面的 `UNEVALUATED` 全空现象）。

## 本次顺带修掉的两个真 bug

1. `keylens-core targets refresh` 的位置参数被忽略（只有 `refresh=1` 生效），
   导致 `adb shell ... targets refresh` 看起来成功、其实没刷新名单。
2. 上一轮用 `device-untarget.sh` 做对照时，`{ echo 0; grep -v … }` 让快照里出现了
   两个 `0`；手工改 `.kl-target-uids` 时务必去重，并且**先 chown/chcon 再 mv**。
