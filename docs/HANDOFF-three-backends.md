# 交接：三家后端重构（refactor/three-backends）

> 写给下一个接手的 agent。目标读者只有代码，不需要上一轮对话。
> 最后更新：2026-12-03

## 0. 一句话现状

P1（多后端模型）、P2（`backends` 命令）、P3.1（Tricky 名单适配器）已完成并推送；
**下一步是 P3.2：把 TEESim / OMK 的名单适配器补进 `rust/src/adapters.rs`**。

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

### 3.2 `rust/src/adapters.rs`（当前文件，约 170 行）

- `trait BackendAdapter`：`id()` / `target_path()` / `read_targets()` / `write_targets()`；
- `TrickyAdapter`：`target.txt` 行式，读时保留 `pkg?` / `pkg!` 修饰、跳过 `#` 与空行；
  写时 trim → 排序 → 去重 → 整份覆盖，**内容相同返回 `Ok(false)` 不落盘**；
  落盘走同目录 `.tmp` + rename + `chmod 600`；文件不存在＝空名单。
- `adapter(&Paths, BackendId) -> Option<Box<dyn BackendAdapter + '_>>`：目前只有 Tricky 返回 `Some`，
  TEESim / OMK 返回 `None`（**这就是 P3.2 要改的地方**）。
- 单测 4 条，覆盖原样 token、缺文件、排序去重幂等、清空。

## 4. 下一步：P3.2（TEESim / OMK 名单适配器）

### 4.1 直接可复用的现成函数

在 `rust/src/read_cmds.rs` 里（都已 `pub(crate)`）：

- `teesim_apps(buf: &[u8]) -> Option<Vec<String>>` —— 解析 `config.json` 的 `default.apps`；
- `teesim_apps_rewrite(text: &[u8], items: &[String]) -> Option<Vec<u8>>` —— 只替换
  `default.apps` 数组，保序、保其它键，失败返回 `None`；
- `omk_scoop(buf: &[u8]) -> Option<Vec<String>>` —— 解析 `injector.toml` 的 `scoop = [...]`；
- `omk_scoop_rewrite(text: &[u8], items: &[String]) -> Option<Vec<u8>>` —— 只替换 `scoop` 数组的
  元素，保留注释与其它键。

### 4.2 要写的东西

在 `adapters.rs` 里加两个实现，并把工厂改成三家都返回 `Some`：

- `TeesimAdapter`：`target_path()` = `p.teesim_config`；读走 `teesim_apps`，写走
  `teesim_apps_rewrite`；`None` 时返回 `io::ErrorKind::InvalidData` 的错误文案
  「config.json 结构不认识，拒绝改写」（不要整份重排 JSON）。
- `OmkAdapter`：`target_path()` = `p.omk_injector`；读走 `omk_scoop`，写走 `omk_scoop_rewrite`；
  错误文案「injector.toml 结构不认识，拒绝改写」。
- 两者写前都要「读旧字节 → 生成新字节 → 相同就返回 `Ok(false)`」，落盘用同一套
  `write_atomic`（建议把现有的 `write_atomic(&Path, &str)` 泛化成 `write_atomic_bytes(&Path, &[u8])`，
  Tricky 那把字符串包一层 `as_bytes()` 即可）。

### 4.3 测试（放 `adapters.rs` 的 `mod tests`）

1. TEESim 往返：构造
   `{"version":1,"default":{"apps":["com.a","com.b@10"]},"profiles":{}}` → 读回原样 → 写
   `["com.b@10","com.c"]` → 读回一致 → 再写同样内容得到 `Ok(false)`；并断言其它键（`profiles`）没被动。
2. OMK 往返：`injector.toml` 带注释与 `block_android_package = true`，
   `scoop = [\n  "com.a",\n]` → 写 `["com.a","com.b"]` → 读回一致、注释保留、再写幂等。
3. 结构不认识：给 TEESim 一个 `{"default":{}}`、给 OMK 一个 `scoop = "x"`，断言返回 `Err` 且
   **原文没被改写**。
4. 工厂：`adapter(&p, BackendId::Teesim)` / `Omk` 返回 `Some`，`target_path()` 指向正确文件。

### 4.4 验收

