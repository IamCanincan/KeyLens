# 交接：三家后端重构（refactor/three-backends）

> 写给下一个接手的 agent。目标读者只有代码，不需要上一轮对话。
> 最后更新：2026-12-03

## 0. 一句话现状

P1（多后端模型）、P2（`backends` 命令）、P3.1（Tricky 名单适配器）、P3.2（TEESim / OMK
名单适配器）、P3.3（命令层 `backend=`）、P3.4（keybox 三家适配 + `keybox-save backend=`）、
P4（主页三家矩阵改用 `backends` 的版本与能力位）、P4.5（界面设计层按 Material 3
Expressive 重做，参考 Opticon）
已完成并推送；**下一步是 P5：golden / 文档 / 三家真机冒烟**。

## 1. 仓库与分支

- 仓库：`D:\Github Repositories\KeyLens`（Windows；构建与测试在 WSL Debian 里跑）。
- main：`2509167`「发版 3.0.7」。main 上的定位是**控制台/插件**：不实现 KeyMint，
  只统一读写 Tricky Store / TEE Simulator / OhMyKeymint 三家的名单、补丁、keybox、伪装属性。
- 工作分支：`refactor/three-backends`，提交链（旧 → 新）：

  | 提交 | 内容 |
  |---|---|
  | `4945c93` | P1：`docs/REFACTOR-THREE-BACKENDS.md` + `rust/src/backends.rs`（探测与能力模型）+ `Root::at` |
  | （chore） | 补 `rust/src/backend_config.rs`：main 的 `main.rs` 一直 `mod backend_config;`，但文件从未入库 |
  | `8877d9d` | P2：`backends` 命令（Rust + shell 双侧） |
  | `8726d10` | P3.1：`rust/src/adapters.rs` 骨架 + `TrickyAdapter` + 4 条单测 |
  | （chore） | `teesim_apps` / `omk_scoop` 从私有改为 `pub(crate)`，供 P3.2 复用 |
  | `31f2cbb` | P3.2：`TeesimAdapter` / `OmkAdapter` + 4 条单测；工厂三家都返回 `Some` |
  | `f8e3f21` | P3.3：命令层 `backend=<id>`（Rust + shell）+ 16 条 parity 臂；`lock::acquire` 补父目录 |
  | `14a9481` | P3.4：`BackendAdapter` 补 keybox 面（`keybox_path`/`read_keybox`/`write_keybox`）+ `keybox-save backend=` + 9 条 parity 臂 |
  | `9116af3` | P4：主页三家矩阵改吃 `backends`（版本 + 能力位 + `config-only` 档），不做后端选择器；产物重建 |
  | `827374f` | P4.5：界面设计层按 Material 3 Expressive 重做（`app.css` 整份重写 + `screens.js` 原语 + `theme.js` 表面着色）；新增 `tools/md3e-build/shots.mjs` 截图台架 |
  | `0b839d5` | P4.5 二轮：功能页「这一版能做什么」能力卡（caps 驱动）、主页提示收紧、窄屏英雄卡；`ui-shape` 断言改认设计令牌 |

- 远端已推送同名分支。`git log --oneline main..refactor/three-backends` 可看全部。

## 2. 设计（必读）

见 `docs/REFACTOR-THREE-BACKENDS.md`。三个关键点：

1. **三层**：界面只认能力（`Caps`）→ 适配层（`trait BackendAdapter`）→ 三家真实文件。
   界面不允许出现 `if backend == "omk"` 这类分支。
2. **顺序固定**：`detect_all()` 固定 tricky → teesim → omk，方便界面与快照稳定；
   「谁在实际接管」用 `primary()`，优先级 teesim > tricky > omk，与旧 `backend::detect()` 一致。
3. **状态语义**：`active`（模块目录在、无 `disable`/`remove`）、`disabled`（有标记）、
   `config-only`（没有模块目录但配置文件还在，迁移残留）、`absent`（只有 `fallback()` 会返回）。

