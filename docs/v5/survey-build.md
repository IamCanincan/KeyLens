# v5 前「构建 / 测试 / CI / 发布」现状盘点

- 盘点对象：`D:\Github Repositories\KeyLens` 当前**工作树**（注意：`.github/workflows/build_ci.yml`、`rust-build.yml`、`rust/src/*.rs`、`tools/build-zip.mjs`、`tools/doc-consistency.mjs` 等均有未提交改动，本盘点据工作树，不据 `HEAD`）。
- 方法：只读。读脚本/工作流源码，用 `zipfile` 与 .NET 只读打开现成 ZIP 比对条目结构，未执行任何构建或测试，未改 `docs/v5` 外的文件。
- 本机工具链实测：`node v24.20.0`、`cargo/rustc`、`git D:\Git\cmd\git.exe`、`jar`(JDK 17)、`python` 仅 WindowsApps 占位；**`sh` 不在 PATH**，只能用 `D:\Git\bin\sh.exe`（Git Bash）。

## 0. 结论（先看这五条）

1. **v3 有完整的「源码 → 可刷 ZIP」链，v4 没有**：v3 = `build-release.sh` → `md3e-build` → `build-zip.mjs`（手写 ZIP + 10 条结构判据）；v4 = 5 个「run inside WSL」的 NDK 脚本 + 手 pull 设备库 + `build-module.sh`（`zip -r`，零校验）。
2. **测试网规模 61 套 shell + 4 个 node 台架 + 13 项 static 闸**，但 10 套需真机（本地/CI 直接 skip）、仅 6 套指向 v4；static 闸 13 项里 11 项仍锚在 v3（`webui/src`、`module/webui.sh`）。
3. **CI 三条 workflow 全部只覆盖 v3**：v4 只跑 `sh -n native/**` 与 `node native/webui/build.mjs`（产物随后丢弃）；没有任何 job 跑 `native/automation/build-module.sh`。
4. **没有任何发布 workflow**：v3 ZIP 在 `rust-build.yml` 里生成后只 `--check` 就被丢弃，不上传、不发 Release、不改 `update.json`；根目录 6 个 `KeyLens-v3.0.x.zip` 是本地产物。
5. **版本一致性只由 `tools/doc-consistency.mjs` 保证，且它只认 v4 `module.prop`**：`update.json` 至今指 v3.0.7，闸依然全绿（判据只要求 `versionCode ≤ v4`）。

## 1. 构建链

### 1.1 v3（现网发版线，可复现）

| # | 步骤 | 命令 | 输入 | 输出 | 依赖 |
|---|---|---|---|---|---|
| 1 | Rust 核心 | `sh rust/build-release.sh` | `rust/src`, `rust/Cargo.toml` | `rust/target/{aarch64,x86_64}-unknown-linux-musl/release/keylens` | rustup **nightly** + `rust-src` + 两个 musl target；`rust-lld`；无 NDK |
| 2 | v3 WebUI | `node tools/md3e-build/build.mjs --ship` | `webui/src/*`（`build.mjs` 先 spawn `icon-gate.mjs`） | `webui/dist/index.html` **与** `module/webroot/index.html` | node 24 + `npm ci --prefix tools/md3e-build`（esbuild，target chrome111，字体 data:URL 内联） |
| 3 | 打包 | `node tools/build-zip.mjs` | `module/**` + `bin/keylens`（取自第 1 步 aarch64） | 仓库根 `KeyLens-<name>-<version>.zip` | 仅 node `zlib`（`deflateRawSync` + 自算 CRC32），**不需要 zip/jar/python** |
| 4 | 产物校验 | `node tools/build-zip.mjs --check [zip]` | 上一步 ZIP | 退出码 | node |
| 5 | 版本 | 手改 `module/module.prop`（version/versionCode）+ `update.json` + `CHANGELOG.md` | — | — | 人工；CI 另有 `-ci` 注入（见 §3） |

