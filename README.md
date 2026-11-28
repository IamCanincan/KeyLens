# KeyLens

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

## 功能

- **目标名单**：第三方/系统应用两档，整份列表可搜；行只认勾选框；新装第三方应用自动纳入，可关。
- **身份**：Google 机型指纹目录，每日在设备上检查一次，有更新自动套用；同时伪装 `ro.product.*` / `ro.build.*` / vending 字段。
- **证词保真**：证词记录版本跟随设备声明的 KeyMint HAL 版本；写入 brand/device/product/manufacturer/model 与真机序列号/IMEI；身份保存后即时生效，不用重启。
- **keybox**：多份池、选中编辑、启停与热换；成功启用的选择跨重启保留，过期或文件丢失时自动选池内到期最晚的一份；体检盯有效期与证书链。
- **可观测**：出证审计（谁、何时、generate/import、证书张数）、运行日志、体检（21 项）、备份与回滚。
- **单入口 WebUI**：所有命令都只在 WebUI 里出现；命令层契约与界面由 CI 闸门双向核对。

## 安装

1. 在 KernelSU / APatch / Magisk（需要 Zygisk）里刷入模块并重启。
2. 打开 WebUI，在 **keybox** 页导入一份有效的 Google 根 keybox（模块不附带私钥材料）。
3. 在 **应用名单** 里勾选需要软件证明的应用；默认已含 GMS、Play 商店、GSF 等。
4. 打开 **体检**：期望 `bad=0`，keybox 链 `5 张 · 根=Key Attestation CA1`。

要求：Android 12+、arm64。`su` 下运行，模块目录 `/data/adb/modules/keylens`，状态文件在 `/data/misc/keystore/.kl-*`。

## 已知边界

- 只接 keystore2（Android 12+），不含 Android 10/11 的旧 keystore 路径。
- 只有证书生成模式，没有「重签真机硬件证词」的 patch 模式。
- 单一全局身份；没有按 App 分组的 profile。
- 换 keybox 后，旧应用已存的证书链不会自动重签；体检的「旧链」会点名这类应用，重建其密钥即可。
- 证词的 module hash、verified boot key/hash 仍由本机种子派生，未从真 TEE 采集。

## 文档

- `docs/HANDOFF.md`：施工记录、实测量与已知缺口。
- `docs/DIAGNOSTICS-PLAN.md`：独立设备诊断、证书检查与兼容性测试方案。
- `docs/OMK-PIF-GAP.md`：与 OMK + PIF 的功能差距及后续优先级。
- `CHANGELOG.md`：逐版变更。
- `tests/`：59+ 套命令层自检与 WebUI 契约闸门。

## License

见 `LICENSE`。第三方组件与许可见 `THIRD_PARTY_NOTICES.md`。