`Caps` 字段：`targets`、`keybox`、`patches`、`identity`、`per_app`、`hot_apply`、`intercept`。
三家取值：Tricky 无 `identity`/`hot_apply`；TEESim 全有除了 `intercept`；OMK 再加 `intercept`。

## 3. 已完成的部分

### 3.1 `rust/src/backends.rs`

- `Caps::of(BackendId)`、`struct Detected { id, module_dir, state, version, dir, target, keybox, caps }`；
- `detect_all(&Paths)`、`primary(&Paths)`、`fallback(&Paths)`；
- `teesim_keybox(&Paths)`：读 `teesim_config` 的 `default_keybox`（绝对路径原样、相对名拼到 `teesim_dir`）；
- `version_of(module_dir)`：读后端自己 `module.prop` 的 `version=`；
- 命令层三个函数：`id_str(id)`、`caps_csv(caps)`（顺序固定）、`listing(&Paths)` / `listing_from_env()`。
- 输出格式（`backends` 命令，**Rust 与 shell 必须逐字节一致**）：

  ```
  count=2
  tricky	active	v1.9.0	targets,keybox,patches,per_app
  teesim	active	v2.1.0	targets,keybox,patches,identity,per_app,hot_apply
  ```

  字段之间是 TAB；版本取不到写 `-`。shell 侧实现在 `module/webui.sh` 的 `cmd_backends()`，
  已与 Rust 对齐并跑过 `rust/parity.sh`。

### 3.2 `rust/src/adapters.rs`（当前文件，约 440 行）

- `trait BackendAdapter`：`id()` / `target_path()` / `read_targets()` / `write_targets()` /
  `keybox_path()` / `read_keybox()` / `write_keybox()`；后三个在 P3.4 才加，前两个有默认实现：
  读 `keybox_path()`，缺文件＝`Ok(None)`；写走命令层的 `commit_target`（旧文件进 `.bak` →
  同目录临时文件 rename）再钉 0600，备份路径由调用方给。
- `TrickyAdapter`：`target.txt` 行式，读时保留 `pkg?` / `pkg!` 修饰、跳过 `#` 与空行；
  写时 trim → 排序 → 去重 → 整份覆盖，内容相同返回 `Ok(false)` 不落盘；文件不存在＝空名单。
  keybox = `<tstore_dir>/keybox.xml`。
- `TeesimAdapter`：`target_path()` = `p.teesim_config`；读走 `read_cmds::teesim_apps`
  （缺文件＝空名单），写走 `teesim_apps_rewrite`，**保序**、不重排 JSON、不动其它键；
  读旧字节 → 比较新字节，相同返回 `Ok(false)`；结构认不出返回
  `InvalidData`「config.json 结构不认识，拒绝改写」且不落盘；配置文件不存在时写报
  `NotFound`「配置不存在：<path>」。`keybox_path()` 直接复用 `read_cmds::keybox_path_for`
  （config 的 `default.keybox`：相对名拼到 `teesim_dir`、绝对路径原样、缺键退回 `keybox.xml`）。
- `OmkAdapter`：`target_path()` = `p.omk_injector`；读 `omk_scoop`、写 `omk_scoop_rewrite`，
  保留注释与其它键，错误文案「injector.toml 结构不认识，拒绝改写」。
  keybox = `<omk_dir>/keybox.xml`。
- `adapter(&Paths, BackendId) -> Option<Box<dyn BackendAdapter + '_>>`：三家都返回 `Some`。
- 名单落盘走 `write_atomic(&Path, &[u8])`：同目录 `.tmp` + rename + `chmod 600`。
- 单测 10 条：Tricky 4 条（原样 token、缺文件、排序去重幂等、清空）+ P3.2 4 条
  （TEESim 往返且保留其它键、OMK 往返且保留注释、结构不认识时拒写且原文不变、工厂
  `target_path` 指向正确文件）+ P3.4 2 条（TEESim keybox 路径跟随 config 的 `default.keybox`
  且缺键退回 `keybox.xml`；Tricky keybox 往返、备份拿的是替换前的旧内容、权限 0600）。

