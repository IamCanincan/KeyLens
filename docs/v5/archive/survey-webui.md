# WebUI 前端层现状盘点（v3 → v4）

只读盘点，2026-11-28。范围：`native/webui/`（v4）、`webui/`（v3）、`native/automation/webui.sh` 中与前端约定的接口。未改动源码。

## 0. 结论

- v4 是 v3 的**渲染层重写 + 功能面收窄**，不是渐进演进：传输协议、`S` 单例、契约闸门、`theme.js`、`index.html` 模板全部沿用；MD3E/Lit 运行时被 265 行自写 Web Components 取代，产物从 817 KB 降到 200 KB。
- 功能面从「Tricky Store / TEE Simulator / OhMyKeymint 三家后端管理台」收成「自托管 KeyMint 的单后端面板」，换了题目而不是换了皮。
- 最大的结构性风险不是代码量，而是**接口把渲染形状写进了命令层输出**：kv/TSV 列序、doctor 的 kv+TSV 混排、中文文案、以及与 shell 回落路径不一致的 status 键集。前端无法与命令层独立演进。

## 1. v4 结构 / 行数 / 职责

| 文件 | 行 | 字节 | 职责 |
|---|---:|---:|---|
| `src/app.js` | 498 | 20,596 | 外壳：四格路由、底栏拖拽、主题/insets、日志 5 s 定时器、`draw()` 单页复用、启动序列 |
| `src/ui.js` | 265 | 10,581 | 10 个自写自定义元素（md-card/md-list/md-list-item/md-top-app-bar/md-button/md-chip/md-icon-button/md-switch/md-text-field/md-snackbar） |
| `src/screens.js` | 1397 | 60,434 | 全部页面（11 个渲染函数：home/func/targets/identity/props/keybox/doctor/attest/log/settings）与共享控件（`h`/`item`/`button`/`chip`/`foldButton`/`write`/`captureEdits`） |
| `src/bridge.js` | 620 | 28,979 | 传输 + 数据层：`call/run/execFull`、契约校验、`S`、缓存 hydrate、各 `loadXxx`、demo 假数据 |
| `src/theme.js` | 167 | 9,682 | 种子色解析、FRRO base64 二进制解析、sRGB→OKLCH、覆盖 `--md-sys-color-*` accent 角色 |
| `src/app.css` | 439 | 33,385 | 壳/底栏/英雄卡/表格/日志/过渡，224 个规则块 |
| `src/ui.css` | 109 | 7,611 | 自定义元素内部结构样式（57 块） |
| `src/tokens.css` | 54 | 2,242 | 精简 MD3E 令牌 + 一条 `@font-face`（Rounded 图标字体） |
| `src/index.html` | 19 | 741 | 只有一个壳 + 三个占位符 |
| `build.mjs` | 58 | — | 单文件内联构建 |

合计 JS 2,947 行、CSS 602 行。产物：`native/webui/dist/index.html` 204,449 B（JS 92,633 B 内联），与 `native/automation/webroot/index.html` 字节相同。

### 构建（58 行，7 步）

1. `createRequire(tools/md3e-build/package.json)` 借 esbuild —— **native/webui 没有自己的 package.json**，构建依赖寄居在 v3 工具目录。
2. `src/app.js` → `dist/app.bundle.js`：`bundle:true, format:'iife', minify:true, target:'chrome111', loader {'.png':'dataurl'}`。
3. `</script` → `<\/script`（防止内联时截断文档）。
4. `fonts/material-symbols-rounded.woff2` → base64 data URL，替换 tokens.css 里的相对路径。
5. `ui.css + app.css` 直接拼接。
6. 三处占位符 `/*__TOKENS__*/` `/*__APP_CSS__*/` `/*__BUNDLE__*/` 内联进 `index.html`。
7. 同时写 `dist/index.html`（开发/台架）与 `native/automation/webroot/index.html`（出货）。

