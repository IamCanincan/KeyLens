# 三家后端重构设计（2026-12-03）

> 目标：KeyLens 从「同一时刻只有一个生效后端」变成「同时完美适配 Tricky Store / TEE Simulator / OhMyKeymint」，
> 界面按各家的真实能力呈现，不再用一套字段硬套三家。

## 1. 现状（重构前）

- `rust/src/backend.rs::detect()` 只返回**一个** `Backend`，优先级 teesim > tricky > omk；
  其余后端即使装着也看不见。
- 命令面混着三种东西：后端无关的读命令、以「当前后端」为隐含对象的写命令、以及
  `tricky-*` / `teesim-*` / `omk-*` 三组专有命令。界面必须自己知道「现在是谁」才能决定显示什么。
- 三家格式差异（写死的知识）：

| | Tricky Store | TEE Simulator | OhMyKeymint |
|---|---|---|---|
| 名单 | `target.txt`：`pkg`、`pkg?`、`pkg!` | `config.json` 的 profiles（`apps` 数组、按 profile 分组） | `injector.toml` 的 `scoop`（+ `[filter]` deny） |
| keybox | `keybox.xml` | `config.json` 的 `default_keybox`（相对 `/data/adb/teesim`） | `keybox.xml`（在 `/data/misc/keystore/omk`） |
| 补丁 | `security_patch.txt`（全局段 + `[包名]` 段） | `profiles.<name>.patchLevel.{system,vendor,boot}` | `config.toml` 的 `[trust]` 四档 |
| 身份 | 不支持（Tricky 不管机型） | `profiles.<name>` 的品牌/机型/序列/IMEI… | `config.toml` 的 `[device]` 全套 |
| 生效代价 | 重启 keymint | 重启（部分键热生效） | `hot` / `restart keymint` / `restart injector` / `reboot` |

## 2. 目标架构

三层，互不越界：

```
UI（webui）          只认「能力」与「统一模型」，不认后端名字
   │  命令：backends / backend-info / targets / keybox / identity …（带 backend=<id>）
   ▼
适配层（rust/src/backends/）
   │  trait BackendAdapter：每家一个实现，负责 读/写/校验/生效/回滚
   ▼
文件（三家的真实格式）
```

### 2.1 统一模型

```rust
struct BackendInfo {
    kind: Kind,              // tricky | teesim | omk
    module_dir, version, state: Active|Disabled|Removed,
    capabilities: Caps,      // 能不能读/写名单、keybox、补丁、身份、逐应用、热生效
    apply_cost: Cost,        // Hot | RestartKeymint | RestartInjector | Reboot | Manual
}

struct TargetEntry { pkg: String, mode: Allow | Deny | Optional, source: Profile(String) }

enum IdentityField { Brand, Device, Product, Manufacturer, Model, Serial, Imei, Imei2, Meid, OsVersion, Patch(System|Vendor|Boot) }
```

`Caps` 是界面唯一的分支依据：

| 能力 | tricky | teesim | omk |
|---|---|---|---|
| `targets_read/write` | ✓ | ✓ | ✓ |
| `targets_modes` | 普通/可选(`?`)/排除(`!`) | profile 分组 | scoop / deny |
| `keybox_read/write` | ✓ | ✓（按 profile 指到文件） | ✓ |
| `patch_read/write` | ✓（全局 + 按包名段） | ✓（按 profile） | ✓（全局） |
| `identity_write` | ✗ | ✓（按 profile） | ✓（全局） |
| `per_app` | 补丁 | 身份 + 补丁 + keybox | scoop 名单 |
| `hot_apply` | ✗ | 部分 | 四个补丁字段 |
| `switches`（拦截/开关） | ✗ | ✗ | `[intercept]` 十项 |

### 2.2 命令面

保留现有命令（兼容 golden / parity），增量补三条：

- `backends`：列出所有检测到的后端（`kind/state/version/module_dir/capabilities`）。
- `targets backend=<id>`、`keybox-info backend=<id>`：读命令加可选 `backend=`，缺省仍取「优先后端」，
  旧调用不受影响。