## 4. 已完成：P3.3（命令层 `backend=`）

参数语法：`<cmd> backend=<id> [载荷]` —— 前缀只认「`backend=` + 首段 + 一个空格」，其余原样
交给载荷校验（多个空格、`backendx=omk` 都不会被误吃）。缺省不带前缀时行为与旧版逐字节一致
（仍是 `detect()` / `detect_backend` 的探测结果）。

- 生效命令：`targets`、`restore-app`、`restore-apps`、`remove-apps`（`restore-app` 不在
  §2.2 的最小三件里，但为一致性一并支持；前端不传该前缀，缺省路径不变）。
- 未知 id：`未知后端：<id>（可用：tricky / teesim / omk）`，退出码 1，Rust 与 shell 同文案。
- Rust：`backend::by_id(&Paths, BackendId) -> Backend` 不看模块是否启用（`backend=` 的语义
  就是「按名字找路径」）；`read_cmds::split_backend_arg` 统一解析，四个命令签名改成接收整段参数。
- shell：`lib/backend.sh` 新增 `kl_split_backend`（设 `KL_ARG_BACKEND` / `KL_ARG_REST`）与
  `kl_bind_backend`（有前缀 `use_backend`，否则 `detect_backend`）；`cmd_targets` 也改走它，
  派发把 `$ARG` 传进去；`cmd_restore_app(s)` / `cmd_remove_apps` 去掉自己那句 `detect_backend`。
- 帮助：`webui.sh` 的 `cmd_help`、Rust `main.rs` 的 `USAGE`、`rust/golden/help.txt` 三处同步。
- 顺手修的 bug：`lock::acquire` 在父目录不存在时 `create_dir` 永远失败、6 秒后误报
  「守护进程正在写入」。现在先 `create_dir_all(parent)`（与 shell `use_backend` 对 omk 的
  `mkdir -p` 对齐）。`backend=omk` 在没有 omk 状态目录的机器上就靠这个。
- parity 新增「backend= 选后端」臂 16 条：夹具三家并存（tricky 模块启用→探测 tricky；
  teesim/omk 只有配置文件），覆盖缺省、三家 `targets`、未知 id、三个写命令的输出与目标文件
  逐字节、别家文件没被动、只有前缀没包名报「参数为空」。

### 4.1 验收（当前基线：`99 passed`、`全部通过（chk 用例 306 项）`）

```sh
wsl -d Debian --cd '/mnt/d/Github Repositories/KeyLens/rust' -- sh -c 'cargo test --release 2>&1 | tail -2'
wsl -d Debian --cd '/mnt/d/Github Repositories/KeyLens/rust' -- sh -c 'cargo build --release'   # parity 前必须先构建
wsl -d Debian --cd '/mnt/d/Github Repositories/KeyLens/rust' -- sh -c './parity.sh 2>&1 | tail -1'
```

### 4.2 注意

- 写名单的 `.bak` 备份、预览、root 属主处理仍在命令层，没有搬进适配器 —— 别顺手搬。
- 前端 `webui/src/bridge.js` 的 `WRITE_CMDS` 结果键（`restore-apps→restored`、
  `remove-apps→removed`）没动。P4 定的结论是**不做后端选择器**（见 §6），
  所以界面现在也不传 `backend=`：要指定后端用命令行 / 桌面版。

## 5. 已完成：P3.4（keybox 三家适配）

- 适配器补 keybox 面：`keybox_path()` / `read_keybox()` / `write_keybox()`。三家只有路径不同
  （Tricky、OMK 固定 `keybox.xml`；TEESim 复用 `read_cmds::keybox_path_for` 读 config 的
  `default.keybox`，**没有第二份解析**），落盘语义直接复用命令层的 `commit_target`（旧文件 →
  `.bak` → 同目录临时文件 rename）再钉 0600。校验 / 加锁 / 日志仍留在命令层。