产物链路现状：`module/webroot/index.html` 仍是 v3（哈希 `72E81D0E6114`）；v4 产物 `EA6385C2836C` 只到 `native/`；`native/automation/build-module.sh:26` 的 `WEBUI_SRC` 仍指 `webui/dist/index.html`；CI（`.github/workflows/build_ci.yml`）同时跑 `node native/webui/build.mjs` 与 v3 的 `--check-shipped`。`webui/dist/index.next.html`（899 KB）是更早一版 v4 候选产物（含 `customElements.define("md-card"`）。

## 2. 前后端通信

### 2.1 传输

没有 HTTP、没有 socket。只有一条：管理器注入的 `exec` 桥 → `sh <MODDIR>/webui.sh <cmd> [arg]`。

- 桥探测：`findBridge()` 扫 `['bridge','kernelsu','apatch','Magisk','magisk','ksu']`，记录每个看到的对象及其方法名，连不上时界面能自证扫过什么。
- 调用形状按管理器分叉：KSU 主线是 `exec(full, '{}', 回调函数名字符串)`；其余是 `exec(full, cb)` 或同步返回 `{errno,stdout}`。`cbSeq` 生成 `window.tsaa_cb_N` 全局回调名。
- v4 新增 core 直连（`bridge.js:8-11`）：`KEYLENS_MODDIR='…' <MODDIR>/bin/keylens-core v4-status`，映射 9 条（status、identity、targets、target-meta、props、backups、keybox-pool、boot-hash），失败回落 shell。**这条快路径让同一逻辑有两份实现、两份输出键集。**

### 2.2 请求

- 无请求体；唯一参数是 `arg`，直接拼进命令行，单引号转义 `'\''`。ARG 永远是一个 argv（`docs/HANDOFF.md:998` 有记录：接管点是 `"$CMD" ${ARG:+"$ARG"}`）。
- 多行文本（identity、keybox.xml）由前端 base64 后作为单个 arg 传入，服务端 `base64 -d`。

### 2.3 响应与错误

- stdout 为 `k=v` 行或 TSV；`doctor` 是**kv 汇总（checks/bad/warn/skip）+ TSV 行混排**（`native/automation/webui.sh:443-447`）；`targets` 是逐行包名，`target-meta`、`props`（name/want/current/status）、`attest-log`、`keybox-pool`（file/after/days/active/status）是 TSV。
- stderr 被命令层 `2>&1` 合并进 stdout（`bridge.js` finish 里再兜一手）。
- 退出码：0 成功、1 失败、2 未知命令。未知命令文本固定为 `未知命令：<cmd>`。
- 超时：默认 30 s；`update-fetch` 180 s；`keybox-save/use` 60 s；超时合成 `errno 124` + 「命令超时」。
- 缺键判定：`KV_REQUIRED` 表（status 只要求 `state backend mod_version target_file target_exists daemon_alive`），缺键 → `shape` 错误 → `S.contract.bad = true` → **所有写命令拒绝执行**。

### 2.4 契约握手

`contract` 返回 `api=1` + `commands`。前端 `EXPECT_API = 1`，不等就停写。v3 用 `api=4`、41 条命令；v4 用 `api=1`、35 条命令。

### 2.5 状态管理与刷新

- 单一可变模块级对象 `S`（bridge.js），无订阅、无 diff；页面自行 `redraw()`。
- 读：`ensure(what)` 带 inflight 去重 + `Symbol` 版本号丢弃过期结果；`loadXxx()` 各自写 S 对应字段。
- 写：`write(cmd, arg, note)` 全局互斥 → 成功后 toast + `clearEdits()` → 按 `WRITE_REFRESH[cmd]` 表失效相关数据键 → `ensure`。
- 轮询：**只有日志页**，5 s `setInterval`，切页即清（`app.js:200`）；身份目录 24 h 一次（`localStorage 'keylens.identity.checked'`）。没有全局心跳。
- 缓存：`localStorage 'keylens.cache.<key>.v1'`，`version` 字段 = `EXPECT_API`；开机 `hydrate()` 先画缓存并置 `S.stale`，再并行取 status/env/contract。
- 外网：前端自己 `fetch` GitHub API（更新检查）与 `raw.githubusercontent.com`（在线机型目录 identities.json）。设备侧是否联网无人保证。

## 3. UI 功能表