`build-zip.mjs` 的 `--check` 判据（v3 唯一的产物闸，位于 `tools/build-zip.mjs`）：条目 > 0、**无反斜杠名**（PowerShell `Compress-Archive` 曾把目录树摊平）、无重名、`REQUIRED_ALL`+`sourcedLibs()` 全齐且不多不少、可执行位（脚本/`.awk`/`update-binary`/`keylens` 0755）、made-by = UNIX(0x031E)、`webroot/index.html` > 400000 字节、**无 `webroot/icons/`**、`bin/keylens` 恰好 1 条。另：`SKIP_REL` 显式排除 `webroot/icons`（v3.0.2 曾误带 3 张 33KB 图标）与 `bin`。

实测 `KeyLens-v3.0.7.zip`：31 条目、解压 1.37MB、`bin/keylens` 单条、无 `webroot/icons/`、无反斜杠条目 —— 说明该闸确实生效。

### 1.2 v4（没有一键打包，跨 WSL + NDK）

| # | 步骤 | 命令（均在 WSL/Linux 侧） | 关键依赖 | 输出 |
|---|---|---|---|---|
| 1 | 软件 KeyMint 静态库 | `sh native/build-software-km.sh`（可选 `--bin keylens-km-selftest`） | `cargo ndk -t arm64-v8a --platform 29`、`BSSL_INCLUDE=native/third_party/boringssl/include`、`LIBCLANG_PATH=/usr/lib/llvm-19/lib`、`CARGO_TARGET_DIR` 默认 **`/home/Can/target/keylens-km-repo`** | `libkeylens_km.a`（+ 可选 `keylens-km-selftest`） |
| 2 | AIDL 生成物 | 由 `native/third_party/interfaces` 生成 | 需预置 `native/out/aidl-gen`（仓库里只有产物，无生成脚本） | `native/out/aidl-gen/{include,src}` |
| 3 | 注入 .so | `sh native/build-keymint-hook.sh` | `NDK_HOME=/opt/android-ndk/android-ndk-r27d`（linux-x86_64 clang++）、上一步 `libkeylens_km.a`、`stub/libcrypto.so`、`-lbinder_ndk -llog -lunwind` | `native/out/libkeylens.so`（2.39MB） |
| 4 | Zygisk 身份库 | `sh native/build-identity.sh` | 同 NDK，C++20 shared | `native/out/libkeylens_identity.so`（374KB） |
| 5 | 注入器 | `sh native/build-inject.sh` | `aarch64-linux-android31-clang++` | `native/out/keylens-inject` |
| 6 | 监听器 | `sh native/build-watch.sh` | 需 `out/device-libs/libbinder_ndk.so` —— **从真机 `adb pull /system/lib64/libbinder_ndk.so`** | `native/out/keylens-watch` |
| 7 | v4 WebUI | `node native/webui/build.mjs`（任意平台） | esbuild，字体 `native/webui/src/fonts/material-symbols-rounded.woff2`，**无 icon-gate** | `native/webui/dist/index.html` + `native/automation/webroot/index.html` |
| 8 | Rust 核心 | `sh rust/build-release.sh`（同 v3） | nightly + musl | `rust/target/aarch64-unknown-linux-musl/release/keylens` |
| 9 | 组装 + 打包 | `sh native/automation/build-module.sh` | 上列 1–8 全部就位；`cp -R module/META-INF`（**复用 v3 的 `update-binary`**） | `native/out/module/keylens/` 与 `native/out/KeyLens-v4.0.0.zip` |

`build-module.sh` 只做「断言存在 → `cp` → `chmod` → `zip -r -q`（退化 `jar -cMf` / `python3 -m zipfile -c`）→ `mv`」，**没有 `--check`、不校验权限位/反斜杠/重名/CRC、不生成 sha256、不复用 `build-zip.mjs` 的任何判据**。实测 `native/out/KeyLens-v4.0.0.zip`：27 条目、解压 7.51MB、`bin/` 下 4 个文件（`keylens-core`、`-inject`、`-km-selftest`、`-watch`）、无 `webroot/icons/`。

