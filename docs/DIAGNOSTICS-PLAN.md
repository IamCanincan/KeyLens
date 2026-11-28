# KeyLens 诊断与兼容性测试方案

## 产品定位

将 KeyLens 的体检能力拆成可独立交付的 Android 诊断工具。用户可以在刷机、升级或更换测试设备前后保存快照，知道哪些系统值发生了变化、哪些检查失败、哪些项目缺少证据。开发者可以用同一套快照和公开证书样本复现问题，再用受控测试覆盖自己的 App。首版目标是让一台未 root 的设备也能走完「采集 → 导出 → 对比」流程。

| 使用场景 | 推荐路径 | 交付结果 |
| --- | --- | --- |
| 系统升级后相机、登录或其他功能异常 | 同一设备升级前后运行诊断 | 按字段展示变化，并标出来源和采集失败项 |
| 手里有一条公开的证明证书链，需要排查 | 导入公开证书，解析扩展并给出链验证状态 | 区分解析结果、链验证结果与证据缺口 |
| 自有 App 需要覆盖多机型、不同 API 级别 | AVD 跑兼容性矩阵，选真机补齐厂商差异 | 每个配置的测试结果和失败日志 |
| 自有 App 需要测试 Play Integrity 分支 | 用 Play Console 的测试账号返回指定判定或错误码 | 通过、拒绝与异常路径的回归结果 |

## 架构与首版边界

| 组件 | 职责 | 首版入口 |
| --- | --- | --- |
| Android 采集 | 由桌面通过 ADB 批量读取允许列表中的系统信息，适用于已授权的测试设备 | `keylens-diag collect --serial <adb-device> --out <snapshot.json>` |
| 快照与对比 | 定义版本化数据格式，并按稳定字段 ID 比较结果 | `keylens-diag diff <before.json> <after.json>` |
| 证书查看 | 在桌面解析 PEM 或 DER 公开证书，检查有效期，并分别报告签名路径及信任状态 | `keylens-diag cert <public-chain.pem>` |
| 界面 | 复用现有 WebUI 的结果列表和错误提示，展示导入快照及差异 | 第二阶段提供「导入快照」「对比快照」 |

首版采用独立目录和命令入口，方便在不安装模块的设备上验证。每个采集项包含稳定 ID、来源、状态，以及可选的值和错误原因。字段状态为 `ok`、`unsupported`、`unavailable` 或 `error`。例如缺少安全补丁日期时保留缺失原因，界面和差异报告都按该状态展示。应从机型、SDK、Android 版本、系统报告的安全补丁日期、ABI 这组少量字段开始。采集值标明为系统自报数据。通过 ADB 选择设备时要求明确指定目标，设备连接标识仅用于路由。

快照包含 `schema_version` 和采集时间，数据项按 ID 排序。对比忽略采集时间并区分新增、变化、消失和采集状态变化。对未知字段宽容读取，对未知主版本给出明确错误。导出采用字段允许列表，排除设备连接标识、序列号、IMEI、账号、应用清单和原始命令输出。默认本地保存，分享由用户发起。

证书查看优先复用维护中的 X.509 和 Android 证明验证库。解析层展示证书有效期和证明扩展明确声明的安全级别。验证层使用独立配置的信任根，并分别报告签名与证书路径、有效期和吊销证据。有效期及兼容性例外由明确的验证策略决定。缺少信任根或吊销数据时显示「无法确认」，导入链的自带根仅作为待验证材料。需要为自有 App 进行真实设备证明时，在独立可信端通过服务端挑战验证新采集的证书链。离线导入历史证书属于排查用途。

设备采集和差异对比已可通过仓库中的 CLI 运行。Windows 和 Linux 使用相同命令，需要 Node.js 18 或以上版本，并将 ADB 加入 PATH。先用 `adb devices` 查看已授权的设备，将下面的 `DEVICE` 替换为对应标识。已有快照文件会保留，重复采集时请使用新的输出文件名。在两次采集之间升级系统或切换测试镜像，检查输出是否明确列出发生变化的字段。

```text
node tools/keylens-diag.mjs collect --serial DEVICE --out before.json
node tools/keylens-diag.mjs collect --serial DEVICE --out after.json
node tools/keylens-diag.mjs diff before.json after.json
```