| 页面 / 区块 | 调用的后端动作 | 展示或写入的状态字段 |
|---|---|---|
| 启动页 / 骨架屏 | status、env、contract | `state`、`mod_version`、`injected`、`keybox_days`、`target_entries`、`doctor` 汇总、`S.contract.bad` |
| 主页 · 英雄卡 | status、doctor | `state`（ok/bad/warn/未知）、`injected`、`keybox_days`、`target_entries`、`mod_version`、四条错误提示（读失败/陈旧/契约不符） |
| 主页 · 概览 6 行 | status、backend-info、identity | `keystore_pid`、`injected`、`keybox_file`、`lib_state`、`props_masking`、`watchdog`/`daemon_alive`、`autosync`、身份 `MODEL/SECURITY_PATCH` |
| 主页 · 最近出证 3 条 | attest-log | `sec`、`uid`→包名、`pid`、`kind`、`certs` |
| 功能菜单（6 项） | — | 纯导航：targets / config / props / keybox / doctor / attest |
| 名单页 | targets、target-meta、apps、icons、restore-apps、remove-apps | `S.targets`、`target_entries`、`S.targetMeta`（label/isSystem/uid）、`S.icons`；写入按逗号分隔包名列表 |
| 身份页 | identity、identity-save、在线目录 fetch | `FINGERPRINT MANUFACTURER MODEL SECURITY_PATCH OS_VERSION OS_PATCH VENDOR_PATCH BOOT_PATCH DEVICE_INITIAL_SDK_INT PROP_OVERRIDES spoofBuild spoofProps spoofVendingBuild`；优先在线目录，离线回落本地 identities.json |
| 属性页 | props、props-apply、props-on、props-off、boot-hash | `props` TSV（name/want/cur/st=ok/diff/missing）、`props_masking`、`seed_bytes`、`boot.current/effective/source` |
| keybox 页 | status、backend-info、keybox-pool、keybox-read、keybox-save、keybox-use、keybox-delete、keybox-next | `keybox_file/exists/not_after/days/hash`；池 TSV（file/after/days/active/status）；写入为 base64(xml) |
| 体检页 | doctor | kv `checks/bad/warn/skip` + 行（名称/状态/说明/下一步）；行内按钮按名称硬编码映射到 props-apply / keybox-next / 在线更新 |
| 出证审计 | attest-log 80 | 时间戳、uid、pid、kind、certs；uid→包名 |
| 日志页 | log（30/60/120/300 行）、clear-log | 级别三档着色、全部/问题/错误过滤、搜索、5 s 自动刷新开关 |
| 设置 · 外观 | 无（本地） | `keylens.theme`（auto/light/dark）+ env `sys_dark`、`sys_frro`、`sys_seed_raw` |
| 设置 · 自动纳入 | autosync-on / autosync-off | `status.autosync` |
| 设置 · 备份 | backups、backup-create、backup-restore、backup-delete | 备份名/时间/大小；恢复后重读名单与身份 |
| 设置 · 更新 | update-fetch、update-install（有则显示，否则打开发布页） | 版本比较、下载进度、`S.update.state` |

## 4. v3 与 v4 的关系

**同源、非同构。** 演进的是题目，重写的是渲染层。

| 维度 | v3（`webui/`） | v4（`native/webui/`） |
|---|---|---|
| 组件 | MD3E 10 个包（Lit 运行时） | 自写 10 个 Web Components（light DOM，265 行） |
| JS 行数 | 4,387（app 746 / bridge 972 / screens 2502 / theme 167） | 2,947（498 / 620 / 1397 / 167） |
| CSS | app.css 401 行 + MD3E `tokens.min.css` 全量 | app.css 439 + ui.css 109 + tokens.css 54（精简） |
| 产物 | 836,247 B（bundle 683,221） | 204,449 B（bundle 92,633） |
| 命令面 | `api=4`、41 条 | `api=1`、35 条 |
| 构建 | `tools/md3e-build/build.mjs`（含 icon-gate、verify、`--check-shipped`） | 自带 `build.mjs`，无校验、无测试钩子 |
| 后端模型 | 三家后端并存 + 冲突横幅 | 单一自托管 KeyMint |