结论：**v4 没有可复现的一键打包**。原因四处：① 5 个脚本写死「run inside WSL」；② `CARGO_TARGET_DIR` 默认值带作者用户名 `/home/Can/...`；③ `device-libs` 与 `aidl-gen` 是设备/工具链产物，仓库内无生成步骤；④ `docs/HANDOFF.md` 全文 0 次提到 `build-module.sh`（只提 `build-release.sh` 4 次），`README.md` 无构建章节 —— v4 打包知识只存在于脚本注释里。

## 2. 测试网

- 规模：`tests/*.sh` **61 套**（全部由 `run-checks.sh shell` 调度）；`tests/` 下另有 4 个 node 台架 `ui-shape.js`(63KB)、`accent-theme.mjs`、`keylens-webui-runtime.mjs`、`keylens-diag.mjs`；`run-checks.sh static` 另有 13 项闸。主机侧断言按 helper 出现次数粗计 ≈ 670 条，另 `rust/parity.sh` 硬下限 276 项 `chk`。
- 归属：**设备 10 套**（注释明写「本地/CI 直接 skip，不制造假绿灯」）、**v4 6 套**、**v3 命令层 45 套**（+ 跨 v3/v4 的通用闸）。
- `tests/lib/kl-src.sh`：把 `module/webui.sh` + `module/lib/write.sh` 拼成 `$KL_SRC`，让套件按 `^cmd_x() {` 抽函数时不受「实现搬家」影响（`KL_PARTS` 同步维护）。

### 2.1 全部套件