- 写命令统一加 `backend=<id>`（缺省同旧行为）；`tricky-*`/`teesim-*`/`omk-*` 保留为别名，
  内部走适配层，不再各自实现校验。

### 2.3 适配层接口

```rust
trait BackendAdapter {
    fn info(&self) -> BackendInfo;
    fn targets(&self) -> Result<Vec<TargetEntry>>;
    fn write_targets(&self, want: &[TargetEntry], preview: bool) -> Result<Applied>;
    fn keybox(&self) -> Result<KeyboxRef>;              // 路径 + 是否存在 + hash
    fn set_keybox(&self, xml: &[u8], preview: bool) -> Result<Applied>;
    fn patches(&self) -> Result<PatchSet>;
    fn write_patches(&self, p: &PatchSet, preview: bool) -> Result<Applied>;
    fn identity(&self) -> Option<Identity>;            // None = 不支持
    fn write_identity(&self, i: &Identity, preview: bool) -> Result<Applied>;
}
```

`Applied { scope: Hot|RestartKeymint|…, changed: usize, backup: Option<PathBuf>, note: Option<String> }`。

### 2.4 界面

- 首页：三张后端卡（装没装、生效没生效、版本、health），不再是「当前后端」一句话。
- 名单页：新增「后端」选择器；同一份勾选状态按三家分别落盘，切后端时显示各自的名单。
- keybox 页：显示「这份 keybox 会被哪些后端用到」，写入时按各家路径分发（同一份 XML → 三处）。
- 身份页：只有 teesim / omk 显示；tricky 显示「该后端不支持机型伪装」。
- 开关页：`[intercept]` 十项只在 omk 出现；`[filter]` deny 只在 omk 出现。

> **P4 落地时的结论（2026-12-03）**：**不做名单页的后端选择器**。三家抢同一个 keymint
> HAL，同时启用时模块直接停写（`backends_conflict`），"在界面上选后端"没有可执行的含义；
> 首页仍是三张卡，但改成吃 `backends` 的 `state/version/caps`（补 `config-only` 一档），
> 并把"当前是谁在生效"讲清楚。配置页仍按后端名分叉，因为三家的表单对应三份不同的文件
> 格式，caps 还没细到能替代它。要换后端就在 Manager 里禁用/启用，再回界面重新读取。

## 3. 分阶段

1. **P1 探测与模型**（本次）：`backends.rs` 多后端探测 + 能力表 + 统一模型 + 单测；不改任何写路径。
2. **P2 读命令**：`backends` 命令、`targets/keybox-info/identity backend=`；golden 与 parity 补臂。
3. **P3 写命令**：三家适配器实现 `write_targets`，`tricky-*` 等改为薄别名；逐家对拍。
4. **P4 界面**（已落地）：三张卡吃 `backends` 的版本与能力位；后端选择器按上面的结论不做。
5. **P5 收口**：文档、`rust/golden/*`、真机三家各自冒烟（至少两家可用）。

## 4. 验收

- 同一台机器装三家（或两家）时，`backends` 都能列出来，且各自名单/keybox 读写互不影响。
- 旧命令与旧界面在「只有一家」时行为逐字节不变（parity 现有臂全绿）。
- 每家的写操作都有 `preview` 影子路径与 `.bak`，预览不落盘。
- 真机：至少 Tricky Store + 一家模拟后端各跑一次「改名名单 → 读回 → 复原」。

## 5. 风险

- 三家格式都在演进，适配层要按「文件不存在/缺键/版本未知」降级，不能 panic。
- OMK 的 `[crypto]` 种子不可清空；TEESim 的 `patchLevel` 是嵌套对象；Tricky 的 `security_patch.txt`
  有全局段与按包段——这些硬约束必须在适配层校验，而不是交给界面。
- 多后端同时生效时，KeyMint 请求最终只会被一个后端接住；界面必须如实显示「谁在实际接管」，
  否则用户会以为三份配置都在起作用。