**字节级共享**：`theme.js`（`CD9FC2E5FD61`）、`logo.png`（`EFA175C1FBD8`）、`index.html` 19 行模板完全相同；`S`/`call`/`KV_REQUIRED`/停写判据/`write` 的 b64 传参思路一脉相承。v4 的 `index.html` 甚至保留了 `md-*` 标签名，只在 `ui.js` 里 `customElements.define` 覆盖。

**v3 有、v4 缺失的能力**：

1. 三家后端矩阵与互斥横幅（`tricky_state`/`teesim_state`/`omk_state`、`conflict=1`、`backend` 切换）。
2. Tricky Store：patch 增删（`tricky-patches`/`tricky-save-patch`/`tricky-drop-patch`）、`excluded` 排除列表、`target.txt + keybox.xml` 双文件编辑。
3. TEE Simulator：多 profile 管理（`teesim-profiles`/`profile-new`/`profile-del`/`save`）、overrides 表单（`attestationSecurityLevel` 等 select）、`tee-status`。
4. OhMyKeymint：`injector.toml` / `config.toml` 两份 TOML 表单（`omk-save-injector`/`omk-save-config`）、`omk-restart` 运行状态卡。
5. `set-mode`（auto/leaf/generate）、`sync`（手动同步名单）、`props-boot-hash`（boot 哈希模式可配）。
6. 体验层：`mdLite` 更新日志渲染、`stripEmoji`、整页 DOM 缓存 `pageCache` + 克隆遮罩淡入、`prefetchListIcons` 预取、`S.shownLimit`「继续显示」、460 ms 启动页、`md-select` 下拉。

**v4 新增**：身份页 + 在线机型目录 + 每日自动检查、出证审计、keybox 池（含编辑/切换/删除）、备份 create/delete、自动纳入开关、体检结论并入英雄卡、core 直连快路径。

## 5. 代码质量

- **零依赖**：运行时无框架、无构建期依赖声明（借 esbuild）、无 polyfill；`ui.js` 刻意零 shadow DOM、零 adoptedStyleSheets，换来可预测的样式与 200 KB 产物。
- **DOM 操作**：`h(tag, cls, text)` 只设 `textContent`（无 innerHTML，XSS 面小）；但页面是「清空重建」模型 —— `draw()` 每次切页/写入后整页重建，折叠与个别列表才局部重画。
- **可维护性问题**：
  - `screens.js` 1,397 行装全部 11 个页面，无组件边界；`bridge.js` 620 行里约 100 行是 `?demo=1` 假数据，进产物。
  - **311 处硬编码中文文案**（screens.js）× 22（app.js）× 19（bridge.js），无 i18n 层；错误提示、按钮、确认语散落在渲染逻辑里。
  - 状态与 DOM 手工同步：任何新字段都要「改 S + 改 loadXxx + 改渲染 + 改 WRITE_REFRESH」四处，`S.autoTimer` 这类隐式字段混在数据对象里。
  - 同一逻辑两份实现：core `v4-status` 比 shell `status_line` 多出 `autosync`、`props_ok`、`log_file` 三个键，而 `KV_REQUIRED` 只校验 6 个键，**两条路径都「合法」但形状不同**（`rust/src/v4.rs:262-284` vs `native/automation/webui.sh:126-248`）。
  - `theme.js` 解析 SystemUI FRRO 的私有二进制（12 08 08 1c 10 <varint ARGB>），靠「本机逐字节确认过」维持，属高脆性资产。
  - **v4 无任何自动化 UI 测试**：`tools/md3e-build/verify.mjs`、`tools/replay-check.mjs`、`mutate-verify.mjs` 全部指向 v3 产物（`module/webroot/index.html`），v4 只有 CI 里一次 `build.mjs` 成功即通过。
  - CSS 224 个规则块手写，8 处硬编码十六进制色（其余走令牌），断点仅 3 个 `@media`。

## 6. v5 建议

### 6.1 可直接搬

`theme.js` 整份（含 FRRO 解析与 accent 覆盖）、`ui.js` 十个元素、图标懒加载队列（IntersectionObserver + 24/批 + 120 ms 合批）、`dangerButton` 两段确认、`captureEdits`/`restoreEditFocus` 草稿与焦点保持、`KV_REQUIRED` 式的「形状校验 + 停写」思想、`WRITE_REFRESH` 失效表、超时分级表、单文件内联构建（浏览器端无需网络即可加载）。