| 套件 | 覆盖点（一句话） | 岸 |
|---|---|---|
| attest-fidelity | KeyMint 版本探测与 attestation ID（`.kl-hal-info`/`.kl-attest-ids`，27 条） | v4 |
| backend-edit-scope | 定点写回只许动目标 profile/包 | v3 |
| backup-restore | 备份回滚只认映射表、拒越界/空备份、往返一致 | v3 |
| config-write | 三家后端配置定点替换（`teesim_set`/`omk_set`/`tricky_patch_set`） | v3 |
| contract-pair | `KL_API` 对号 + 界面调的命令必须 ⊂ `KL_COMMANDS`（源码/产物双写法） | v3 |
| device-ab | 41 条命令 shell↔Rust A/B | 设备 |
| device-boot-hash | 开机 VB 哈希链真机 | 设备 |
| device-env-cache | 设备侧 env 探针缓存 | 设备 |
| device-fallback | 无 awk 时设备回退 | 设备 |
| device-install-check | 装后文件/权限核对 | 设备 |
| device-omk-write | OMK 真机写入 | 设备 |
| device-preview | 9 条 preview 真机结果 | 设备 |
| device-props-mask | 属性伪装真机生效 | 设备 |
| device-run-sync | 真机 `run_sync` | 设备 |
| device-six | 六项真机巡检 | 设备 |
| env-cache | env 缓存键只在真会变的字段上失效 | v3 |
| fallback-shape | 无 awk 生产形状下的回退层（44 条断言） | v3 |
| keybox-shape | keybox 结构校验按后端分叉（Tricky/TEESim/OMK 判据不同） | v3 |
| keylens-autosync | 自动纳入新装应用（首次全量/装新/卸载移出/开关） | v4 |
| keylens-backup | WebUI 命令分派的备份路径 | v4 |
| keylens-keybox-select | 原生 keybox 池选择（64 位 notAfter 取最晚、池权威不覆盖） | v4 |
| keylens-native-identity | 模块 id/name/版本/产物名/运行时路径仍叫 KeyLens | v4 |
| keylens-webui | v4 WebUI 契约闸：UI 调的每条命令必须由 `webui.sh` 声明、包内必须带 UI | v4 |
| kill-scope | 杀进程前用 `/proc/<pid>/cmdline` 证明归属 | v3 |
| kv-writer | 每行输出不许 fork（`print -r --` 替代 `printf`） | v3 |
| legacy-migrate | 改名迁移（`ts_auto.*`→`keylens.*`、`.ts_*`→`.kl_*`）不覆盖不丢 | v3 |
| lock-steal | 锁等不到就拒，不许抢（要持有者证据） | v3 |
| module-bin | 包内二进制 `contract` 与模块分发表一致（非 Linux 或无 `module/bin/keylens` 则 skip） | 跨 |
| module-desc | `module.prop` description 只许改名式原子落盘 | v3 |
| omk | OMK scoop 读写/备份/恢复/冲突矩阵 | v3 |
| omk-apply-scope | OMK 生效代价按本单字段算（热生效 vs 重启 keymint） | v3 |
| omk-validation | OMK 字段校验必须拒坏值 | v3 |
| patch-keywords | 补丁值大小写按后端分叉（TEESim 只认大写 YYYY） | v3 |
| payload-last-field | payload 最后一个字段不许被 `read` 丢掉 | v3 |
| props-boot-hash | VB 哈希校验/保存/应用（只收 64/128 hex、600 原子写） | v3 |
| props-plan | 两张判定表→一份计划，awk 路与逐键回落同值 | v3 |
| props-verify | 写入复核必须真跑（空读数不许当 0 项不符） | v3 |
| remove-app | 名单移出（只删匹配行/数组、空名单退 3、损坏退 2） | v3 |
| restore-app | 已排除应用加回、不落盘重复、无尾换行不粘连 | v3 |
| root-check | `kl_is_root` 正反判据（Uid=0 放行、1000 拒、多 id 取首个） | v3 |
| run-sync-bin | `run_sync` 优先走二进制分支与 `KL_LOCK_HELD` 接力 | v3 |
| rust-dispatch | 命令层 Rust 化开关行为（按标记抽取，不需 root） | v3 |
| rust-golden | 命令层输出黄金快照回归（`--record`/校验） | 跨 |
| rust-parity-coverage | 已迁移命令必须在 `rust/parity.sh` 里真被调用 | 跨 |
| shell-style | shell 文件不许有 C 风格注释 | 跨 |
| sh-syntax | 上机 shell 全过 `sh -n`（glob 推清单 ≥12 文件 + 变异自证）——**范围不含 `native/automation/*.sh`** | 跨 |
| static-check | 静态链接判据自检（`NEEDED=0`/无 `INTERP`，非 Linux skip） | 跨 |
| sync-guard | 已装读空但基线非空时放弃写入退 2 | v3 |
| sync-incremental | 名单同步快照差分语义 | v3 |
| sync-retry | 守护进程拿不到锁时有界重试不丢这趟同步 | v3 |
| target-tokens | 三家目标条目语法（`?`/`!` 后缀、`pkg@user`、`uid:`） | v3 |
| teesim-overrides-write | `overrides.json` 六字段白名单与 0..2 等级 | v3 |
| teesim-profile-manage | 新建（从 default 整份复制）/删除 profile | v3 |
| teesim-profiles | 多 profile 只读枚举（apps 计数、不串层、default 第一） | v3 |
| tee-status-read | `tee_status` 第四行 `teeBroken` 必须读到（无尾换行陷阱） | v3 |
| tricky-patch-drop | 删 `security_patch.txt` 的 `[包名]` 段只动目标段 | v3 |
| uninstall-scope | 卸载按前缀 glob 清运行文件但不动 `*.bak`/`rules.txt` | v3 |
| watch-backoff | 监听退避公式（source 真 `lib/watch.sh` + grep 防内联） | v3 |
| write-hygiene | `umask 077`、`find_awk`、备份名三件卫生 | v3 |
| write-lazy | `KL_WRITE_CMDS` 懒加载边界一一对应 | v3 |
| write-preview | `KL_PREVIEW` 写前 diff 不落盘、`preview-*` 不进 `KL_COMMANDS` | v3 |

### 2.2 调度器

`tools/run-checks.sh`（40 行）：

| 参数 | 行为 | 输出 |
|---|---|---|
| `shell` | `set -- tests/*.sh`（**61 个**，无过滤/无并行/不分层），runner=`sh`，label=`suites` | 末行 `suites=N failures=M` |
| `static` | 13 项 node 闸（见 2.3），label=`gates` | 末行 `gates=N failures=M` |