- `keybox-save` 支持 `backend=<id>` 前缀：走 P3.3 的 `split_backend_arg` + `backend::by_id`，
  结构校验按解析出的后端走（tricky 能过的单证书 XML，`backend=teesim` 必须拒）。
  shell 侧 `cmd_keybox_save` 改 `kl_bind_backend`，`enc="$KL_ARG_REST"`。
- 帮助三处同步加了 `keybox-save`（`webui.sh` / `main.rs` USAGE / `golden/help.txt`）。
- parity 新增「keybox-save backend=」9 条臂：夹具三家都在（tricky 模块启用→探测 tricky；
  teesim config 指定 `kb-teesim.xml`；omk 状态目录存在），覆盖 teesim 写 config 指定的文件名、
  omk 写 `keybox.xml`、别家 keybox 没被动、跨后端结构被拒、未知 id、只有前缀没内容。
- 验收：`99 passed`、`全部通过（chk 用例 306 项）`。

## 6. 已完成：P4（界面三家后端矩阵）

- 取舍：**不做后端选择器**。三家抢同一个 keymint HAL，同时启用时模块直接停写
  （`backends_conflict`），"在界面上选后端"没有可执行的含义；界面只讲清
  「现在是谁在生效、这一版能做什么」。
- `webui/src/bridge.js`：新增 `S.backends` 与 `loadBackends()`，解析
  `count=N` + `id<TAB>state<TAB>version<TAB>caps`；`ensure('base')` 带上它。
  契约未就绪时先等一次（并发的 `contract` 只发一次，`contractOnce()`）；
  老命令层没有 `backends` 时**静默退回 status 三键** —— 不发命令、也不把
  「命令层没有」判成「界面比命令层新」（那会把整个写入面挂掉）。
- `webui/src/screens.js` 的 `backendMatrix()`：有 `backends` 时支持行 = `v版本 · 能力`
  （`CAP_LABEL` 把 caps 逗号串映成短中文，这一处不按后端名猜能力 —— 名字判断
  仍留在配置页：三家的表单对应三份不同的文件格式，能力位还没细到能替代它），
  当前生效那家前缀「当前生效的就是这一家」+ 右列 ●；`BSTATE` 补 `config-only` 一档
  （只有配置文件残留 ≠ 未安装，否则用户会照提示去装模块、把残留配置盖掉）；
  `backends` 读失败（`S.backends.err`）单独给一行提示，不用状态行冒充版本。
- 台架：`demoResult` 补 `backends` 假数据（真形状；`conflict=1` 时三家全 active），
  契约命令表同步加 `backends`（两侧命令表本来就都有，只是界面此前没用它）。
- 产物：`node tools/md3e-build/build.mjs --ship` → `module/webroot/index.html`（813 KB）。
  静态闸门全绿：`tests/ui-shape.js`、`tests/accent-theme.mjs`、`tools/kv-shape-check.mjs`、
  `icon-gate.mjs`、`check-artifact.mjs`、`name-residue-check.mjs`、`klpatch-init-check.cjs`、
  `module-scope-check.mjs`、`doc-consistency.mjs`、`mutate-scope.cjs`。
- 提交：`9116af3`。

## 7. 下一步（P5）

- `rust/golden/*` 补 `backends.txt`（目前没有脚本消费 golden，补之前先确认谁读）。
- 文档：`README` / `docs/REFACTOR-THREE-BACKENDS.md` 的 P4 段落改成"已落地"。
- 三家各自真机冒烟：宿主接 Tricky / TEE Simulator / OhMyKeymint 各跑一遍主页矩阵 +
  名单 + keybox 写入（真机才看得到 `config-only` 与互斥横幅的真实样子）。
  已做 OMK 一家，结果见 §7.1；Tricky / TEE Simulator 两家仍缺。
- 可选：把 caps 用在配置页的二级卡上（见 §6 里为什么还没做）。

### 7.1 真机冒烟记录（2026-12-03，OhMyKeymint）

- 设备：Sony XQ-DQ72 / Xperia 1 IV，Android 17（LineageOS 24 nightly，`userdebug`，
  `adb root` 可用），arm64-v8a，KernelSU + OhMyKeymint `1.3.0-934cb7c`。