### 6.2 需要重写

- **渲染层**：至少按页面拆文件；给 `h()` 加一层极小的 diff/局部更新（或换成 3–5 KB 的响应式库），消除「写完就整页重建」带来的闪烁、滚动位置丢失、草稿依赖 `S.edits` 兜底。
- **状态层**：按 domain 切片（status / identity / keybox / log / update），显式 `loading/error/stale` 三态；把 `autoTimer` 之类从数据对象里拆出去。
- **文案**：抽 `strings.zh.js`（或 JSON），错误提示与按钮确认语集中一处；顺带解决 `doctorAction` 按中文名硬编码映射动作的耦合。
- **测试**：把 `replay-check.mjs` 从「读 module/webroot 产物」改为「读构建产物 + 注入 fixture」，按页面断言，v4/v5 共用。

### 6.3 前端与核心的接口

现状本质是「把 UI 的形状写进了 shell 的输出」。v5 应该反过来：**先定 schema，再让 UI 去适配**。

建议目标形态：本地 HTTP over 127.0.0.1（管理器 WebView 只能访问 `http(s)`，unix socket 需经代理进程），带一次性 token，仅监听回环：

```
GET  /v1/contract                 → { api: 5, commands: [...], fields: {...} }
GET  /v1/status                   → { state, modVersion, injected, libState, seedBytes,
                                      keystorePid, daemonAlive, keybox: {file, notAfter, days, sha256},
                                      targetEntries, propsMasking, autosync, propsOk }
GET  /v1/identity                 → { fields: {FINGERPRINT, ...}, spoof: {...}, catalogUpdatedAt }
GET  /v1/targets?view=apps        → { entries: [{pkg, label, isSystem, uid, included}] }
GET  /v1/props                    → { rows: [{name, want, current, status}], appliedAt }
POST /v1/props/apply              → { applied, mismatch }
GET  /v1/keybox/pool              → { entries: [{file, notAfter, days, active, status}] }
POST /v1/keybox                   → { saved, bytes, sha256 }
POST /v1/identity                 → { saved, fields, restarted }
GET  /v1/log?tail=120             → { lines: [{ts, level, text}] }
GET  /v1/doctor                   → { checks, bad, warn, skip, rows: [{name, status, detail, next}] }
GET  /v1/events (SSE)             → 状态变更、出证、日志增量（替掉 5 s 轮询）
```

配套：统一错误体 `{ error: { code, message, hint } }`，HTTP 状态码与业务码分离；每个字段有 `since` 版本；写操作幂等（`Idempotency-Key`）。

兼容策略：**双后端、单 schema** —— `bridge.js` 抽象成 `transport` 接口，`httpTransport` 与 `execTransport` 都实现同一份 schema（exec 适配器负责把 JSON 翻译成 `webui.sh` 调用并解析 kv/TSV）。这样旧管理器、无网络、无 core 的环境仍能用，新环境逐步切到 HTTP + SSE；同时 CLI/自动化可以直接复用这套 API（现在的 `webui.sh` 输出对机器不友好）。

风险与约束：WebView 起本地端口需确认管理器允许 `fetch('http://127.0.0.1:…')`（KSU/APatch 的 WebView 未开 mixed-content 限制时可行，需真机验证）；端口 + token 必须随管理器会话生成，不能写死；unix socket 方案需要先有代理进程，建议排在 HTTP 之后。

### 6.4 迁移顺序

1. 定 `schema/v5.json`（字段、类型、错误码）+ fixture。
2. 写 `execTransport` 适配层，v4 页面在旧通道上跑通 schema（此时 UI 不动，只换数据层）。
3. UI 按页面重写，先换「主页 + 日志」（读写最频繁），再名单/身份/keybox。
4. 加 HTTP 服务与 SSE，切 `httpTransport`，`execTransport` 留作降级。
5. 把 `verify.mjs`/`replay-check.mjs` 迁到新产物与新 fixture，纳入 CI 门槛。