无 device / rust / 打包 / 产物校验阶段，也没有「只跑一个套件」的入口（靠手动 `sh tests/x.sh`）。`tests-wsl.log` 记的是 WSL 侧最近一次：`suites=60 failures=0`（比现在少 1 个套件，说明该日志已过期）。`tools/wsl-suites.sh` / `wsl-parity.sh` 是 WSL 包装器，存在的理由是「Windows Git Bash 里内联问 `$?` 会被本地展开，量到的永远是 0」。

### 2.3 闸（gate）一览

| 闸 | 实现位置 | 判定标准 | 在 CI |
|---|---|---|---|
| 契约闸 v3 | `tests/contract-pair.sh` | `KL_API`(webui.sh) == `EXPECT_API`(产物 `var` 或源码 `export const`)；UI 会调的命令 ⊆ `KL_COMMANDS` | ✅ shell |
| 跨语言对拍 | `rust/parity.sh` + `rust-build.yml` | `KL_COMMANDS` 逐字、`contract` 首行 `api=4`、`help` 逐字节、逐命令 `chk`，且 `oks ≥ 276`（低于下限判「用例被删」）；**拒绝比源码旧的二进制** | ✅ 专属 job |
| 黄金快照 | `tests/rust-golden.sh` + `rust/golden/*.txt`（10 份） | `--record` 录、默认校验，删 awk 后仍能发现输出漂移 | ✅ 专属 job |
| v4 WebUI 契约 | `tests/keylens-webui.sh` | UI 命令必须由 `native/automation/webui.sh` 声明；`build-module.sh` 必须带 UI 与 `identities.json`；禁 MD3E/Lit 回归（带变异自证） | ✅ shell |
| 文档 / 版本 | `tools/doc-consistency.mjs`（13 条 `chk`） | 许可一致；v4 `module.prop` 有 id/version/versionCode；`update.json.versionCode ≤ v4`；`zipUrl` 自洽且指本仓库；CHANGELOG 顶层版本 == `module.prop`；README 声明 vs 实现；HANDOFF 里「N 项 chk」== parity 下限 | ✅ static |
| 包内二进制握手 | `tests/module-bin.sh` | Linux 且 `module/bin/keylens` 存在时：二进制 `contract` == 模块 `KL_COMMANDS`；否则 **skip（非失败）** | ✅（rust-build 里临时造出二进制） |
| 静态链接 | `tests/static-check.sh` + `readelf -d/-l` | `NEEDED` 为空、无 `INTERP`（选 musl 而非 `*-android` 的理由写在注释里）；非 Linux skip | ✅ |
| 语法 | `tests/sh-syntax.sh` | `module/*.sh`、`module/lib/*.sh`、`module/backends/*.sh`、`rust/*.sh`、`update-binary` 全 `sh -n`，加变异自证「闸有牙」 | ✅ |
| 界面结构 v3 | `tests/ui-shape.js`、`tools/kv-shape-check.mjs`、`tools/module-scope-check.mjs`、`tools/md3e-build/{icon-gate,check-artifact}.mjs`、`tools/replay-check.mjs`、`md3e-build/verify.mjs` | 层级/键名三方交叉（UI 读的键 / 命令层输出 / 真源）、esbuild 摊平作用域下未 import 的跨模块引用、图标连字必须在子集内、产物占位符与体积、真机回放（覆盖 `?demo=1` 看不见的 `ksu.exec` 桥接形状） | ✅ 部分（`verify.mjs`/`replay-check` 不在 run-checks） |
| 变异台（自证闸有牙） | `tools/mutate-{scope,kv-shape,ui-shape,replay}.cjs`、`md3e-build/mutate-{verify,fontface-gate}`、`tools/mutate-fallback-shape.sh` | 每颗变异自证命中数恰为 1、且输出里必须出现**那一条**断言名 | 仅 `mutate-scope` 在 static；其余本地按需 |
| attest-fidelity | `tests/attest-fidelity.sh` | 从 `/vendor/etc/vintf/manifest/*keymint*.xml` 推 KeyMint 版本、生成 attestation ID；含正/负例与 XML 版本分叉 | ✅ shell |

## 3. CI（3 条 workflow，全部 v3-only）