- 安装：`node tools/build-zip.mjs` → `ksud module install` 成功；装机遇后端探测选 OMK，
  并把 `injector.toml` 的 5 条 scoop 初始化好（`com.android.vending`、
  `com.eltavine.duckdetector`、`com.google.android.gms`、`com.google.android.gsf`、
  `io.github.vvb2060.keyattestation`）。重启后 `modules_update/keylens` 正常搬到
  `modules/keylens`，`webroot/index.html` 与本地产物 sha256 一致（`cfce1175…`，838708 字节）。
- 开机后 `status`：`daemon_alive=1`，日志 9 行（`👀 监听方式：inotifyd`、
  `🚀 开机完成（等了 22 秒）`、`✅ 守护进程就绪`、`ℹ️ 列表内容一致，本次未落盘`）。
  守护进程监听的是 `/data/system/packages.list`（`service.sh` 的 `WATCH_DIR`），
  不是 `injector.toml` —— 所以 `touch` 名单文件不会产生日志，属预期。
- `backends`：`count=1`、`omk	active	1.3.0-934cb7c	targets,keybox,patches,identity,per_app,hot_apply,intercept`。
- 同机逐字节对拍 `sh webui.sh <cmd>` vs `bin/keylens <cmd>`（同数据、同 rc、空输出也比）：
  `backends` / `status` / `targets` / `targets backend=omk` / `backend-info` 全一致；
  `targets backend=teesim` 两边都 rc=1 且 stderr 都是「目标文件不存在：/data/adb/teesim/config.json」；
  `targets backend=zzz` 两边都 rc=1 且都是「未知后端：zzz（可用：tricky / teesim / omk）」；
  写路径只试了无副作用的两条：`restore-apps com.eltavine.duckdetector`（已在名单，两边 rc=0、
  输出 `restored=0`）、`remove-apps com.nonexistent.keylens`（两边 rc=1）。
- 未验（要装对应后端模块或动真 keybox）：Tricky / TEE Simulator 的矩阵行与 `config-only`、
  两家互斥横幅、`keybox-save` 真机写入。
- **WebUI 真机已验**：KernelSU 管理器里模块是启用态、描述行就是 `status` 的一句话；
  点「<>」进页面，主页矩阵三行正确 —— Tricky / TEE Simulator 显示「未安装」，OhMyKeymint 那行是
  「当前生效的就是这一家 · v1.3.0-934cb7c · 名单 · keybox · 补丁表 · 身份 · 按应用 · 热生效 · 拦截」，
  证明 `backends` 的版本与七个 caps 在真机上真的喂到了界面。冒烟时看到两个小瑕疵（不阻塞）：
  ① 能力行在窄屏会把版本号从中间折行（`v1.3.0-` / `934cb7c`）② 「三家后端」旁的图标在这个
  字体子集下像个小圆圈，需要确认是不是 `label` 连字的字形。两条都记进 §7 的待办。
- 冒烟期的环境坑：**`module/webroot/index.html` 里的中文被 esbuild 转成 `\uXXXX`**，
  直接 `grep 只有配置文件残留` 会得 0，别误判成没打进去；要查就 `grep -c '\\u53ea\\u6709'`
  或干脆比 sha256。

## 8. 环境与坑（都是踩过的）

- **改前端必须重建产物**：`node tools/md3e-build/build.mjs --ship`（同时写
  `webui/dist/index.html` 与 `module/webroot/index.html`；`--check` 比新鲜度）。
  只改 `webui/src/*` 不重建 = 真机还是旧界面，CI 也不会替你重建。
- **`tools/json-flat-set-check.cjs` 要 `awk`**：Windows 本机没装 awk 时会在
  `JSON.parse` 上空指针（`Unexpected end of JSON input`），属环境差异，不是代码坏；
  Linux / WSL / CI 上跑。其余静态闸门纯 node，Windows 可直接跑。
- **Rust 只能在 WSL 编**：`read_cmds.rs` 用了 `std::os::unix`，Windows 本机 `cargo test` 直接报
  `E0433: cannot find unix in os`。一律用上面的 `wsl -d Debian --cd ...`。
