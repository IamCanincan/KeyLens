# KeyLens

[![Build CI Module](https://github.com/IamCanincan/KeyLens/actions/workflows/build_ci.yml/badge.svg)](https://github.com/IamCanincan/KeyLens/actions/workflows/build_ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/IamCanincan/KeyLens?label=release&color=blue)](https://github.com/IamCanincan/KeyLens/releases/latest)
[![License](https://img.shields.io/github/license/IamCanincan/KeyLens?color=green)](LICENSE)

> 密钥认证后端控制台：**Tricky Store / TEE Simulator / OhMyKeymint** 三家统一读写——名单、补丁级别、keybox，一个界面管完。

KeyLens 不替代任何后端，而是站在三家密钥认证后端之上做统一控制台。**2026-12 起界面只剩后端配置一件事**（属性伪装、体检、备份回滚、更新、日志、主题切换已经整体删掉）：

- **名单**：按各后端的真实语法读写（Tricky 的 `pkg?` / `pkg!`、TEESim 的 `@用户` / `uid:`、OMK 的 `scoop`），单条增删、按视图筛选与搜索；系统应用也能勾（「系统应用」那一档，点开才去读）；
- **keybox**：一次替换当前后端认的那份，写前按该后端自己的判据校验，写后给指纹；旧的自动留 `.bak`；
- **后端配置**：补丁级别、profile / overrides / injector / config 都能编辑，**保存前先看 diff**；
- **自动同步**：开机与名单文件变化时，把已装应用同步进当前后端的目标名单（守护进程跑着就在维护，失败会记日志）。

## 安装

**前置**：已安装以下**任意一家**后端（三个路径任一存在即可）：

| 后端 | 目标文件 |
|---|---|
| Tricky Store / Tricky Store OSS | `/data/adb/tricky_store/target.txt` |
| TEE Simulator | `/data/adb/teesim/config.json` |
| OhMyKeymint | `/data/misc/keystore/omk/injector.toml`（先打开一次 OMK 生成配置） |

1. 到 [Releases](https://github.com/IamCanincan/KeyLens/releases) 下载 `KeyLens-<版本>.zip`；
2. 在 KernelSU / Magisk / APatch 管理器里刷入，重启生效；
3. 之后的版本更新走管理器内更新（`update.json` 指向本仓库），不用手动下载。

> **从旧版 TS-AUTO-ADD 升级**：直接刷 zip 即可。安装脚本会先把旧状态（`ts_auto.*` 与后端目录里的 `.ts_*`）迁到新名字，再移除旧模块目录——不需要手动卸载。

## 界面

一个页面加两张二级页，没有底栏、没有标签页：

| 面 | 做什么 |
|---|---|
| 后端配置（主） | 当前后端是谁、版本、目标文件、这一版能做什么；三家后端矩阵（启用的带 ●）；两个入口；以及这一家的可编辑项（补丁级别 / profile / overrides / injector / config） |
| 目标名单 | 名单 / 已装 / 未纳入 / 已排除 / 系统应用 五档视图，带图标与显示名；一屏先画 200 行，余下的给「继续显示」；页底是自动同步卡片：守护进程状态、上次写入时间、立即同步一次 |
| keybox | 粘贴替换、当前指纹 |

后端配置页顶上那张卡是当前生效那家：名字、版本、目标文件、能力位（名单 / keybox / 补丁表 …），下面一行是三家后端矩阵——右列是模块状态（启用 / 已禁用 / 只有配置文件残留 / 未安装），带 ● 的是当前生效那家。

## 使用要点

- 名单就是后端的**目标文件**本身，改完即生效；Tricky / TEESim 由各自 watcher 重载，OMK 部分字段热生效、部分需重启 keymint（界面会提示）；
- 保存后端配置前会显示行级 diff（`+` 新增 / `−` 删除），确认才落盘；
- 三家后端**不要同时启用**：同时开启多于一家时模块会停止运行，并在模块描述里提示；
- keybox 按后端各判各的：Tricky 要成对的 Keybox/PrivateKey/CertificateChain，TEESim 至少两张 Certificate 且算法名小写，OMK 还要求 `NumberOfCertificates` 与实际证书数相等。

## 路径

| 内容 | 路径 |
|---|---|
| 运行日志 | `/data/adb/keylens.log` |
| 运行期状态 | 后端目录里的 `.kl_*`（基线、ever 名单、指纹、锁） |
| 模块目录 | `/data/adb/modules/keylens` |

## 常见问题

- **更新没提示？** 旧名 `ts-auto-add` 的安装照样能收到提示（它配置里的更新地址改名后仍解析到当前 `update.json`）；点更新即可完成迁移与接管。若你的管理器不认跨 id 更新，手动刷一次 zip 效果相同。
- **界面打不开 / 一直转圈？** 确认后端模块在、`inotifywait` 或 `inotifyd` 至少有其一；再看模块描述里那行状态。
- **改完不生效？** 打开 `/data/adb/keylens.log` 看最近几行，OMK 的部分字段需要「重载」按钮或重启 keymint。
- **想用命令行？** 所有界面能力都在 `webui.sh <命令>` 上，`webui.sh help` 有列表；`targets`/`restore-apps`/`remove-apps`/`keybox-save` 都接受 `backend=<tricky|teesim|omk>` 前缀。

## 许可证

MIT，欢迎贡献代码与反馈问题。

---

**版本** v3.0.7 · **更新日期** 2026-12-03 · **维护者** IamCanincan