| workflow | 触发 | job | 关键步骤 | 产物 |
|---|---|---|---|---|
| `build_ci.yml`（5296B） | push/PR → `main`，paths 白名单（`native/**` `rust/**` `module/**` `webui/**` `tools/**` `tests/**` `update.json` `docs/HANDOFF.md` …）+ `workflow_dispatch`；`concurrency` cancel-in-progress | `self-tests`（ubuntu-latest） | `run-checks.sh shell` → `run-checks.sh static` → `npm ci --prefix tools/md3e-build` → `build.mjs --check-shipped` → `for native/*.sh native/automation/*.sh: sh -n` + `node native/webui/build.mjs` | 无（v4 WebUI 构建完即丢弃） |
| 同上 | 同上 | `build`（needs self-tests，名「Package legacy v3 module」） | 逐个 `sh -n`（module 全套）→ 版本注入：`versionCode=$(date +%Y%m%d%H%M%S)`、`version=${ORIGINAL}-${TIME_SUFFIX}-ci`，`sed` 改 `module/module.prop` | `upload-artifact`：**原始 `module/` 目录**，名 `legacy-v3-<id>-<ver>`，保留 30 天 |
| `rust-build.yml`（6375B） | push/PR → `main`，paths `rust/**` `module/**` `tools/build-zip.mjs` `docs/RUST-REWRITE.md` + dispatch | `build` | nightly+`rust-src`+两 musl target → `cargo test` → `build-release.sh` → contract parity → `parity.sh`(x86_64) → `rust-golden.sh` → `readelf` 静态检查 → 把 x86_64 产物临时拷进 `module/bin/keylens` 跑 `module-bin.sh` 后删除 → `build-zip.mjs` + `--check` → stage（`module/` + aarch64 `bin/keylens` + `sha256`） | `keylens-module-aarch64`（stage/module 目录）、`keylens-aarch64`（二进制）。**ZIP 本身不上传** |
| `identity.yml`（818B，未提交） | `cron 0 3 * * 1` + dispatch | — | `node tools/fetch-identity.cjs --catalog` → 提交 `identities.json` 与 `native/automation/identity.prop` | 由 bot 提交 |

缺口清单（对照 §1/§2）：

1. **无原生交叉编译 job**：NDK/BoringSSL/`cargo ndk`/`aidl` 全不在 CI，v4 的 4 个 `.so`/二进制无法在 CI 产出。
2. **无 v4 打包 job**：没有任何 workflow 调用 `native/automation/build-module.sh`，v4 ZIP 从未在 CI 生成过。
3. **无 ZIP 发布**：v3 ZIP 只在 `rust-build.yml` 工作区生成、`--check` 通过后销毁；无 `upload-artifact`、无 GitHub Release、无 `update.json` 改写。
4. **versionCode 注入只做了 v3 一次（且只在 artifact 里，不回写仓库）**；v4 无注入，靠手改 `native/automation/module.prop`。
5. **artifact 无 ZIP 级 hash/签名**：`rust-build.yml` 只对 `bin/keylens` 算 `sha256`。
6. **`shell` 阶段在 CI 里有静默 skip**：`module-bin.sh`（无 `module/bin/keylens`）与 `rust-golden.sh`（无 Linux 二进制）在 `build_ci` 的 self-tests 里直接打印「skip / 全部通过」——绿灯里含 2 个空跑。

## 4. 版本与发布

| 真源 | 现状值 | 谁在用 |
|---|---|---|
| `module/module.prop` | `version=v3.0.7` / `versionCode=2026110502` | v3 打包器（ZIP 文件名）、v3 装机 |
| `native/automation/module.prop` | `version=v4.0.0` / `versionCode=2026111100` | v4 打包器、`doc-consistency` 的**唯一**权威 |
| `update.json` | `v3.0.7` / `2026110502` / `zipUrl=…/v3.0.7/KeyLens-v3.0.7.zip` | 设备 OTA 更新通道 |
| `CHANGELOG.md` | 顶部 `### 4.0.0 - 未发布`（365KB） | 人读；`doc-consistency` 只校验标题版本 |