```sh
# 全部单测（Windows 上编不过，必须 WSL）
wsl -d Debian --cd '/mnt/d/Github Repositories/KeyLens/rust' -- sh -c 'cargo test --release'
# 命令面对拍（改过 webui.sh 或命令表时必跑）
wsl -d Debian --cd '/mnt/d/Github Repositories/KeyLens/rust' -- sh -c './parity.sh'
```

期望：`cargo test` 90 → 约 95 项全过；`parity.sh` 仍是「全部通过（chk 用例 281 项）」。

## 5. P3.3 及以后（不在本次范围，供规划）

- P3.3 命令层：`targets` / `restore-apps` / `remove-apps` 加 `backend=<id>`（缺省 `primary()`），
  老的 `tricky-*` / `teesim-*` / `omk-*` 保留为薄别名，内部改成「解析 backend → 调适配器」。
  注意 `read_cmds.rs` 里的 `add_target_apps(b: &Backend, req)` / `remove_target_apps(b, req)`
  已经按 `&Backend` 分派，可以改成走 `adapter()`，但要保证 shell 侧逐字节一致（`parity.sh`）。
- P3.4：keybox 写入三家适配（Tricky `keybox.xml`、TEESim `config.json` 的 `default_keybox`
  或箱目录、OMK 的 `keybox.xml`），补 `read_keybox` / `write_keybox` 到 trait。
- P4 界面：三张后端卡（用 `backends` 的输出渲染）、名单页后端选择器、身份页只在 teesim/omk 出现、
  `[intercept]` 开关只在 omk 出现。**未决取舍**：同时列三张卡 vs 只显示 `primary()` 那张，
  这决定 P4 工作量，动手前先定。
- P5：`rust/golden/*` 补 `backends.txt`（目前没有脚本消费 golden，补之前先确认谁读）、
  文档、三家各自真机冒烟。

## 6. 环境与坑（都是踩过的）

- **Rust 只能在 WSL 编**：`read_cmds.rs` 用了 `std::os::unix`，Windows 本机 `cargo test` 直接报
  `E0433: cannot find unix in os`。一律用上面的 `wsl -d Debian --cd ...`。
- **`parity.sh` 是逐字节的**：`contract` 的命令表来自 `module/webui.sh` 的 `KL_COMMANDS`，
  和 Rust 的 `COMMANDS` 必须同序同内容；改一边不改另一边必红。同理 `help`、`log`、`backups`、
  `preview` 都有专门的对拍臂。
- **`module/webui.sh` / `module/lib/*.sh` 是 UTF-8 带中文注释**：PowerShell 的
  `Set-Content`/`Out-File` 按 ANSI 写会毁文件（踩过两次，`SyntaxError: Invalid or unexpected token`）。
  只用 `edit` / `write` 工具改，或 node 写 UTF-8 无 BOM。
- **PowerShell 5.1 的 here-string 在单行命令里不可靠**：`$x=@'...'@` 会静默变成空串，
  随后 `.Replace(a, "")` 把内容删掉。Rust 文件不要用 PS 做整段替换，用 `write` 整份重写。
- **`stash@{0}` 里有一批未合并的 WIP**（`README.md`、`module/lib/backend.sh`、`module/webui.sh`、
  `rust/parity.sh`、`rust/src/read_cmds.rs`）。不要直接 apply：它会删掉当前仍在用的
  `backend_state` / `tricky_patches_rows` / `value_span`，把构建打断。需要时只从里面挑片段。
- `rust/src/backend_config.rs` 曾经「被引用但未入库」，已补提交；它依赖 `read_cmds::value_span`
  是 `pub(crate)`（现在是）。
- 构建产物在 `rust/target/`，不跟踪。

## 7. 验证基线（接手时先跑一遍，确认起点没坏）

```sh
wsl -d Debian --cd '/mnt/d/Github Repositories/KeyLens/rust' -- sh -c 'cargo test --release 2>&1 | tail -2'
wsl -d Debian --cd '/mnt/d/Github Repositories/KeyLens/rust' -- sh -c './parity.sh 2>&1 | tail -1'
git -C /mnt/d/Github\ Repositories/KeyLens log --oneline -5
```

当前应为：`90 passed`、`全部通过（chk 用例 281 项）`。