- **`parity.sh` 是逐字节的**：`contract` 的命令表来自 `module/webui.sh` 的 `KL_COMMANDS`，
  和 Rust 的 `COMMANDS` 必须同序同内容；改一边不改另一边必红。同理 `help`、`log`、`backups`、
  `preview` 都有专门的对拍臂。
- **`parity.sh` 会检查二进制时间戳**：`rust/src` 比 `rust/target/release/keylens` 新时会直接
  拒跑，先 `cargo build --release` 再对拍。
- **`module/webui.sh` / `module/lib/*.sh` 是 UTF-8 带中文注释**：PowerShell 的
  `Set-Content`/`Out-File` 按 ANSI 写会毁文件（踩过两次，`SyntaxError: Invalid or unexpected token`）。
  只用 `edit` / `write` 工具改，或 node 写 UTF-8 无 BOM。
- **PowerShell 5.1 的 here-string 在单行命令里不可靠**：`$x=@'...'@` 会静默变成空串，
  随后 `.Replace(a, "")` 把内容删掉。Rust 文件不要用 PS 做整段替换，用 `write` 整份重写。
- **`stash@{0}` 里有一批未合并的 WIP**（`README.md`、`module/lib/backend.sh`、`module/webui.sh`、
  `rust/parity.sh`、`rust/src/read_cmds.rs`）。不要直接 apply：它会删掉当前仍在用的
  `backend_state` / `tricky_patches_rows` / `value_span`，把构建打断。需要时只从里面挑片段。
- `rust/src/backend_config.rs` 曾经「被引用但未入库」，已补提交；它依赖 `read_cmds::value_span`
  是 `pub(crate)`（现在是）。`cargo build` 里 8 条 `never used` 警告都来自这个文件，属既有噪音。
- `cargo fmt --check` 在基线就不是干净的（`adapters.rs` 里也有既有的长行），不要整份
  `cargo fmt`，会把无关行一起动。
- 构建产物在 `rust/target/`，不跟踪。

## 9. 已完成：P4.5（界面设计层重做，参考 Opticon）

用户要求「界面完全重构，参考 `D:\Github Repositories\Opticon` 的风格」。Opticon 是一个
Kotlin / Jetpack Compose 的 Material 3 Expressive 应用，可抄的是**设计语言**，不是代码。

### 9.1 抄了什么

| Opticon（Compose） | 本项目（Web / md3e-web） |
|---|---|
| `MaterialExpressiveTheme` + MotionScheme 弹簧 | 库自带的 `--md-sys-motion-*`（本身就是 expressive 的 `linear(...)`），CSS 里只引令牌，不写死时间 |
| 卡片 `surfaceContainerHigh` + 1dp `outlineVariant` 描边（不用阴影） | `md-card.card` 默认透明；有表单/输入/日志台时自动升成 `.panel`：`surface-container-high` + `outline: 1px solid var(--line); outline-offset: -1px` |
| 组内行首末 28dp、中间 8dp、2dp 缝 | `md-list` 行 `border-radius` 首末 `var(--kl-r-xl)`、其余 `var(--kl-r-s)`，缝隙 2px |
| `GroupTitle` = titleSmall 主色 | `.sec-h b`：14px / 600 / `var(--md-sys-color-primary)` |
| `MenuRow`：40dp `IconTile`（12dp 圆角、22dp 图标、`surfaceContainerHighest` 底）+ 标题 + 副标题 + chevron | `tile()` 原语 + `md-list-item`（已不再是 24px 裸图标） |
| `HeroCard`：`primaryContainer` 底、反色图标块、右上 132dp/10% 水印 | `md-card.hero`：`primary-container` 底、`.tile.inv` 反色块；水印做了又撤 —— 状态芯片占着右上角，两者叠着脏，Logo 已够识别 |
| 说明文字用 6dp 圆点列表 | `insetNote()` 的 `.note-dot` |