- 唯一自动保证者：`tools/doc-consistency.mjs`（`static` 闸，CI 跑）。它**只读 v4 `module.prop`**，判据是 `update.json.versionCode ≤ v4.versionCode`，因此「`update.json` 仍指 v3.0.7、v4 已 4.0.0」这种真实不一致它**不报**；`zipUrl` 的自洽也只对 `update.json` 自己的 `version`。
- 不校验：v3 `module/module.prop`（与 `update.json` 双写、靠人同步）、ZIP 文件名与版本、CI 注入后的 `-ci` 版本号、`git tag` 与 `CHANGELOG` 的对应、任何 hash/签名。
- 发版实际流程（从仓库证据反推）：手改 3 处版本 → `build-release.sh` → `md3e-build --ship` → `build-zip.mjs` → 手传 GitHub Release，ZIP 同时留在仓库根（`KeyLens-v3.0.1/3.0.3/3.0.4/3.0.5/3.0.6/3.0.7.zip` 六个共约 3.4MB 在版本库里）。

## 5. 最痛的 5 个问题

| # | 问题 | 证据 |
|---|---|---|
| 1 | **v4 不可复现**：构建要 WSL + 固定版本 NDK + 设备拉库 + `/home/Can` 路径 + 预置 `aidl-gen`；`HANDOFF` 完全不提 `build-module.sh` | §1.2；`HANDOFF` 中 `build-module.sh` 出现 0 次 |
| 2 | **v4 打包器没有产物闸**：`zip -r` 直出，无权限/反斜杠/重名/CRC/体积校验，也不复用 v3 已验证的 10 条判据 | `native/automation/build-module.sh` 尾部只有 `mv` + `echo built` |
| 3 | **CI 与本地不一致**：CI 只覆盖 v3；本地跑 `run-checks.sh` 还需 Git Bash（PATH 里无 `sh`），且 `verify.mjs`/`replay-check`/多数变异台不在调度器里；真机 10 套永远 skip | §2.2、§3；本机 `Get-Command sh` 为空 |
| 4 | **版本三源 + 单向闸**：v3/v4/`update.json` 三个版本号，闸只认 v4 且只做「不超过」；发 v4 时 `update.json` 不改也绿 | `tools/doc-consistency.mjs:30-41` |
| 5 | **缺产物校验与发布自动化**：无 ZIP hash/签名、无 attestation（SLSA）、无 Release workflow；CI 生成的 ZIP 直接丢弃；`RELEASE_NOTES.md` 仅 720B 手工维护 | §3 缺口 3、5 |

## 6. 给 v5 的建议

- **一条命令出包**：`node tools/build-all.mjs`（或 `sh tools/release.sh`）单入口：容器化 NDK 交叉编译 → v5 WebUI → Rust 核心 → 组装 → ZIP → **结构校验（复用 `build-zip.mjs` 的 10 条）** → `sha256` → 写 `dist/` + 生成 `update.json` 片段。把「WSL 手工步骤」压成 Dockerfile/Makefile 目标，产物路径与工具链版本写进 `--print-env`。
- **必须保留的闸**：`contract-pair`（UI 命令 ⊆ 命令层）、`parity.sh` 的 276 项下限 + 拒旧二进制、`rust-golden`、`doc-consistency`、`build-zip` 的结构校验（反斜杠/权限/重名/icons/`bin` 唯一/CRC）、`icon-gate` + `kv-shape-check` + `module-scope-check` + `keylens-webui`、`attest-fidelity`、`module-bin` 握手、`readelf` 静态链接。
- **v5 应补**：ZIP 级 `sha256` + 可选签名并进 `update.json`；版本单一真源（v5 `module.prop`）+ CI 注入 `versionCode` 并回写；`release.yml`（tag → 交叉编译 → ZIP → artifact → Release → `update.json` 提交）；把 11 项锚在 v3 的 static 闸迁到 v5 源码；把 `module-bin`/`rust-golden` 的 skip 改成「CI 里必须真跑」。
- **冻结策略**：v3 转 maintenance（只留 `build-zip --check` 与契约闸），测试资源按「v5 命令层」重组，避免 61 套里 45 套继续锁在 `module/webui.sh`。