例如补丁日期在两次采集之间更新时，差异报告标记该字段为「变化」并显示两个日期。第二次采集如果无法读取该字段，差异报告显示状态从 `ok` 变为 `unavailable`，保留第一次采集的值。

本地证书诊断已支持单张 DER 和叶证书在首位的 PEM 证书包。提供独立根证书文件时，CLI 使用 PATH 中的 OpenSSL 验证签名路径。JSON 分别报告证书信息、路径验证和吊销状态。默认吊销状态为 `not_checked`。提供 `--roots` 和 `--crl` 时，路径验证通过后使用本地 CRL 重新验证整条路径。`--crl` 接受最长 1 MiB 的 PEM 文件，可将不同签发者的 CRL 合并到同一个文件中。检查全程离线。Android 证明扩展解析属于后续工作。

```text
node tools/keylens-diag.mjs cert public-chain.pem
node tools/keylens-diag.mjs cert public-chain.pem --roots trusted-roots.pem
node tools/keylens-diag.mjs cert public-chain.pem --roots trusted-roots.pem --crl issuer-crls.pem
```

`revocation.status` 为 `verified` 时，表示依据所提供的 CRL 通过检查。`revoked` 表示证书已吊销。缺少适用的 CRL、CRL 已过期或无法验证时，结果为 `undetermined`。如果路径验证未通过，吊销结果为 `not_checked`，并记录原因。

退出码 `0` 表示报告已生成且所请求的检查均通过。退出码 `1` 表示文件读取或命令参数有误。退出码 `2` 表示已请求的检查未通过或无法完成，详情见 JSON 的 `path_validation` 和 `revocation` 字段。

## 迁移顺序

| 阶段 | 交付 | 验收 |
| --- | --- | --- |
| 1. 快照和对比 | 独立 CLI、字段说明、两份合成快照、Windows 与 Linux 使用示例 | 可在未 root 真机上采集并导出。相同快照对比为空。模拟权限受限与设备断连时有明确结果 |
| 2. 证书诊断和界面 | 公开证书导入、独立验证结果、两份快照的可视化差异 | 用有效链、过期证书、错误签名、未知根、缺失吊销数据及损坏输入验证各自状态。CLI 与界面显示一致 |
| 3. 自有 App 测试 | AVD 配置矩阵、真实设备抽测流程、Play Console 测试账号配置说明 | 同一版本能复现测试结果。测试报告可区分系统属性差异、App 行为和 Play Integrity 测试结果 |
| 4. 现有体检迁移 | 从当前 Shell 命令盘点通用检查项，逐个迁入独立采集器。复用已有页面展示和刷新体验 | 用相同夹具对比新旧检查项的含义和状态。独立版本能单独发布和验证 |

现有 WebUI 的命令层位于 `native/webui/src/bridge.js`，Shell 体检入口是 `native/automation/webui.sh` 的 `doctor_rows`。迁移时先提取设备属性和通用错误展示。目标名单等模块配置和设备诊断使用独立入口，避免诊断页面随着模块配置加载而触发额外工作。

## 真机与性能验收

- 用一台未 root 的 arm64 真机和一个 AVD 测试完整流程。条件允许时，加一个不同厂商或不同 Android 大版本的真机。把型号、系统版本、连接方式和样本数写入验收记录。
- 测量冷启动到第一批结果可用的耗时、完整采集耗时和 ADB 调用次数。每种场景记录至少 20 次，报告中位数和 P95。前后使用同一设备和同一字段集，首轮先建立基线。
- 默认采集走一次 ADB 会话。对比和快照回看只读本地文件。模拟设备撤销授权、连接中断和部分字段不可读，检查报错、重试和已有快照的可用性。
- 对导出结果做字段白名单检查。使用合成样本和公开测试证书，同时检查超长输入、无效编码、证书链缺项以及含未知字段的旧快照。

## 官方资料

- [Android Keystore 硬件证明验证](https://developer.android.com/privacy-and-security/security-key-attestation)
- [Android Debug Bridge](https://developer.android.com/tools/adb)
- [Android Emulator 虚拟设备配置](https://developer.android.com/studio/run/managing-avds)
- [Play Integrity 测试工具](https://developer.android.com/google/play/integrity/additional-tools)