顺带把 `theme.js` 的「强调色」从「只染 6 个角色」扩到**连同表面层一起染**：
`SURF_ROLES` 七个表面/描边角色按各自 tip（1.2–3.0）拿一点同一色相的彩度
（`c = min(0.055, d[r].C * tint + 0.004)`，明度照抄库值）。这样浅色下卡片带一层很淡的
紫、深色下是偏蓝的黑，接近安卓动态配色「同一色系」的观感；因为明度不动，对比度不受影响。

### 9.2 改了哪些文件

- `webui/src/app.css` —— 整份重写（约 430 行）。令牌：`--kl-r-xl/-l/-m/-s/-xs`（28/20/16/12/8）、
  `--kl-row`/`--kl-row-in`（行/行内块底色，`.panel` 会覆盖）、`--kl-spring`、`--kl-dur 280ms`。
  页面标题 28px/600；`--nav-h` 80→88；`.view` 内边距 16px。
- `webui/src/screens.js` —— 新增 `tile(iconName, cls)` / `watermark(iconName)` 原语；`renderFunc`
  菜单行与 `backendMatrix` 行首换成 40px 图标块；英雄卡统计改 2×2 网格（`.hero-v` 18px/24px，
  四列时 `v2.2.19.5-yuzu` 会被折成三行）；`状态芯片` 保留在右上；体检按钮 `tonal → filled`
  （`primary-container` 上 tonal 几乎看不见）；能力位从矩阵行里挪到列表下方一句
  「这一版能做的事：…」，行副标题只报版本（否则窄屏把 `● 启用` 挤进文字中间）。
- `webui/src/theme.js` —— 上面那段表面着色。
- `tools/md3e-build/shots.mjs` —— 新增的本地截图台架（CDP，手机尺寸 417×975、dpr 2，整页截图）：
  `--light` / `--dark` / `--sub targets,keybox` / `--at <页序号>` / `--boxes` / `--eval <js>`，
  产物落 `shots/`（已进 `.gitignore`）。**本机没装 Chrome**，要设
  `$env:CHROME='C:\Program Files (x86)\Microsoft\EdgeCore\158.0.4370.33\msedge.exe'`。
  浅色档要真点设置页的「浅色」芯片 —— demo 的 `env.sys_dark=1` 写死，加 `--light` 不行。
- 产物：`module/webroot/index.html`（843,870 字节）。

### 9.3 验收

`node tools/md3e-build/build.mjs --ship` 后：

- `node tools/md3e-build/verify.mjs` → **断言 180 项全过**（含「页标题在内容里且是 28px」这条，
  所以标题字号不能随手改小）。
- 静态闸门全绿：`tests/ui-shape.js`、`tests/accent-theme.mjs`、`tools/kv-shape-check.mjs`、
  `tools/md3e-build/icon-gate.mjs`、`check-artifact.mjs`、`tools/name-residue-check.mjs`、
  `tools/klpatch-init-check.cjs`、`tools/module-scope-check.mjs`、`tools/doc-consistency.mjs`、
  `tools/mutate-scope.cjs`（`json-flat-set-check.cjs` 要 awk，Windows 上跳过）。
- 截图：主页 / 功能 / 日志 / 设置 浅深两套 + 目标名单 / 后端配置 / keybox 二级页，均人工看过。
- 真机：`module/webroot/index.html` 已 push 到 `/data/adb/modules/keylens/webroot/`
  （sha256 与本地产物一致），**待用户在设备上解锁后打开 WebUI 复核**（当时锁屏，无法自动进）。
- 提交：`827374f`。

### 9.4 第二轮（`0b839d5`）：数据驱动的能力卡 + 窄屏

- 功能页底部补了一张 `panel` 卡「这一版能做什么」：直接读 `backends` 报的 `caps`
  （`capsLabel()` 同一套短标签），**只画当前生效那一家**；互斥、或 `backends` 读失败时
  不画 —— 能力位是"这家能做什么"，没读到就别画成"什么都不能做"。
- 主页提示收成一句（原来把能力位也写在主页，和功能页重复）；`● 当前生效的就是这一家`
  这句字面量必须留 —— `verify.mjs` 的 `must` 列表认它。
- 窄屏：英雄卡顶行 `flex-wrap:nowrap`（360px 下状态芯片原本会掉到第二行），
  `<=380px` 名字降到 20px（24px 时 `OhMyKeymint` 会从词中间折断）。
- 闸门同步：`tests/ui-shape.js` 里三条"源码字面量"断言改认设计令牌 ——
  圆角 `--kl-r-xl`、行底色 `--kl-row-bg`（可回退到 surface-container-high）、
  分组标签不再挂光圈点（Opticon 的 `GroupTitle` 就是一行主色小标题）。
  改字面量是有意的：像素值归设计层，闸管的是"组首大角 / 行距 2 / 行面 !important"这些行为。
- `tools/md3e-build/shots.mjs` 加 `--w <px>`（窄屏截图）与 `--subat <菜单项>`
  （进二级页再跑 `--eval`，查 DOM 用）。

### 9.5 真机复核（2026-12-03 10:43，已做）

`isKeyguardShowing=false` 后从 KernelSU 3.3.1 的模块页点 KeyLens 那一行的「<>」进 WebUI，
产物是 `49eeea72…`（845,096 字节）：

- **主页（浅）**：动态取色生效 —— 强调色 `#7195ae`（SystemUI overlay，色相 239°），
  英雄卡是这一套配色的 primary-container；`KEYLENS` 眉标、版本胶囊、四个统计格、
  `运行体检`（filled）、`三家后端` 三行（Tricky/TEE Sim「未安装」+ 描述，OMK「● 启用」+ 版本）
  都和本地 417px 稿一致。
- **功能（浅）**：四行菜单 + 底部「这一版能做什么：名单 · keybox · 补丁表 · 身份 ·
  按应用 · 热生效 · 拦截」—— 内容是**真机 backends 报的 caps**，不是写死的。
- **日志（浅）**：行数芯片、筛选芯片、搜索域、自动刷新、日志台（`03-28` 那条
  "已按配置写入 ro.boot.vbmeta.digest"、`12-03 08:44` 开机的六条）排版正常。
- **设置（浅）**：跟随系统/浅色/深色三颗芯片、`强调色 #7195ae…`、界面自检五行正常。
- **目标名单（浅）**：4 颗视图芯片（第 5 颗横向可滚）、搜索域、提示三行、
  「1 条本机已经查不到」+ 清出、五行应用行（真图标/首字块）正常。
- **切到深色**：主页英雄卡变深青 primary-container、行面与导航药丸同步变深，
  说明 `--kl-row-bg` / `--md-sys-color-*` 这套令牌在真机上跟着 `applyAccent` 走。
- **keybox（深）**：panel 卡 + 三行元数据 + 说明段 + 文本域 + 保存按钮都在。

结论：**设计层与数据层在真机上都对**。留了两个不是缺陷的观感项：悬浮药丸会盖住
滚动中的内容（浮动导航的常态，滚到底有 padding 兜底）；`设置·桥接` 那行把 ksu 的
命令表原样列出来，占三行 —— 想看的话可以缩成"扫到 N 条命令"。

### 9.6 已知没做完 / 下一步可做

1. 顶栏还是「滚动后 22px 标题淡入」的旧行为；Opticon 是大标题栏随滚动收起 —— 要动
   `app.js` 的 `injectSheet` 与 `md-top-app-bar` 的 `large` 模式，风险比 CSS 高，未做。
2. `log` 页的四颗行数芯片在 360px 屏上会折成两行（可以，不挤）；真机窄屏再确认一次。
3. `设置·桥接` 行可以考虑缩略（现在是 `ksu[enableEdgeToEdge,exec,...]` 全量）。
4. 如果以后要按能力位**隐藏入口**（比如 Tricky 没 identity 就不画身份卡），得先让
   配置页的渲染也读 `caps`——现在是按 `backend` 名字分叉（三份文件格式本来就不同）。

