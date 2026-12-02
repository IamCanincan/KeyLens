# 更新日志 (CHANGELOG)

---

#### 2026-12-03 v5.0.0 存档

- 主模块到此冻结，不再继续开发；tag `archive-v5.0.0` 对应这一版（命令面 32 条、
  `cargo test` 96 项、真机 `verify-device` 28 项 fail=0、`pi` 3/3）。
- 后续方向：给密钥模块做插件，不在本仓库继续迭代主模块。

#### 2026-12-03 去掉 keybox 自动拉取与链接导入

- 导入只剩「贴 XML」与「从文件选择」；「或输入链接 / 设备路径」一栏删除（命令行仍保留
  `keybox-save path=` / `url=` 供一次性导入）。
- 删除 `keybox-fetch`、`keybox-sources` 两条命令与 `keybox.sources` 文件，命令面 34 → 32；
  管家不再每 6 小时联网找 keybox，只保留清理过期、吊销检查、重新选箱与重签旧链。
- 界面「自动拉取来源…」「拉取候选」两个入口一并删除。

#### 2026-12-03 身份补丁只读，补丁级别一律重推

- 实测：把 `SECURITY_PATCH` 改成 2026-12-05（未来）或 2026-10-05（更旧），Play 都从 3/3 掉到 BASIC；
  回滚 2026-11-05 立刻恢复。补丁与 fingerprint 的构建强绑定，不能单独改。
- `identity-save` 只改补丁时，`OS_PATCH/VENDOR_PATCH/BOOT_PATCH` 以前仍沿用目录旧值，
  导致 `identity.prop` 与 `.kl-hal-info` 不一致；现在除非调用方显式给出，一律按新补丁重推。
- 身份页「安全补丁」改为只读（跟着指纹走），要换补丁只能「从目录选择」整条换。
- `identity-refresh` 支持 `file=路径` 与 `data=<b64>`：不联网、不读缓存，直接导入一份指纹清单
  （自足用法：把 OTA 包里 `META-INF/com/android/metadata` 的 `post-build=` 那行贴进来）。

#### 2026-12-03 指纹来源不再只认远程 URL

- `identity-refresh` 在没配 `IDENTITY_REFRESH_URL` 时，会去读设备上已有的 PIF / PIFork 清单：
  `/data/adb/modules/playintegrityfix/pif.json`、`/data/adb/pif.json`，以及
  `/data/adb/modules/*/pif.json`（只读、不软链、不共用路径）。
- 返回里多了 `source:"local"` 与 `path`，方便界面显示「这次用的是哪份清单」。
- 都没有时才报错，错误信息同时给出「配 URL」和「装 PIF」两条路。

#### 2026-12-03 功能自检：补参数校验、修「取消排除不回名单」，新增功能契约文档

- `apps` 的 `mode` 只认 user / system / all，别的值以前会静默当成「全部」。
- `keybox-bind` 的 `uid` 改为必填且必须大于 0；以前缺省会退化成 0，绑定/解绑都作用在 root 上还回 `saved:true`。
- `deny-apps add/del` 没给包名时报 `E_USAGE`；`deny-apps del` 会把包名放回名单（以前取消排除后它不会回来）。
- `profile pkg=…` 单查会校验包名，没覆盖时回 `profiles:[]` 而不是一条空记录。
- `import-ts` 遇到池里已有同内容的 keybox 时沿用现有文件名，不再把正在生效的那份改名成 `tricky-store.xml`。
- `identity` 报的是文件里真正写进证词的 MANUFACTURER/MODEL（以前按 product 重新推导，会和证书对不上）。
- `contract` 补上了 `apps mode`、`restore-apps`/`remove-apps`/`deny-apps` 的包名参数，界面自描述不再缺项。
- 新增 `docs/v5/FUNCTIONS.md`：34 条命令的参数、返回、写入与页面映射，给界面重做当契约。

#### 2026-12-03 按应用覆盖：只给一个应用换机型、指纹或补丁级别

- 恢复 `profile` 命令（第三十四条）：写 `/data/adb/keylens/profiles/<包名>.prop`，
  native 侧一直支持（`profile.<包名>.<KEY>` 叠到全局身份上），core 补回读写入口。
- 设备身份页多一行「按应用覆盖」→ `#/identity/profiles`：列表复用名单板块行，
  搜索选应用后填指纹 / 安全补丁 / 厂商 / 机型，留空沿用全局；编辑器里可直接删除。
- 补丁键同时摊进 `.kl-uid-patch` 的 uid 行，该应用出证时带自己的系统/厂商/启动补丁级别。
- 顺手修掉 `sheet()` 只认 `opts.content`、而「从目录选择」传 `opts.body` 导致弹层空白的问题。

#### 2026-12-03 换 keybox 不再卡半分钟，导入不再偷偷抢走生效箱

- `keybox-use` 不再同步重签目标应用的旧链：135 个 uid、几千把密钥在真机上要 32 秒，界面就是
  「卡死」，再点一次还会叠出并发重签。现在只切箱 + 重启 GMS/Vending（真机 0.5 秒返回），
  旧链交给 6 小时管家里的 `keys all=1` 增量补；要当场重签用 `resign=1`。
- `keybox-save` 不再无条件启用：池里已有一份生效箱时只入池（`activated:false` 并给出
  「点『启用』才会换过去」的警告），只有池空（首次安装）才自动启用；要导完即切用 `activate=1`。
  顺带解决了「导入同内容、不同名字的文件会顶掉正在生效的那份」。
- 返回体也小了：不再把每个 uid 的重签明细塞进 `keybox-use` 的 JSON（原来 40 KB 级）。

#### 2026-12-03 命令参数按需加引号，带空格/括号的文件名不再导入失败

- `webui/src/api.js` 新增 `shellValue()`：参数值里出现空格、括号、引号、`$` 等 shell 特殊字符时
  整段加单引号（`'` 用 `'\''` 转义），纯 ASCII/中文的安全值保持原样，base64 也不会被多套一层引号。
- 起因：下载重名得到的 `key (8).xml` 会让命令行变成 `name=key (8)`，`sh` 直接报语法错误，
  表现就是「有的 keybox 导入失败」。
- `tools/ui-render.mjs` 加一条断言：导入弹层里把文件名填成 `key (8)`，写出的命令行必须是
  `name='key (8)'`（89 项）。

#### 2026-12-03 按应用绑定 keybox 改成三级页

- 新增 `#/evidence/bind`（`webui/src/pages/bind.js`）：列表复用目标名单的板块行（图标、显示名、
  包名、第三方/系统两档、搜索），顶部竖排选池里的 keybox，行内直接「绑定/解除」；已绑定的行有
  主色底并排在最前。
- `core/src/cmd/targets.rs` 的 `apps` 返回新增 `rows: [{pkg,uid}]`（`packages` 保留），
  绑定页不用再为 uid 查一遍 `targets`。
- 路由：`depthOf()` 支持「二级页 + sub」的三级页，`seedHistory()` 补中间格，
  `SUB_TITLES` 加 `evidence/bind → 绑定应用`；顶栏返回从绑定页落回「keybox 与出证」。
- 原来「绑定应用…」弹层里的两个 `<select>` 删除（只能从名单里挑应用、没有搜索与图标）。

#### 2026-12-03 密钥池列表统一成分离式板块

- 「keybox 池」和「按应用绑定」原来是「一张大卡 + 1px 分隔线」，和名单页的
  「独立板块 + 2px 窄缝 + 外角 28」不是一套。删掉 `.kl-kb-list:has(…)` 那组拍平规则，
  让 `.kl-kb` / `.kl-kb-row` 走和 `.kl-pkg` 相同的板块规则；行内边距改成和其它板块一致的 14px。
- 「高级维护」折叠头改成和其它卡片同一读法：标题 + 说明竖排靠左，箭头在右、展开时朝下，
  展开后与内容之间有一条 hairline；原来箭头在最左、说明右对齐，像两段不相干的文字。

#### 2026-12-03 导入 keybox 支持从文件选择，输入框焦点不再被裁

- 重复导入同一份 keybox 时，如果这次写了不同的文件名，按新名字给池里的条目改名
  （`core/src/keybox.rs` 的 `store()`）；目标名字已被别的箱子占用时保持原名，不覆盖。
  在此之前名字被静默忽略，看起来就像「改了名没用」「中文名不生效」。
- 文件名输入框不再用等宽字体（等宽字体常常没有中文字形，中文会显示成方块）。
- 文件选择器拿到的显示名如果是百分号编码（`%E6%B5%8B…`）会先 `decodeURIComponent`。
- 导入弹层加「从文件选择」：`<input type="file">` 拉起系统文件选择器，读成文本后
  填进 XML 输入框（UTF-8 / UTF-16 按 BOM 或首字节判断），文件名自动填进「文件名」；
  确认后仍走 `keybox-save data=<b64>`，设备路径与链接两种入口保留。
  **不设 `accept`**：Android 的选择器按 MIME 过滤，`.xml` 常被标成
  `application/octet-stream` 而被置灰；改成列全部文件，选完再按内容判断是不是 keybox。
- 修输入框焦点光圈左右被裁：弹层内容贴着 `.kl-sheet-body` 的横向裁剪边，
  `:focus-visible` 的 2px outline 与 `box-shadow` 外发光在左右各被切掉；改成
  `outline: none` + 内描边（`inset 0 0 0 1px primary`），任何容器里都不会被裁。
- 导入 / 来源两个弹层的表单改用 `.kl-form`（列间距 16px），字段与按钮不再挤在一起、
  按钮铺满宽度。

#### 2026-12-03 界面图标换成 Material Symbols Rounded

- 图标从手写的 30 个填充路径换成 Material Symbols Rounded 的 24px 字形
  （`webui/src/icons.js`，轮廓 + 实心两套，Apache-2.0），统一成同一套比例与留白。
- 底栏选中项用实心字形、其余用轮廓；状态类字形（警告、错误）固定实心，避免在
  浅色底上发虚。`webui/src/ui.js` 的 `icon(name, { filled })` 负责选套。
- `webui/src/icons.js` 由一次性脚本 `tools/fetch-icons.mjs` 从 fonts.gstatic.com 取回
  后写死；运行时没有外部字体或网络请求，打包体积 +24 KB。
- 顺手修掉 keybox 行里「体积 · 天数」和短 sha 挤成一句的问题：两行各自用 flex
  排布，短 sha 靠右；「看完整链」的徽章图标换成语义更准的链字形。

#### 2026-12-03 名单页显示应用名与图标

- 新增 `app-meta` 命令（`core/src/cmd/appmeta.rs`）：用 `bin/klapps.dex` 走 `app_process`，
  反射 `ActivityThread.systemMain()` 取 `PackageManager`，一次问最多 400 个包的
  `getApplicationLabel` 与 64px WebP 图标；挑 `labelRes` 是拿不到文本的，自己解析
  `resources.arsc` 不值当。
- `native/klapps/src/com/keylens/KlApps.java` + `tools/build-klapps.ps1`（JDK 21 + d8，
  `--min-api 30`），产物 `native/klapps/klapps.dex`（约 4.7 KB）随仓库提交，构建与 CI 不需要 JDK。
- 名单页行首加 38px 图标（没有图标时用显示名首字），主标题显示名、副标题包名，搜索同时匹配
  两者；`app-meta` 回来只原地换掉这一行的图标与文字，不整页刷新。命令面 32 → 33。
- 取图标改成**按视口懒加载**：一次 `app_process` 约 1 秒、全量 361 个包要回 860 KB，
  现在只对快进视口的行排队、每批 40 个，一批回来再预取下一批，滚动到哪补到哪；
  结果缓存在页面内存里，切页签不重复问。做法参照 Tricky-Addon-Update-Target-List
  的 `IntersectionObserver` 懒加载图标。
- 行内不再挂 `已选 / 排除 / 系统` 药丸：选中用行底色、排除用虚线边，图标因此落在行的
  垂直中轴上，行高也从「图标 + 药丸」两行压回一行。

#### 2026-12-03 名单页三档页签：第三方 / 系统 / 排除

- 页签固定为「第三方 / 系统 / 排除」。「已选」不单独占档，靠行底色与行尾
  加入 / 移出按钮表达；「排除」保留独立档，只列被排除的应用，方便集中取消。
- 前两档的排序固定为 **已选 → 未选 → 已排除**（同组按包名），搜索词照常生效，
  点开就能看出「谁已经走软件 TA」。
- 批量操作条跟着页签走：前两档是 `全选 N` / `全不选 N`，排除档是 `全部取消排除 N`，
  只作用于当前页签与当前搜索词；一次写一条逗号分隔的位置参数，系统档 231 个包也不逐包往返。
- 按钮外观统一：文字按钮与图标按钮默认带 40px 药丸/圆形底色，别再裸放；
  图标本身就是实心圆盘的（如「排除」的 ✕）不再叠第二层圆底。

#### 2026-12-03 修名单页「第三方显示成系统」

- `apps mode=system` 以前会落到 `pm list packages`（全量）：「系统」页签其实列出全部 361 个包，
  第三方应用行也因此挂上「系统」标签。现在按模式分开问 `pm`：`user` → `-3`、`system` → `-s`，
  真机实测 130 / 231，两档互不重叠。
- `tools/verify-device.ps1` 新增 `apps.split` 检查：两档出现交集就 FAIL，防止再退回「拿全量当系统」。

#### 2026-12-03 再瘦身：watch / inject / keys 合成一个多入口二进制

- 三个小工具（`keylens-watch` 801,808、`keylens-inject` 787,776、`keylens-keys` 579,600）
  各自只有几千行代码，体积几乎全是同一份静态 libc++/binder。合成 `keylens-toolbox`
  （新增 `native/keylens-toolbox.cpp` + `native/build-toolbox.sh`）后只留一份运行时。
- 发布包里 `bin/keylens-inject|watch|keys` 变成三行 `exec` 包装脚本，调用路径、`paths.json`、
  `boot.rs`/`keys.rs`/`service.sh` 全不用改；watch 的进程名变成 `keylens-toolbox`，
  `service.sh`/`uninstall.sh` 的 `pidof` 已两个名字都杀。
- 结果：模块树 6.23 MB → **5.28 MB**，`dist/KeyLens-v5.0.0.zip` 2,561,705 → **2,210,838** 字节。
  真机重启验证：`status` 为 `injected:true`、`pidof keylens-toolbox` 有值（watch 在跑）、
  `keylens-keys list 10099` 正常。

#### 2026-12-03 瘦身：模块包减 30%，注入库减 26%

- `native/keylens-km` 加了 release 体积配置（`opt-level="z"`、`codegen-units=1`、
  `panic="abort"`、`strip=true`）：注入进 keystore2 的 `libkeylens.so` 2,444,240 →
  1,819,688 字节（−26%），`keylens-km-selftest` 2,621,488 → 1,199,936（−54%）。
  panic 本来就不能跨 FFI 展开，abort 只是去掉展开表，行为不变。
- `lib/libkeylens_identity.so` 是 `zygisk/arm64-v8a.so` 的逐字节副本，运行期没人读它，
  从包和 `schema/paths.json` 里删掉（−401 KB）；C++ 侧编译从 `-O2` 降到 `-Os`
  （身份库 401,528 → 394,248）。
- 结果：模块树 8.89 MB → 6.2 MB，`dist/KeyLens-v5.0.0.zip` 3,219,412 → 2,561,705 字节。
  真机复测 `verify-device` 26 项 fail=0、`pi-play` 3/3。

#### 2026-12-02 身份精简：界面只填指纹与安全补丁

- 身份页从「九个输入框 + 六个伪装开关 + 按应用覆盖」缩成两项：`FINGERPRINT` 与
  `SECURITY_PATCH`。保存时 core 按指纹去随包目录（`webroot/identities.json`）找同一条目，
  把厂商、机型、各级补丁级别与 `DEVICE_INITIAL_SDK_INT` 一起补进 `identity.prop`；
  目录里没有的指纹按字符串推导厂商/机型，首次 API 留空。
- 真机验证发现 **`DEVICE_INITIAL_SDK_INT` 必需且要精确**：缺这一项（或改成真机的 37）时
  Play 完整性从 3/3 掉到只剩 BASIC；写成「从指纹目录带出的 36」即恢复三绿。这是本次精简
  最重要的一条约束，`identity.prop` 里现在由 core 自动补。
- 命令面 35 → 32：删除 `profile`（按应用身份覆盖）、`identity-scope`（身份作用域）、
  `props`（属性伪装开关）。`identity-refresh` 保留，只写两项。
- native 身份层**保持原样**：曾试过把 `identity.cpp` 从 1064 行精简到 712 行并删掉
  `spoofSignature`，但精简后的 `.so` 在真机上没有被 Zygisk 注入（Play 完整性掉到 1/3），
  已整体回滚。界面与命令面不再暴露 `spoofSignature`、商店 SDK/指纹等开关，代码仍保留，
  需要时可直接写 `identity.prop`。
- 按应用补丁级别入口随 `profile` 删除，`native` 里按 uid 查 `.kl-uid-patch` 的机制保留，
  文件只剩全局 `default` 行；将来要恢复只需 core 再写 uid 行。
- 设置页去掉「全局启动属性覆盖」开关；功能页入口改名「设备身份」。自检：`cargo test` 93、
  `ui-render` 73、`ui-layout-check` 21，构建出包，真机 `pi-play` 3/3。

#### 2026-12-02 按主流方案补齐能力面：排除名单、按应用覆盖、迁移入口

- 目标名单多了「排除」：`deny-apps` 与名单页的「排除」页签能把指定应用钉死走真 TEE，
  优先于固定目标和自动同步；全排除时 `targets` 快照只留 `0`，不会留下旧名单继续拦。排除
  GMS / Vending 会失去三绿，界面上有提示。
- 按应用覆盖有了命令面：`profile`（`pkg=` 查看、`pkg= data=` 保存、`pkg= del=1` 删除）
  写 `profiles/<包名>.prop`，只给一个应用换机型 / 指纹 / 补丁级别，证词仍是全局身份；
  16 个身份键 + 8 个派生键白名单，指纹会自动推导 BRAND / PRODUCT / ID 等，旧文件留 `.bak`。
  身份页底部「按应用覆盖」直接增删改。
- 按应用补丁级别真正生效：`profile` 里写 `SECURITY_PATCH`（或 `OS_VERSION` / `OS_PATCH` /
  `VENDOR_PATCH` / `BOOT_PATCH`）后，core 摊平出 `.kl-uid-patch`，hook 在每次出证前按调用者
  uid 推给 TA，只影响该应用证词里的补丁级别，不改系统属性、不动全局值。上游
  `KeyMintTa::set_hal_info` 只认第一次设置、`set_boot_info` 第二次直接报错，所以补丁值改在
  `override_patch_levels` 里原地覆盖；真机上已确认 uid 行与 default 行都能反映到证书里。
- 身份页把 native 早就实现的两项接到界面上：「商店指纹（进程）」与「商店 SDK」，
  默认关，说明写清开了之后商店会按旧版行为工作（返回手势、登录、下载可能受影响）。
- 新增 `import-ts`：从 TrickyStore 迁移时一次性拷贝 `target.txt` 与 `keybox.xml`，只拷贝不
  共用路径，keybox 落进池里由 `keybox-use` 决定启用哪个。
- 发布链加闸 `tools/check-release.mjs`：更新通道不许指向比模块更新、没构建过的版本；
  同版本时校验 `zipUrl` 文件名与 `sha256`；`build.sh` 与 CI 默认模式跑，`publish-release.ps1`
  发版后用 `--strict` 再卡一道。
- 修掉一个只有真机才暴露的 bug：`deny-apps` 登记了却没进 `dispatch`，真机回
  `E_NOT_IMPLEMENTED`，界面夹具回放抓不到；补了 `every_registered_command_has_a_dispatch_branch`
  回归测试，注册表里任何命令没有分发分支都会在 `cargo test` 里炸。
- `keybox-fetch` 改为在多份来源里取叶证书到期**最晚**的一箱（原先是第一个可用即停），
  与「换下一份」的取箱口径一致，渠道不会因为先试到短命箱而提前掉；`publish-release.ps1`
  也接受不带 `v` 前缀的版本号（`-Version 5.0.0` 与 `v5.0.0` 等价）。
- 自检：`cargo test` 97 项、`ui-render` 79 项、`ui-layout-check` 21 项、`ui-style-check`
  162 js / 202 css、`doc-check` 203 处引用；`build.sh` 出 `dist/KeyLens-v5.0.0.zip`；
  真机 `verify-device` 26 项 fail=0，`contract` 回 35 条命令。

#### 2026-12-01 动态取色与底栏拖拽

- 系统动态取色（Material You）现在真的跟着壁纸走：新增 `theme` 命令读
  `dumpsys overlay --verbose` 里 `com.android.systemui:dynamic` 的颜色映射（真机 188 个角色，浅深各一套），
  界面把角色铺成 `--md-sys-color-*`，手动选主题时以手动为准；设置页有开关，关掉即回到固定樱粉。
- 底栏补齐 Opticon 的两处：活动格图标下垫 `surface@0.22` 圆晕；整颗药丸可拖拽切页
  （源格变淡、目标格泛主色、44px 幽灵光圈跟手预览），松手按最近格切换并吞掉多余的点击。
- 自检：`ui-render` 58 项（新增动态取色 4 条）、`ui-layout-check` 11 项（新增 CDP 真拖拽 4 条）、
  `cargo test` 85 项（新增 `theme` 解析 2 条）。

#### 2026-12-01 界面保真度对齐 Opticon

- 色板、字号档、卡片描边、底栏形态全部按 Opticon 真实源码重做：MD3 整数字号档
  （11/12/14/16/22/28）、卡片不描边（只有底栏药丸用 `outlineVariant@0.38` 1 dp）、
  底栏改成「未选中 44 dp 圆晕 + 图标、选中横向展开 13 sp 文字」的悬浮药丸。
- 顶栏成为唯一标题源：二级页标题与返回箭头搬到顶栏，页内不再画第二个大标题；
  二级页不占底栏格子，底栏停在父页。
- 自检同步：断言改用 `bodyText()`，新增 `build/nav-probe.mjs` 量药丸几何；
  `ui-render` 53 项、`ui-layout-check` 7 页 × 412/320 × 浅深、`verify-device` 26 项全过。

#### 2026-12-01 深链接不再被打回主页；布局体检加严

- 修掉一个真 bug：直接改地址栏 hash（深链接、浏览器前进、WebView 恢复页面）会被 `onPopState()`
  当成「返回」而顶回主页。原因是浏览器在改 hash 时会同时派发 `hashchange` 与 `popstate`，
  后者拿刚落地的页面去「校正落点」并写回 `#/home`。现在 popstate 只处理一次性上跳，其余按地址渲染。
- `tools/ui-dom.mjs` 的假 DOM 补上真的 `location` 对象（赋值会压一条历史并依次派发
  `hashchange` 与 `popstate`，与 Chrome 一致），`tools/ui-render.mjs` 因此新增两条深链接回归
  （自检 51 → 53 项）。
- 布局体检加严：卡片左右边缘只允许一种值、相邻卡片竖向间距只允许两种且都在 8–32、行首标签左边缘
  最多两种、字号不许出现非 0.5 步进；每页打印「块 / 间距 / 行首」。

#### 2026-12-01 界面不再把「三绿」当标签；导入坏 keybox 不再顶掉生效箱

- 首页标题从「三绿已就绪 / 三绿还差 N 项」改成「完整性判定通过 / 有 N 项判定未通过」，README 与
  `pi` 命令的说明统一成「判定」；BASIC / DEVICE / STRONG 三个徽标保留（那是真实标签，不是我们的说法）。
- `keybox-save` 改为「校验通过才启用」：根不是 Google、链不连续或叶证书已过期的箱子只写进池，
  返回 `activated: false` 并给出原因，原本生效的那份保持不变。以前导入一份坏箱子会静默顶掉
  生效箱，过期箱还会被 hook 补成 now+1h，事后完全看不出来。
- 修掉 `pi` 与 `tools/keybox-import.ps1` 里仍在调用已合并的 `keybox-import` 的过期提示。
- 自检：`cargo test` 83 项（新增 `unusable_keybox_is_stored_but_not_activated`）、`ui-render` 51 项。

#### 2026-12-01 删掉体检页与「重新自检」按钮

用户的原话是「自检和体检能不能删了，感觉一点用都没有」。界面部分全删，命令保留。

- 删掉 doctor 页（原 webui/src/pages/doctor.js），「功能」页从四个入口减到三个；
  首页不再加载 `doctor`，也不再渲染「三绿就绪」卡片与「重新自检」按钮。
- 三绿状态改由首页顶部 `hero` 的 BASIC / DEVICE / STRONG 徽标回答，数据仍来自自动加载的
  `pi`（零点击），`status` 的 errors 仍在「需要留意」里点名。
- `doctor` / `pi` 两条命令保留：`tools/verify-device.ps1` 的 26 项与 `boot late` 的失败日志
  都依赖它们，命令行里 `keylens-core doctor` 随时可跑。
- 自检：`ui-render` 51 项（新增「功能 · 没有体检入口」），`ui-layout-check` 改为 7 页，
  `doc-check` 182 处。

#### 2026-12-01 返回键：历史栈与层级一一对应，主页按一次就退出

这个功能改了三版，前两版的根因是同一个：浏览器历史栈的 index 和页面层级对不上。先是
`pushHash()` 只用 `replaceState`，压根不压栈，任意页按返回都直接退出；第二版改成「退一格
回上一页」，但平级切换和回主页仍用 `replaceState`，栈里留下「已经是主页、但还能再退一格」
的幽灵记录——在主页按返回只是退到同一个主页，按几次都退不到管理器。

- 层级固定为 主页(0) → 功能/日志/设置(1) → 名单/keybox/身份(2)，并用 `depthOf()` /
  `parentOf()` 描述；**历史 index === 层级**。
- 往深一层 `pushState`，平级 `replaceState`，**往浅了用 `history.go(-k)` 真的退回去**
  （`stepUp()`），所以主页永远停在 index 0，`canGoBack()` 为 false，按一次即交给管理器。
- `onPopState()` 处理多格上跳（`upHops`，只在最后一格渲染）并按层级校正落点。
- 自检：假 DOM 补了 `history.go`，`ui-render` 返回相关断言加到 13 项（含「主页没有残留历史
  len=1」「二级页 len=3，逐级退回 2 → 1」），合计 55 项通过。

#### 2026-11-30 底栏改成 主页 / 功能 / 日志 / 设置

底栏原来三个格子（名单、证据、更多）给的都是具体管理面，第四个还塞了五个入口。现在按
「管理面收进功能，系统面还给设置」重排：

- **底栏四项**：主页、功能、日志、设置；名单、身份、keybox 与出证、体检全部降为二级页
  （`nav: false`，仍可路由），页头返回键统一回「功能」。
- **页面拆分**：原「更多」页删除，拆成 `features.js`（四个入口）、`logs.js`（一级页，
  无返回键）、`settings.js`（外观 + 启动属性伪装 + 关于，原「更多 → 设置 / 关于」合并）、
  `doctor.js`（体检，返回回功能）。
- **图标**：`ui.js` 新增 `apps`（四宫格）给「功能」用。
- **一个功能一个入口**：主页只留状态（结论、关键指标、三绿、需要留意），删掉「快捷操作」
  （重新体检 / 复检 keybox）与「入口」清单；原来那三行上手步骤改成只读进度行
  （`.kl-step-static`），文案指向「功能 → …」，不再当第二个入口。
- 测试同步：`ui-render.mjs` 用例改成 features / logs / settings / doctor，底栏断言四项，
  并新增「首页不再给功能入口」两条；`ui-layout-check.mjs` 的路由表换成八个新路由。
  `ui-render` 42 项通过。

#### 2026-11-30 照 OhMyKeymint 补两项语义：PKCS#8 curve 校验、早启状态重放

读完 OMK 源码后确认我们有两处具体缺口，按它的思路在本仓重写（未抄代码）：

- **PKCS#8 EC 导入校验 curve OID**：内层 SEC1 写了 `parameters`、但与外层 PKCS#8 的 curve
  不一致时，现在回 `ImportParameterMismatch`，不再把 P-384 的标量当 P-256 收下。
  真机三条用例（内层无参数 / 一致 / 冲突）见 HANDOFF §26.2。
- **早启状态落盘重放**：`EARLY_BOOT_ONLY` 的密钥在整机离开直启后必须报 `EARLY_BOOT_ENDED`，
  而 keystore2 重启会丢掉进程内状态。新增标记 `keystore/.kl-early-boot`（`boot early` 删、
  `boot late` 写），`KlDevice` 构造时重放，`earlyBootEnded()` 落盘后再转发。
  真机验证：重启 keystore2 后第一次密钥操作即打重放日志且操作成功（HANDOFF §26.3）。
- **到期后自动换箱**：`keybox-pool` 增加 `expired` / `spare_ready`，`keylens-watch` 每 5 分钟
  看一次，生效箱过期且池里有可用备用箱时自动跑 `boot late` 换过去（30 分钟最多一次）。
  真机用伪造状态 + 备用箱验证过换箱分支（HANDOFF §26.4）。

#### 2026-11-30 界面重做：MD3 Expressive，风格照 Opticon

界面不再只换配色：外壳、组件、页面结构一起重做，参照 `Opticon`（Compose 的
`MaterialExpressiveTheme`）的设计语言——樱粉 + 墨色板、28dp 圆角卡片配 1dp `outlineVariant`
描边、悬浮药丸导航（向下滚整颗收起）、粘性大标题（滚动后压缩并补分隔线）、分组行
（首行上圆角 / 末行下圆角）、按钮四态、反色 toast。

- **壳**：`app.js` 的顶栏显示当前页名（子页显示「体检/日志/设置/关于」），滚动状态由
  `attachScroll()` 驱动；底栏改成悬浮药丸，active 用 `primary-container` 光圈，按下缩放 0.96。
- **组件**：`ui.js` 新增 `hero()` / `tile()` / `menuRow()` / `groupRows()`；`pageHead()` 的标题
  可留空（页名交给顶栏），避免大标题重复。首页改成「结论 hero（三绿结论 + 状态 chips）→
  上手两步 → 关键指标 → 三绿就绪 → 快捷操作 → 需要留意 → 入口」。
- **新护栏**：`tools/ui-style-check.mjs`（JS 里每个 `kl-*` 类在 `style.css` 里都要有规则，
  已挂进 `tools/build.sh`）；`tools/ui-layout-check.mjs`（无头浏览器 + CDP 真排版：横向溢出、
  导航位置、点击目标 40/44px、最小字号 11px、WCAG 对比度 ≥4.5，`--shot/--dark/--width`）。
- 验证：`ui-render` 40 项、`webui-boot-check` 3 种通道形态、`ui-style-check` 166 类全覆盖、
  `ui-layout-check` 412/360/320 三档浅深各 6 页全部通过。

#### 2026-11-30 命令面第二轮收口 47 → 31：按参照方案删掉诊断与便利功能

对齐 [AlwaysStrong](https://gitlab.com/Evokerr/AlwaysStrong)（一个 Action 按钮 + 一页 Advanced）
与 [OhMyKeymint](https://github.com/ITxiao6666/OhMyKeymint)（两个 TOML + 替换 keybox.xml）的
用户面：两个参照都没有备份、应用内更新器、兼容自检、环境审计、RKP 现状、商店诊断页、
按应用身份 profile，这些都不影响「能不能出证」，删掉 16 条命令：

- **诊断类**：`env`（关于页只要一半字段，`status` 够）、`compat`（3–4 项与 `doctor` 同源，
  换机判断并入 `tools/verify-device.ps1`）、`store-check`（`spoofSignature` 做好后只剩
  「这台机器要不要开」的一次性判断）、`rkp`（本模块从不拦截 RKP）、`audit`（痕迹自查并入
  `verify-device.ps1`）、`attest-log` 与 `boot-hash`（排障看运行日志）。
- **便利类**：`backups` / `backup-create` / `backup-restore` / `backup-delete`（手动 `adb pull`）、
  `update-fetch` / `update-install`（交给 root 管理器刷包）、`profile-list` / `profile-save` /
  `profile-delete`（按应用覆盖身份；**按应用 keybox 的 `keybox-bind` 保留**）。
- 保留 31 条：状态与契约、名单、身份（含 `props`）、keybox 13 条、`auth-token`/`boot-source`
  两个策略开关、`keys`（换箱后重签旧链）。理由表与代价写在 `docs/v5/HANDOFF.md` §24。
- 界面同步收口：「更多」页只剩 身份 / 体检 / 日志 / 设置 / 关于；身份页去掉「按应用的身份」；
  证据页直接铺「按应用 keybox」、去掉出证记录与启动度量；首页去掉「检查更新」「兼容自检」。
- `cargo test` 81 项（命令数断言 47 → 31）、`ui-render` 40 项、`webui-boot-check` 3 种通道形态、
  `doc-check` 162 处、真机 `contract` 31 条、`verify-device.ps1` 26 项 fail=0。

#### 2026-11-30 命令收口 51 → 47：删掉四个没人走到的入口

- **`icons`**：`core/src/cmd/targets.rs` 里一直是 `=> Ok(J::obj())` 的空壳（界面从 v3 起就自己
  从桌面缓存取图标），删掉整条命令。
- **`target-meta`**：只回 `pkg/uid/installed/selected/fixed`，这些字段 `targets` 的名单行里本来
  就有，界面从来没点过它。删掉。
- **`keybox-read`**：把池里某份 XML 原文吐给界面，但「这份能不能用」由 `keybox-verify` 回答、
  「池里有什么」由 `keybox-pool` 回答，原文没有任何界面消费它。删掉（`keybox.rs` 内部的
  `read()` 保留，verify/bind/next 还在用）。
- **`backend-info`**：文件头自己写着「给老界面用的宽表」，`关于` 页只挑 8 个字段，其中
  keystore pid / keybox 到期 / 名单条数 / HAL 版本 `status` 全都有。删掉，关于页改成读
  `status` 的「运行状态」卡（版本、keystore 注入、HAL 版本、keybox 剩余天数、名单条数）。
- 顺带删掉零引用且引用上述命令的 `tools/capture-core.sh`。
- `cargo test` 95 项（命令数断言 51 → 47）；`ui-render` 43 项；`doc-check` 157 处。

#### 2026-11-30 界面去掉「简单 / 完整」两档，改成一套 + 折叠

- 删掉 `webui/src/mode.js`（`simple()` / `setSimple()` / `localStorage['kl-simple']` / `kl-mode` 事件）
  与「更多 → 显示 → 完整模式」开关：两套界面等于两条维护路径，也没有人真的会去拨那个开关。
- 底栏恒为四页（首页 / 名单 / 证据 / 更多）；身份页不占底栏，从「更多 → 身份」进，页头有返回。
- 首页的「开始用」清单常驻（做完变「都设置好了」）；启动度量改为折叠。
- 证据页首屏只留当前链、keybox 池与三个主按钮；按应用 keybox / 启动度量 / 出证记录收进
  「更多细节」折叠；「更多 keybox 操作」仍是折叠。
- 「更多」直接列 身份 / 体检 / 日志 / 更新 / 备份 / 设置 / 关于，不放模式开关。
- `ui-render` 41 → 43 项（去掉 8 项模式断言，加 10 项单界面断言）。

#### 2026-11-30 keybox 到期检测：过期当天就能看见

- `keymint_hook.cpp` 新增 `WatchExpiry()` 线程：每 60 秒读一次叶证书 `not_after`，过期就打
  `LOGE keybox expired at …`（6 小时内不重复），并重写 `.kl-status`（新增 `expired=` 字段）。
- `keybox::chain_ready(chain, now_ms)` 成为「能不能用」的唯一判据（根是 Google + 链完整 +
  未过期）；`status` 的 `strong_ready`、`keybox-verify` 都改用它，`keybox` 对象新增 `expired`。
- `doctor` 的过期行从 warn 升为 bad，提示「换一份 keybox，再重启 keystore2（或重启手机）」。
- 到期后**不改变路由**：不把请求打回真 TEE（会让已建密钥直接报错，比用过期链更难查）。
- 真机验证用设备时钟前移（`date 120512002026.00` → 2026-12-05）：15 秒后出 `expired` 日志、
  `.kl-status` 变 `expired=1`、`status` 的 `days_left=-1 / strong_ready=false`、`doctor` 报
  「已过期 1 天」；拨回并重启 keystore2 后全部复原，Play 完整性 3/3。

#### 2026-11-30 简单模式：新用户默认只见四页（同日被「去掉两档」取代）

- 新增 `webui/src/mode.js`（`simple()` / `setSimple()`，存 `localStorage['kl-simple']`，改完发 `kl-mode` 事件）。
- 底栏按模式过滤：简单模式只有 首页 / 名单 / 证据 / 更多，身份页收起来；「更多 → 显示 → 完整模式」可切回 5 页并放回备份、设置。
- 首页 `nextSteps()` 换成固定的「三步上手」：放 keybox → 选应用 → 跑体检，带完成标记与跳转；简单模式常驻，完整模式只在没做完时出现。
- 简单模式下证据页隐藏按应用 keybox / 启动度量 / 出证记录，首页隐藏启动度量卡片。
- 功能一个没删：被藏起来的页仍可路由，命令与页面都在。`ui-render` 35 项、`doc-check` 153 处通过。

#### 2026-11-30 命令契约收敛：57 → 51

- `keybox-save` 吸收 `keybox-import`：`data=<b64>` / `path=<XML>` / `url=<https>` 三选一，
  下载临时文件用完即删；`keybox-import` 删除（`tools/check-keybox-import.sh` 改打 `keybox-save`）。
- `profile-show` 并进 `profile-list pkg=…`：列表照旧，带 `pkg` 时额外返回 `pkg`/`keys`/`fields`，
  WebUI 的「按应用身份」点开详情改用它。
- `doctor` / `compat` 的 keystore2 探测抽成 `keystore2_probe()` 一份；其余行语义不同，保持分开。
- `props` 由「查/应用/开/关」四条合成一条：`props` 只读、`props mode=on|off` 开关、`props mode=apply` 重新应用；`autosync` 由两条合成一条（不带 `mode` 现在能读状态）。`props-apply`/`props-on`/`props-off`/`autosync-on`/`autosync-off` 删除，WebUI、演示契约、冒烟脚本同步。

#### 2026-11-30 界面分层：日常动作留在首屏，高级操作收进折叠

- 新增折叠组件 `disclosure()`（`webui/src/ui.js` + `webui/src/style.css` 的 `.kl-fold*`），
  展开前不渲染内容。
- 身份页：身份层作用域 / 商店签名范围 / 身份自动更新 收进「高级」；
  证据页：keybox 8 个按钮 → 3 个主按钮 +「更多 keybox 操作」；首页新增「先做这两件」引导卡
  （没有 keybox / 快到期 / 名单为空时才出现）。
- **修语义问题**：属性伪装开关（当时的 `props-on/off`）与 `identity.prop` 的 `spoofProps` 是同一件事的两份记录，
  原来关一个另一个还在生效。现在 `props::set_masking()` 与 `identity::save()` 双向同步，
  新增 `identity::set_flag_quiet()` 与单测 `props_flag_and_spoof_props_stay_in_sync`。
- `cargo test` 94 项、`ui-render` 35 项全过。

---

#### 2026-11-30 身份页「按应用覆盖」修好，冗余实现清理

- **修 bug**：身份页读 `profile-list` 的返回值读错了字段（`profs.profiles` 应为
  `profs.data.profiles`），导致不管配了几个应用都显示「还没有按应用单独配置的身份」。
- `profile-show` 之前没有任何入口（57 条命令里唯一一条），现在点应用名就能看它覆盖了哪些键。
- 清理：`getprop` 四份合成一份（`sys::getprop_any`）；删掉 `ends_with`、`companion_lines`
  等死代码；管家不再重复跑 `keybox-prune`（`boot late` 已做）；doctor 的项数文案 21 → 23。
- 四份无人引用的调研文档移进 `docs/v5/archive/`。`cargo check` 零警告、`cargo test` 93 项全过。

---

#### 2026-11-30 KeyMint 侧 host 单测离线可跑

- 开发机出网受限（`hex` 依赖来自 crates.io、系统缺 `pkg-config`/`libssl-dev`），
  `kmr-ta` / `kmr-common` / `kmr-wire` 的单测一直跑不起来。
- 新增 `tools/host-tests.sh`：把 `native/third_party/keymint` 复制到 `/tmp`，
  在 `[patch.crates-io]` 里接一个最小 `hex` 替身（脚本内生成，不落仓库），
  再 `cargo test --offline`。当前 **28 + 21 + 7 = 56 项全过**，不碰工作区文件。
- `native/keylens-km` 的 host 测试仍跑不了，但原因不是缺头文件：装上 `libssl-dev` 后，
  它的依赖 `kmr-crypto-boring` 按 BoringSSL 声明写、`openssl-sys` 绑的是系统 OpenSSL，
  签名对不上（`HMAC_Init_ex` 的 `key_len` 等）。那层靠 56 项 host 测试 + 交叉编译检查覆盖。

---

#### 2026-11-30 PKCS#8 EC 导入：应用导入的密钥也留在软件 TA

- 修 `kmr-common` 的 PKCS#8 EC 导入：内层 SEC1 `ECPrivateKey` 通常不带曲线参数（参数在
  PKCS#8 的 `AlgorithmIdentifier` 里），BoringSSL 的 `d2i_ECPrivateKey` 会以
  `MISSING_PARAMETERS` 拒收。新增 `nist_key_der()`：缺参数时按 PKCS#8 的曲线 OID
  重新编码成带 `[0] namedCurve` 的 SEC1 再交给 BoringSSL；裸标量写法原样放行。
- 效果：应用（例如 Duck Detector）导入的 EC 私钥不再回落真 TEE。真机日志由
  `import: TA failed rc=3, forwarding to real TEE` 变成
  `imported key served by software TA (keyblob 300~307 bytes, chain 1)`。
- 诊断设施：`kmr-ta` 增加 no_std 的错误文本通道（`kl_record_err` / `kl_err_text`），
  `keylens-km` 导出 `kl_km_last_error_text()`，`keymint_local.cpp` 的回落日志会带上
  具体原因；`keylens-km-selftest` 新增 `import <keybox.xml> <pkcs8.der>` 与
  `import-parse <pkcs8.der>`（真机上没有其它能直接喂 PKCS#8 的客户端）。
- 真机验证：selftest `import=ok keyblob_bytes=299`；`keystore_cli_v2 generate/sign-verify`
  正常；`doctor` 23 项 bad=0 warn=3；`compat` 8 项 ready。

#### 2026-11-30 反检测审计补两项：ptrace 与未 unlink 的映射

- `audit` 新增两条真机可读的痕迹检查：`tracer_pid`（keystore2 的 `TracerPid` 必须是 0，
  注入器 detach 后残留 ptrace 会被检测器直接看见）与「注入库仍有未 unlink 的映射路径」
  （`/proc/<pid>/maps` 里 `.kl-keylens` 行必须带 `(deleted)`）。本机输出
  `{"ok":true,"checked":274,"issues":[],"injected_procs":1,"tracer_pid":0,"selinux_enforcing":true}`。
- 软件 TA 接住框架下发的补充证词信息：`KlDevice::setAdditionalAttestationInfo` 先把参数
  存进 TA（新增 `kl_km_set_additional_attestation_info` → `PerformOpReq::
  SetAdditionalAttestationInfo`），再转发真设备，真 TEE 不认识 `MODULE_HASH` 也不影响
  我们出链。目前没观察到框架真的下发，记为「已接线、待触发」。
- 澄清一个容易误读的日志：`import: TA failed rc=3, forwarding to real TEE` 只发生在
  **没有请求证词**的导入（`!attesting`）。带证词的导入不会回落到真 TEE，而是直接把 TA 的
  错误返回，所以不存在「导入路径泄漏真机链」的问题。回落本身是既有的、为了保住应用导入
  能力的设计（标准 PKCS#8 内层 SEC1 的 EC 密钥会以 BoringSslError 失败）。

#### 2026-11-30 多用户、FBE 密钥与反检测审计

- 修 `generateKey` / `importKey`：参数带 `Tag::STORAGE_KEY` 的请求（vold 建的 FBE
  storage key）一律原样转发真 TEE。不修的话 `pm create-user` / 工作资料会直接失败
  （keystore2 报 -38，`Failed to protect CE key`）。
- 多用户：`targets resolve` 的副用户 uid（`pm list users` + `pm list packages -U --user`）
  真机验证通过；isolated 进程的宿主反查补 `/data/user/<uid/100000>/<包名>` 路径。
- `audit` 扩展：新增 `injected_procs`（注入库有没有漏到 keystore 域之外）与
  `selinux_enforcing`（permissive 时给提示）。本机输出 272 项检查、0 issue。
- 新增身份开关 `spoofVendingFinger`：只换商店进程的 `Build.FINGERPRINT`；真机日志
  `Vending FINGERPRINT spoofed`，与 `spoofVendingSdk` 的 `Vending SDK_INT spoofed to 32`
  一起验过；PI 仍 3/3。

### 5.0.0 - 2026-11-28

#### 2026-11-30 沙箱进程归类与证词 ROT 来源

- `IsTarget()` 不再把 isolated 进程（appId 90000–99999）一律当目标：先读
  `/proc/<pid>/cmdline` 取包名前缀，再 `stat("/data/data/<包名>")` 反查宿主 uid 判定；
  解析失败仍 fail-open（DroidGuard 安全网）。SDK sandbox / PCC 的算术映射不变。
- 新命令 `boot-source`：证词 RootOfTrust 的来源三选一 —— `keybox`（默认，用生效箱子的
  attestation 扩展，没有就回落 seed）、`system`（本机真实 `ro.boot.vbmeta.*`）、
  `seed`（强制种子派生）。写 `/data/misc/keystore/.kl-boot-source` 并立即刷新 `.kl-rot`，
  重启 keystore2 生效。真机已验证：system 档的 vbmeta 摘要逐字节出现在证词叶证书 DER 里
  （`keylens-km-selftest` 加 `KL_SELFTEST_ROT` 交叉核对，输出 `rot_hash_in_cert=yes`）。
- 命令数 56 → 57。

#### 2026-11-30 认证绑定密钥的 authToken 策略（strict / relaxed）

- 新命令 `auth-token`：读/写 `/data/misc/keystore/.kl-auth-mode`（`keystore:keystore` 0600）。
  `strict`（默认）保持「认证绑定密钥转发真 TEE」；`relaxed` 让它们也走软件 TA，
  返回里带 `effect` / `takes_effect`（改完要重启 keystore2 或手机）。
- TA 侧新增 `auth_policy`：relaxed 时 `check_auth_token` 跳过 HMAC（MAC 用的设备密钥只在
  真 TEE 里），认证类型、user/authenticator id、时间窗、challenge 照旧校验；
  通过 `kl_km_set_auth_token_relaxed` / `kl_km_auth_token_relaxed` 两个新导出函数控制。
- `native/keymint_local.cpp` 启动时读一次策略：relaxed 会打
  `authToken policy: relaxed (MAC not verified; the real TEE key is unavailable)`；
  `generateKey` / `importKey` 的转发条件变成 `user_auth && !AuthRelaxed()`。
- 真机已验证策略文件读写、keystore2 重启后生效、普通密钥不受影响；
  「真正的认证绑定密钥走软件 TA」的端到端路径暂时没有客户端可造，见 HANDOFF §16.4。

#### 2026-11-30 早启 / 清空密钥语义（KeyMint 生命周期）

- `earlyBootEnded()` 之后，`EARLY_BOOT_ONLY` 的密钥一律拒绝：`begin()` 用 `-73`
  （`EARLY_BOOT_ENDED`），`generateKey()` / `importKey()` 的参数里带这个 tag 也直接拒；
  判定先查进程内授权缓存，缓存没有就问一次 TA，读不出来就 fail-open（真 TEE 自己也会拒）。
- `deleteAllKeys()` 先清软件侧的授权缓存再转发真 HAL（我们的 keyblob 没有
  `ROLLBACK_RESISTANCE`，AIDL 只要求「可以也可以不」永久不可用）。
- `deviceLocked()` 经 AIDL 取证确认是 **deprecated 且 Android 从不调用**（锁状态每用户各自、
  弱解锁不产生 authToken），所以 `UNLOCKED_DEVICE_REQUIRED` 不做门禁，只记一次说明日志。

#### 2026-11-30 兼容自检（compat）与「吊销就换箱」

- 新命令 `compat`：换设备 / 换 ROM 前先跑，8 项逐条给结论——架构（必须含 arm64-v8a）、
  系统版本（SDK ≥31）、keystore2 进程与注入、KeyMint HAL 版本门禁、SELinux 模式、
  身份层文件、当前 keybox 是否 Google 根、伪装机型 vs 真机。输出 `bad/warn/ready/note` + `rows[]`，
  首页「兼容自检」按钮直接给结论（WebUI 走 30s 超时）。
- `keybox-revoke-check` 命中「正在生效的那份已吊销」时**当场换箱**：新增
  `keybox::rotate_to_best`（`pick_best` 选未过期、非当前、Google 根优先、到期更晚的），
  结果里新增 `rotated` / `rotate_error`，summary 分「换了备用箱 / 换箱失败去放新 keybox /
  池里没有可换的 / 已隔离 / 没命中吊销」。
- 联网统一走 `core/src/net.rs` 的 `net::command()`：五个 curl 调用点（吊销名单、keybox 拉取、
  keybox-import url、指纹清单、更新通道）都带 `--retry 2 --retry-delay 1 --retry-all-errors`。
  起因是真机实测到 `curl: (35) TLS connect error … OPENSSL_internal:invalid library`：
  同一分钟内一次失败、下一次 200，是假 IP / 代理层在抖；不带重试就会误判成「没联网」退回缓存。
  真机复核：带重试后同样的抖动里 `keybox-revoke-check force=1` 回 `network:"fetched"`。
- 真机（XQ-DQ72）`compat` → `{"checks":8,"bad":0,"warn":0,"ready":true}`；细节见 HANDOFF §14。

#### 2026-11-30 keybox 自动拉取来源（keybox-sources）

- 新命令 `keybox-sources [data=<b64>]`：读 / 写 `keybox.sources`（一行一个 `http(s)` 链接，
  空行与 `#` 注释忽略，去重、最多 32 条、单行 ≤512 字节，0600 落盘）。之前 `keybox-fetch`
  读这份清单，但没有任何命令或界面能写它。
- WebUI keybox 卡加「自动拉取来源…」编辑器；管家每 6 小时 `keybox-prune → keybox-fetch →
  keybox-revoke-check → boot late` 全链路自动跑，验链门禁不变（≥2 张、叶→根、Google 根、未过期）。
- 真机（XQ-DQ72）用 `adb reverse` + 本地静态服务验证：读空清单、写两条、落盘 0600、
  拉真实 keybox 复用池内条目（不产生重复）、坏 XML 被拒（「证书少于 2 张」）。见 HANDOFF §13。
- 决定**放弃 32 位支持**（与 NeoZygisk 同款取舍，只做 arm64-v8a）：不再计划 armeabi-v7a
  zygisk 与 ARM32 inline hook。

#### 2026-11-30 身份自动更新（identity-refresh）

- 新命令 `identity-refresh [url=] [force=1] [dry_run=1]`：从 `IDENTITY_REFRESH_URL` 拉指纹清单
  （PIF 风格 JSON 或 `KEY=VALUE` 清单），按「补丁最新 → 同设备 → 字典序」挑一条，只写
  `FINGERPRINT / MANUFACTURER / MODEL / SECURITY_PATCH / OS_VERSION / OS_PATCH / VENDOR_PATCH /
  BOOT_PATCH / DEVICE_INITIAL_SDK_INT`，写入仍走 `identity-save` 那套校验与 GMS 重启。
- 新配置键 `IDENTITY_REFRESH_URL`（空 = 关闭）与 `IDENTITY_REFRESH_DAYS`（0–365，默认 7）：
  天数内只用 `identity.cache` 不联网；拉取失败退回旧缓存并标 `stale`；管家每 6 小时跑一轮，
  没配 URL 时直接跳过。
- 校验：指纹 6 段且自洽、版本段等于当前系统大版本、补丁不晚于今天（UTC）、代号版只认同代号。
- 新文件 `core/src/fingerprints.rs`（解析 / 校验 / 选择 / 缓存，9 个单测）、仓库根
  `fingerprints.json` 种子清单、`schema/paths.json` 的 `identity_cache`；WebUI 身份页加
  「身份自动更新」卡片（地址 / 天数 / 保存来源 / 试跑一次 / 立即更新）。
- 真机（XQ-DQ72）用 `adb reverse` + 本地静态服务跑通联网、缓存、过期缓存、坏 URL、坏天数
  五条路径；测完身份已复原（Pixel 10 / 补丁 2026-11-05）。细节见 HANDOFF §12。

#### 2026-11-30 商店签名伪装（spoofSignature）

- 身份层新增 `spoofSignature`：在 in-scope 进程里 inline hook `android::BpBinder::transact`，
  把 `PackageInfo` 回包里非官方的商店证书换成 Google 原版（官方 current/legacy 两张原样保留）。
  识别不靠事务码，靠 `[int32 status][int32 presence][string8 packageName]` + 证书 TLV 长度，
  `getPackageInfo` 的几个变体都覆盖；改写前要求回包没有 binder/fd 对象，写完回读复核。
- 新增 `SPOOF_SIG_SCOPE=play|all`：`play`（默认）只跟身份作用域，`all` 给每个 64 位应用进程
  装 hook——只改回包，不做 Build/属性伪装，不会把机型带进别的应用。32 位不参与（模块只做
  arm64-v8a，已决定不做 32 位）。
- 新文件：`native/keylens-identity/{sig_spoof.h,sig_spoof.cpp,sig_spoof_test.cpp,play_cert.h}`、
  `tools/{check-sig-spoof.sh,play-cert.py}`；`identity-save` 允许写 `spoofSignature` 与
  `SPOOF_SIG_SCOPE`，WebUI 身份页有开关与范围选择，关于页显示当前状态。
- 官方证书从原版 base.apk 的签名块生成（`tools/play-cert.py`，current 1484 字节 / legacy
  1095 字节）；`dumpsys` 里的 `98deb0ca` 是 `Arrays.hashCode(DER)`，不是 sha256。
- 安全阀：inline hook 落笔前扫 target 开头 5 条指令，碰到 PC 相对指令就拒装；回包大小、
  证书边界、setData 回读都设了门。
- `spoofProvider` 论证后不做（PIF 那套是让 DroidGuard 拿不到证书链，会拆掉本模块自己的
  证明），理由见 `docs/v5/HANDOFF.md` §11.2。

#### 2026-11-30 多模块 GOT（keystore2 里不再只补主程序）

- `native/keymint_hook.cpp` 去掉「只补 keystore2 主可执行文件」的过滤：进程内所有导入
  `AIBinder_transact` / `AServiceManager_getService` / `AServiceManager_waitForService` 的模块都补，
  日志逐条打模块名，安装时汇总 `installed in N module(s)`。真机 keystore2 实测 8 个模块。
- 跳过自己的那份映射改用 `dladdr` 取基址（注入后 .so 已 unlink，文件名不可靠）；
  新增 `RescanModules()` 后台线程：前 2 分钟每 2 秒重扫，之后每 30 秒，覆盖注入后才 dlopen 的
  AIDL 客户端（`keymint-V5-ndk`、`compat-ndk`、`keystore2-V6-ndk`、`rkp-V3-ndk` 等）。
- 验证：重启 keystore2 后补到 8 个模块；`keystore_cli_v2 generate` 成功；`doctor` 23 项 bad=0；
  `tools/verify-device.ps1` 32 项 fail=0（warn 仍是 keybox/旧链/身份一致性那 4 条）。
- 同一轮评估了「注入提前到 keystore2 启动前」：RELAY-PLAN M0 实测入口 B 已覆盖全部调用且零
  `relay miss`，preload 不会改变可观测行为，按不做处理（结论写进 HANDOFF §8.3 与 ARCH §16）。

#### 2026-11-30 按应用的身份配置（profiles）

- `profiles/<包名>.prop`：给单个应用一套身份，只写要覆盖的键（如 `MODEL`、`MANUFACTURER`），
  其余沿用全局 `identity.prop`。身份层的 companion 会把它们摊平成 `profile.<包名>.<KEY>=<VALUE>` 一并下发。
- 新命令：`profile-list` / `profile-show pkg=` / `profile-save pkg= [data=<b64>]` / `profile-delete pkg=`
  （契约 45 → 49 条）。WebUI 身份页新增「按应用的身份」卡片：列出现有配置、可删、可新增。
- 有 profile 的包即使 `IDENTITY_SCOPE=play` 也会进入作用域，并且 Build 与属性一并伪装。
- 另外新增 `spoofVendingSdk`：给商店进程把 `Build.VERSION.SDK_INT` 报成 32（旧规则判定，DEVICE 更容易过）。
- 注意：身份层代码在 zygiskd 里映射，**profile 的生效侧改动要重启一次**；核心侧命令热生效。

#### 2026-11-30 身份层作用域（IDENTITY_SCOPE）

- `identity.prop` 新增 `IDENTITY_SCOPE=play|targets|all`：`play`（默认）只服务 Play 的 DroidGuard 与商店；
  `targets` 扩到拦截名单（由 Zygisk companion 代读 `targets` 后下发给应用进程）；`all` 扩到所有应用。
- 作用域非 `play` 时，Build 字段与系统属性对名单内进程一并伪装——之前只有 DroidGuard 能拿到属性。
- 体检新增「身份层」行：伪装开关开着但 Zygisk 没跑时直接点名，避免「以为开了、其实没生效」。
- 注意：Zygisk 在进程孵化时 mmap `zygisk/arm64-v8a.so`，换身份层**必须重启**才生效（核心与 `libkeylens.so` 仍可热换）。
- 修复：`target.<包名>=1` 下发后曾把「值」当包名收进名单（名单只剩一个 `1`，作用域对谁都不命中）；
  同时进程名带 `:子进程` 后缀时按包名前缀匹配。重启后实测 `targets=13`、Duck Detector 命中并拿到
  `Build spoofed for scoped app`，Play 仍 `3/3 [BASIC DEVICE STRONG]`。
- 取舍（实测）：`targets` 作用域下，检测类应用会同时看到「伪造的属性区」与「真实的 build.prop 文件」，
  Duck Detector 因此从 4 个危险涨到 7 个（`ro.build.display.id <> Build.DISPLAY` 等）。默认保持 `play`；
  确实需要给某个应用换身份时再切 `targets`。`Build.DISPLAY` 现在也会跟着身份里的 build id 一起伪装。


#### 2026-11-30 旧链重签开工：keystore2 只读检查器

- 新增 `keylens-keys`（`native/keys-tool.cpp`）：走 keystore2 的 AIDL 接口
  `listEntriesBatched` + `getKeyEntry`，按 uid 列出密钥并读出证书/证书链。
  真机（GMS uid 10101）实测：`keys 2`、`kl_attest_probe cert=673 chain=2488`，
  两个字段都是纯 DER（叶子单张、链多张连写）。
- 工具链：`tools/fetch-aidl.sh` 取 build-tools 的 `aidl`，`tools/aidl-gen.sh` 生成 NDK 风格
  C++ 绑定（keymint + keystore2 + secureclock + sharedsecret），`native/build-keys.sh` 链接设备
  `libbinder_ndk.so`；`tools/build-native.sh --only keys` 一并接上（缺依赖时打印跳过原因）。
- 目的：为「旧链重签」铺路——用当前 keybox 给已存在的密钥重签证书链，再通过
  `IKeystoreService.updateSubcomponent` 写回。还缺 TA 侧的签链能力（见 `docs/v5/ARCH.md` §7.4）。

#### 2026-11-30 keybox 候选自动拉取

- 新增 `keybox-fetch [url=<链接>]`：读 `home/keybox.sources`（每行一个链接，`#` 注释）或直接给一条
  链接，下载后先过 `x509::analyze_xml`——**链不连续 / 根不是 Google / 叶已过期一律拒绝**，
  通过才按 sha256 入池（同内容复用旧条目）。回包带 `tried`/`rejected`，被拒原因逐条可见。
- 管家循环里加了一步 `keybox-fetch`；没有 `keybox.sources` 时立刻返回、不联网。
- 证据页新增「拉取候选」按钮。
- 真机验证：`url=file://…/bad.xml`（AOSP 自签根）→ `imported:false`、原因「根不是 Google
  （Android Keystore Software Attestation Root）」；`keybox.sources` 两行（坏链接 + 当前生效那份）
  → 第一行被拒、第二行 `imported:true` 并复用 `integritybox.xml`。

#### 2026-11-30 换链后自动重签旧链

- `keys` 新增 `all=1`：遍历 `.kl-target-uids` 里的每个应用，逐个以该应用身份读、签、写。
- `keybox-use` 成功后顺手跑一遍 `keys all=1`（回包多一个 `resign` 字段）；只动「有证书链」的
  密钥，对称密钥（`cert=0`）跳过并计入 `skipped_no_cert`，单个应用失败不影响换箱本身。
- 证据页新增「重签旧链」按钮。
- 真机（6 个目标 uid）：41 条链重签、0 失败；抽查 GMS `Stats_Key_EC` 的新链为
  `leaf → O=TEE,CN=da993da3… → Droid CA3 → Droid CA2 → Key Attestation CA1`。

#### 2026-11-30 旧链重签可用：以应用身份读、签、写

- `core/src/keys.rs`：`keys uid=<uid> [alias=] [dry_run=1] [restore=1]` 一条命令完成
  「列出 → 取叶子 SPKI → TA 用当前 keybox 重签 → `updateSubcomponent` 写回」，写回前把旧
  叶子/链备份到 `home/keys-backup/<uid>/<alias>/`，`restore=1` 原样回滚。
- **修正：必须带 `--as`**。keystore2 用调用者 uid 定位 namespace，root 只能看到自己的
  nspace 0；`keylens-keys` 增加 `--as`（`setgid`/`setuid` 到目标 uid 再调 binder），
  `list`/`show`/`set` 全部带。同一把钥匙写回也要求调用者就是 key owner。
- 对称密钥没有证书链，不再算失败：`list` 里 `cert=0` 的别名直接跳过，回包多
  `skipped_no_cert`（Vending 4 把里 3 把属于这类）。
- 真机结果（Vending uid 10099）：`integrity.api.key.alias` 的 `cert 739→546`、
  `chain 2496→3042`，新链 `leaf → O=TEE,CN=da993da3… → Droid CA3 → Droid CA2 →
  Key Attestation CA1`；用 `tools/cmp-spki.sh` 确认新旧叶子 SPKI 完全一致（没换钥匙）。
- 新增辅助工具：`tools/chain-inspect.py`（拆 DER 链打印 subject/issuer）、
  `tools/cmp-spki.sh`（比较两枚叶子的公钥摘要）。
- 临时目录从 `home/.resign`（0700 root）改到 `/data/local/tmp/kl-resign-<uid>`（0777）：
  降权后的 `show` 需要能在里面写 `leaf.der`。

#### 2026-11-30 界面补齐 RKP 卡片 + 锁测试去抖

- **关于页新增 RKP 卡片**：显示远端配置组件在不在、协议版本、以及「是否被我们拦截」——
  我们的 hook 只拦 `IKeyMintDevice`，RKP 原样交给真 TEE，这行把这件事讲明白（以前只有
  `rkp` 命令能看，界面没有入口）。
- `core/src/state.rs` 的 `bounded_wait_gives_up_and_keeps_going` 去抖：改成轮询「子进程是否
  真的拿住锁」，最多等 2 秒；环境里没有 `flock` 时跳过而不是假失败（CI 上偶发过一次）。

#### 2026-11-29 WebUI 读不到状态（KernelSU 通道形态）

- **根因**：KernelSU 的 JS 接口是 `exec(cmd, optionsJson, callbackName)` —— `options` 是 JSON
  **字符串**，第三个参数是**全局函数的名字**（Java 侧拼成 `callbackName(code, stdout, stderr)`
  再以 `javascript:` 执行）。旧代码传的是对象 + 函数对象，WebView 做 Java 参数转换时直接抛
  `Java exception was raised during method invocation`，于是每个命令都失败、首屏成了「读不到状态」。
  现在 `webui/src/api.js` 会探测三种已知形态（名字回调 / 位置参数回调 / 单结果对象回调）并把
  命中的那种缓存下来，之后所有命令都走它。
- `tools/webui-boot-check.mjs`（新）：用最小 DOM 影子跑**随包的那份单文件页面**，三种通道形态各
  启动一次，断言首屏有内容、没有落到错误页；已接进 `tools/build.sh`（改 `api.js` 后必须
  `node tools/webui-build.mjs` 重建页面，否则测的是旧页面）。
- 失败文案改成可排查的：`命令没有回 JSON（errno=N · stdout=… · stderr=…）`，首页显示 `读不到状态（E_XXX）：<原因>`。
- 模块目录原来落成 771（管理器若以非 root 进程读 `webroot` 会读不到），`tools/build.sh` 与 `tools/install-device.*` 现在把 `bin/lib/webroot/zygisk` 明确设成 755。
- keybox 换箱等待从 25×1s 收成 20×250ms：hook 的 inotify 回调通常一帧就到，等 25 秒只会把
  写锁和界面一起卡住；5 秒内没回写就回滚并报「hook 没接受这份 keybox」。


#### 2026-11-29 TEE 卡片排查 + 热更新重启修复

* **TEE 卡片为什么是危险**：Duck Detector 里唯一的不一致是 `RKP map[3]=nubia` 与
  `Build.MANUFACTURER_FOR_ATTESTATION=Sony` / `ro.product.manufacturer=Sony` 对不上。
  RKP 的厂商是 TEE 里预置的，用户空间改不了；只能把系统侧三路伪装成同一个值。
* **试过把身份与属性都改成 nubia**：`getprop` 三路一致了，但 Play 从 3/3 掉到只剩 BASIC
  ——`Build.MANUFACTURER_FOR_ATTESTATION` 是 zygote 启动时缓存的静态字段，属性与证词
  一起改会让 GMS 报的指纹和证词互相矛盾。结论：**不为了清一个 review 项牺牲三绿**，
  厂商伪装改成可选：身份里写 `PROP_MANUFACTURER=<厂商>` 才会改
  `ro.product.manufacturer` / `ro.product.vendor.manufacturer` /
  `ro.product.manufacturer_for_attestation`，默认一个字都不动。
* **`Module hash: Unavailable`**：keystore2 报 `Module info not received`
  （`keystore2/src/service.rs:329`），要 KeyMint HAL 3+ 的
  `getSupplementaryAttestationInfo` 才有；我们跟随设备 HAL 报 v2，这一项保持不可用，属于环境。
* **修：库指纹把「四行记录」当 sha 比**：`lib_loaded` 改成四行（sha/len/mtime/ino）之后，
  `inject()` 仍整段读出来和 sha 比，永远不相等 ⇒ 每次 `boot late` 都以为「运行中的库比
  模块库旧」并 `kill -9 keystore2`，重启又要等 init 退避，于是出现
  `inject: E_BAD_STATE: keystore2 未在重载后回来`。现在只比第一行（`lib_recorded_sha`）。
* **热更新重启时序**：`install-device.ps1|.sh` 不再自己 kill keystore2、也不再先跑
  `service.sh`——先 `core boot late`（由核心判断该不该重启并注入，等待上限 20 秒、
  每 200ms 探一次新 pid），注入成功后重启模块管家。实测
  `install: hot swap (keystore2 re-injected by the core, supervisor restarting)`。

#### 2026-11-29 优化批次

* **keybox 链解析按 `<CertificateChain>` 分组**：AOSP / TrickyStore 的测试 keybox 里有两把 key
  （EC 与 RSA 各一条链），以前把四条证书扁平收集成一条，`keybox-verify` 会报「链不连续」、
  `pi` 会把好箱子误判成不能三绿。现在只看签名用的第一条链；链方向也不再假设（有的 keybox
  把根写在最前面）：`linked` 两个方向都认，`ordered` 单独报告「是不是叶 → 根」，
  反序时 `keybox-save` 与 `pi` 都会明确提示（软件 TA 取第一张当叶证书，反序会签出无效链）。
  根 / 叶改成按方向取端点，`root_cn` 不再可能取到中间 CA。
* **体检属性缓存过期时现查并回写**：以前 `props.cache` 超过 15 分钟就每次体检都 fork 一次
  `getprop`，冷启动后 `doctor` 会从 ~55ms 弹回 100–140ms；现在过期就现查一次并回写，
  后续体检继续走缓存。`audit` 的环境自查也改成复用进程内那张属性表（一次 `getprop` 全量
  dump），不再自己 fork。
* **命令延迟（真机 XQ-DQ72 复测）**：`doctor` 50–70ms（冷启一次 ~110ms，等 selftest 缓存重建）、
  `targets` 19ms、`status` 17–60ms、`audit` 55ms、`pi` 34ms。
* **文档路径自检**：新增 `tools/doc-check.mjs`，扫 README 与 `docs/v5/{ARCH,HANDOFF,PI-DEBUG,DUCK-COMPARE}.md`
  反引号里的仓库路径，必须真实存在（历史稿 CHANGELOG / survey / spec 不扫），已接进
  `tools/build.sh` 与 CI；顺手把 ARCH 的构建 / 测试 / 回滚三节整段改成现状。
* **CI 补齐构建闸**：`core + 界面 + 契约` job 现在也跑主机二进制、文档路径、吊销名单与
  健壮性自检；开发分支 `codex/local-unreleased-*` 的 push 也会触发 `v5 checks`
  （`main` 仍是公开更新链 v3.0.7，两边并行）。
* **清理**：删掉 `tests/fixtures/backends/*.awk`（v3 时代的 awk 夹具，v5 已不用）。
* **keybox 从链接导入**：`keybox-import url=<https>` 让模块自己下载再入池（同内容按 sha 去重，
  回包带 `source`），WebUI 的 keybox 页多了一个「从链接导入」。keybox 快到期时不用再手动把
  文件推到设备。
* **导入密钥失败回落真 TEE**：软件 TA 内置的 AOSP kmr-ta 把 PKCS#8 `privateKey` 当裸标量解，
  EC 密钥导入必失败（`Error::Km(-30000)`），路由到模块的 UID 一导入就报错。现在 `importKey`
  在 TA 失败且**没请求证词**时转真 HAL（真 TEE 的 keyblob 之后按 magic 自动走真 HAL），
  请求了证词的仍如实报错，不静默换链。
* **热更后请重启已连着的应用**：热换时 `kill -9 keystore2` 会让「早就建立了 keystore 连接」的
  长驻进程握着死 binder，它们之后所有 keystore 调用都失败（Duck Detector 就是这样误报
  Bootloader 危险：`Cannot connect to Keystore daemon` + `DeadObjectException`）。重启该应用
  即恢复；模块自己的体检/三绿脚本都走新进程，不受影响。

#### 修复

* **全新安装能直接导 keybox**：以前 hook 在「keystore 目录里还没有 keybox」时会直接放弃装载
  （GOT 补丁与 inotify 都不装），于是先装模块、后导 keybox 的路径永远等不到 hook 回写
  `not_after`，`keybox-save` 只会报「未被 hook 接受」。现在无 keybox 时也照常装载，
  等 keybox 落盘再建 TA（日志 `ta created on keybox arrival`）。
* **`ro.build.flavor` 与 `ro.build.type` 对齐**：`type` 伪装成 `user` 之后，出厂的
  `lineage_pdx234-userdebug` 会留下 type drift（Duck Detector 会单独点名）；现在按身份指纹
  合成同构值（`frankel_beta-user`），属性页 17 项变 18 项。
* **模块目录权限**：进程 umask 为 0，`create_dir_all` 会留下 0777（`backups/`、`keyboxes/`），
  `audit` 会把它当成可被其他应用读到的痕迹；现在统一 0700，热更新时也会顺手收紧。

#### 架构（从底层重写）

* **单树单核心**：运行时只剩 `module/` 一棵树，业务全部收进 `bin/keylens-core`（Rust，零依赖，
  musl 静态）。`post-fs-data.sh` / `service.sh` / `webui.sh` 退化成四行到四十几行的壳，
  v3/v4 的两套命令层（`module/lib/*.sh`、`native/automation/{webui,common}.sh`）删除。
* **自动维护（三绿不再需要人管）**：`service.sh` 起一个六小时一轮的管家，跑
  `keybox-prune`（把过期且未生效的箱子挪进 `keyboxes/expired/`，生效那份永不动）+
  `boot late`（重新选箱、必要时重注入）。选箱顺序是「有 Google 根 > 用户选中 > 到期最远」，
  所以只要池里放着一份长期有效的 Google 根 keybox，叶证书到期当天会自动换过去。
  换箱成功后会重启 `com.android.vending` 与 `com.google.android.gms.unstable`，
  让它们丢掉旧链缓存、立刻重新出证（否则三绿要等到下一次装新应用才回来）。
* **到期前主动换箱**：生效那份进入最后 24 小时、池里又有更合适的未过期项时，
  `boot late` 会当场换过去并重启消费者，而不是等它真过期以后才在开机/管家时发现。
  实测日志 `keybox rotate: switched to <name> before expiry`；没有接替者时保持原样并记一条
  `keybox rotate failed`/无动作，体检与 `pi` 仍会提示「池里没有更晚的 Google 根」。
* **三绿就绪自检（`pi`）**：不打开 Play 就能判断「现在能不能出三绿」——生效 keybox 的链是否到
  Google 根、叶证书还剩几天、是否命中吊销名单、软件 TA 是否已接管、名单里有没有 GMS/Vending、
  池里有没有更晚的 Google 根接替。结果是一行 JSON（`ready` / `blockers[]` / `notes[]` / `summary`），
  `verify-device.ps1` 把它作为第 26 项硬断言，WebUI 首页新增「三绿就绪」卡片与一键复检；
  体检也从 21 项扩到 22 项，把「三绿就绪」直接列为一行。`notes` 里还会提醒吊销名单是否
  超过 24 小时没更新（断网设备的常见盲区）。
* **日志收敛**：运行日志与出证审计都只保留尾部（超过 512 KB 截到最近 128 KB，按整行切），
  长期运行不会把 `/data` 慢慢吃掉；`boot late` 每轮顺手检查一次。
* **keybox 文件导入（`keybox-import`）**：`adb push` 一份 XML 到设备后直接
  `keylens-core keybox-import path=/data/local/tmp/x.xml`，不用再把内容转成 base64 塞进界面；
  同一份内容按 sha256 复用池里旧条目，导入即生效（同 `keybox-save` 的选箱/热换语义）。
  `tools/keybox-import.ps1` 把 push → 导入 → 清理 串成一条命令，非 Google 根会打警告。
* **环境隐藏自查**：新增 `audit` 命令，逐项检查模块在磁盘上留下的东西——`/data/adb/keylens`
  整棵树与 `/data/misc/keystore/.kl-*` 是否只有属主可读写、属主是否 root/keystore，
  以及 `getprop` 里有没有能指向本模块的属性。真机上它抓出了两处真实暴露
  （`keyboxes/expired/` 是 0777、锁文件是 0666），都已收敛到 0700/0600。
  `verify-device.ps1` 把它作为一项硬断言。
* **吊销名单自动化**：新增 `keybox-revoke-check`。开机（`boot late`）与六小时管家各跑一次，
  拉 Google 的 <https://android.googleapis.com/attestation/status>（12 小时缓存，断网就用旧名单），
  逐份比对池里 keybox 每张证书的序列号；命中又把这份箱子挪进 `keyboxes/revoked/`，
  正在生效的那份只标记、等下一次选箱换掉。这样「用着用着某天突然不绿」不用人来查——
  只要池里还有别的有效箱子，管家会自己换过去。
* **拦截层加固（崩溃隔离 + HAL 版本门禁）**：`HookedTransact` 整个包在 `try/catch` 里，
  任何异常都回落到真 HAL——hook 跑在 keystore2 进程内，抛出去就是把 keystore 带崩。
  另加版本门禁：按核心从 VINTF 解析出的 `.kl-hal-info`（`attest_version=200` → KeyMint v2），
  只在 v1–v5 接管，超出就整条链路透传并记 `interception disabled`；结论写到
  `.kl-hook-state`，`status.hook{hal_version,supported,present}` 可查，
  `verify-device.ps1` 记为一项（版本未知记 WARN）。
* **健壮性自检（`tools/check-robust.sh`）**：把 targets/identity/keybox/manifest/status/log
  全喂成二进制垃圾、坏 XML、坏 kv、超长行，再对不可写目录跑写命令，断言「退出码 0..3、
  输出是 JSON 信封、stderr 无 panic」；18 项已接进 `tools/build.sh`。核心挂在
  post-fs-data/service 里，输入再烂也不能 panic。
* **命令延迟（真机 XQ-DQ72 实测）**：`doctor` 从 330-430ms 降到约 90-150ms、`status` 从
  60-70ms 降到 25-50ms（首个 `selftest` 调用前）。两处原因：
  - `pi` 的「名单里有没有 GMS/Vending」原来走 `pm list packages -U`（一次 200ms+），
    改成读 `/data/system/packages.list` 全表（`sys::uid_from_packages_list`，进程内缓存），
    读不到才回落 `pm`；
  - `doctor` 里 4-5 次 `find_process()` 各自扫一遍 `/proc`，改成一次建表
    （`sys::proc_table`，`OnceLock` 缓存）。
  另外 `keylens-core … | head` 以前会因为 EPIPE 直接 panic（`failed printing to stdout`），
  输出改走 `write_all` 并吞掉写错误，管道截断时安静退出。
* **RKP 现状诊断（`rkp`）**：`service list` 里有没有 `IRemotelyProvisionedComponent`
  实例、VINTF（含 `manifest/` 碎片）声明的版本与 fqname、以及拦截层是否碰它。答案固定是
  `intercepted: false`——GOT 补丁只处理 `IKeyMintDevice`，RKP 原样透传给真 HAL。
  这条命令不改任何状态，只用来留证「RKP 在跑，但它的信任根在芯片里，帮不上伪装」。
  `verify-device.ps1` 把它作为第 26 项（没有 RKP 的设备记 WARN，不算失败）。
* **备份回环验收（第 28 项）**：`verify-device.ps1` 现在会「备份 → 往 `targets` 里塞一条假包名 →
  恢复 → 要求文件 md5 与备份前逐字节一致 → 删掉临时备份」。这条覆盖的是唯一可能悄悄吃掉用户
  名单的路径（`backup-restore` 会同时重写 targets / identity / 按需重建 `.kl-hal-info`），
  真机上实测 `targets restored byte-identical`。
* **健壮性验收（第 29 项）**：`tools/check-robust.sh` 原样推到设备上跑——把二进制的 targets、
  坏 XML、坏 manifest、坏 kv、二进制日志和不存在的 keybox 全塞进临时 `KEYLENS_MODDIR/HOME/KS`
  里，18 项命令必须回 JSON 信封、退出码 0..3、stderr 里不许出现 `panicked at`。理由很直接：
  这个二进制挂在 `post-fs-data`/`service` 里，panic 一次就是开不了机或注入不回来。
* **更新渠道 / keybox 导入也上真机（第 30、31 项）**：`tools/check-update-channel.sh` 用
  `file://` 造一份更新渠道：版本更高必须 `available:true` 并真的下载到 `update.cache`，
  版本更低必须 `available:false` 且不写缓存；`tools/check-keybox-import.sh` 走一遍
  `keybox-import url=file://…`：沙盒里没有 hook，所以下载成功后必然卡在「hook 接受」并回
  JSON 错误——这正是要验的失败路径（临时下载文件要清掉、坏链接要报「下载失败」、缺参数要报
  `E_USAGE`）。两个脚本都用 `KEYLENS_MODDIR/HOME/KS` 重定向，真机状态零改动。
* **界面全量重写（MD3）**：旧的 v4 界面（`native/webui/`）与其 kv/TSV 兼容层整块删除，换成
  `webui/src/` 下的原生 JS + Material 3 设计令牌（`--md-sys-color-*`、shape、elevation、typescale），
  直接读 core 的 JSON 信封。五个主页面（首页 / 名单 / 身份 / 证据 / 更多）+ 六个二级页，
  keybox 池支持启用、验证、删除、保存、下一份、清理过期、吊销检查；`node tools/webui-build.mjs`
  把 JS/CSS/图标打成单文件 `module/webroot/index.html`（约 92KB，零外部请求），`--check` 供 CI 断言不过期。
  两层闸门：`cargo test` 核对界面 `load()`/`write()` 用到的命令都在注册表、
  `API_EXPECTED == 5`；`node tools/ui-render.mjs` 在影子 DOM 里跑 35 项渲染断言。
* **认证令牌与 AAD 透传**：`kl_km_*` 这层 C ABI 以前把 `authToken`/`timeStampToken` 丢掉、`updateAad`
  恒回 `UNKNOWN_ERROR`。现在 ABI 增加 `KlAuthToken`/`KlTimeStampToken` 扁平结构，`begin`/`update`/`finish`
  原样把令牌带进 TA，`updateAad` 走 `OperationUpdateAad`（TA 侧 `ta/src/lib.rs` 本来就实现了它）；
  `finish` 的 `confirmationToken` 也一并透传。TA 侧的三个字段映射有交叉编译单测
  （`tools/check-km-tests.sh`，缺真机 `libcrypto.so` 时自动跳过）。
* **库文件注入后立即 unlink**：注入器把 `libkeylens.so` 同步到 `/data/misc/keystore/.kl-keylens.so`
  并完成 `dlopen` 之后，立刻删除该文件；keystore2 的映射仍然有效（`/proc/<pid>/maps` 显示
  `… (deleted)`），但目录里不再留可读的 SO 副本。keystore2 每次重启由 watch 触发一次
  `boot late` 重新投放。`status.lib_state` 因此新增 `loaded`（已注入 + 磁盘副本不在），
  `doctor` 的「软件库」按「有磁盘副本则比对内容、没副本则以映射为准」判定。
  真正的零落盘（memfd）被 SELinux 否决，证据与理由见 `docs/v5/ARCH.md` §6「否决记录」。
* **一条契约**：`keylens-core <命令> k=v` 输出单行 JSON（`api=5`），退出码 0/1/2/3 分别表示
  业务失败（看 JSON）/ 运行时错 / 参数错 / 未知或未实现。42 条命令的注册表同时生成契约与文档。
* **路径唯一源**：`schema/paths.json` → `tools/gen.mjs` → Rust 常量与 C 头。`/data/misc/keystore`
  与 `/data/adb/keylens` 下的每个文件、属主、SEAndroid 标签只写一次；写盘统一
  `write_atomic`（chown 在 rename 之前），修掉「先 chown 再 mv 导致 hook 永久回落真 TEE」的老坑。
* **可重入锁**：写命令统一 flock；`KL_LOCK_HELD=1` 让子进程继承，避免自锁。
* **构建单入口**：`tools/build.sh`（WSL）串起 schema 自检 → core（含单测）→ WebUI →
  原生层（有 NDK 就重编，`KL_SKIP_NATIVE=1` 沿用现有产物，`KL_REBUILD_NATIVE=1` 强制重建）→
  组装 → 结构校验 → AArch64 ELF 断言 → 兼容层自检 → ZIP → sha256/update.json。
  本地连跑两遍（其中一遍全量重编原生层）产出的 ZIP sha256 完全一致。
* **设备库补齐**：`tools/pull-device-libs.sh` 一次拉下 `libbinder_ndk.so` 与 `libcrypto.so`，
  `build-native.sh` 自动使用后，`keylens-km-selftest` 不再停留在旧产物——体检里的
  「标识校验」现在跑的是当前 TA 源码编出来的二进制。
* **发布链**：`tools/release.ps1` 把「构建 → 装机重启 → 真机验收」串成一条命令，`-ThreeGreen`
  再接着跑三绿验收；CI 新增 native job，在干净 ubuntu + NDK r27d 上编 TA 静态库 /
  `libkeylens.so` / inject / identity（watch 与 selftest 依赖设备上的库，明确不跑）。
  原生脚本现在认 `ANDROID_NDK_HOME`/`ANDROID_NDK_ROOT`（`setup-ndk` 只导出这两个变量，
  之前脚本只认 `NDK_HOME`，CI 上找不到 NDK），`LIBCLANG_PATH` 探测也改成不依赖 host 上
  恰好有 `llvm-19`；这两处修完，`b719d6e` 的 CI 两个 job（含 native）全绿。
  `tools/install-device.ps1` 默认改为**热更新**：推文件 → 重新 `boot late`（同步库）→
  只重启 keystore2 让它映射新库 → 轮询 `injected`，不整机重启；改 `post-fs-data.sh` /
  `sepolicy.rule` 这类只在开机生效的文件才用 `-Reboot`。
* **遗留树收口**：删除 v3 的 `rust/`（6447 行命令层 + `parity.sh` + golden）与 `webui/`（旧前端）、
  v4 的 `native/automation/`（861+526 行脚本）、`tests/` 下 61 套 v3 shell 套件与配套 node 闸、
  `rust-build.yml` / `identity.yml` 两条 v3 workflow。测试只留 `tests/fixtures/`（真机夹具），
  闸门统一为 `build.sh` 与 CI 的 `build_ci.yml`。
* **否决记录**：试过 `core.sock` 常驻守护（socket + 线程池 + 单行协议，台架验证「走 socket 与就地
  执行逐字节相同」），真机实测无收益——`status` 30–36ms vs 25–44ms、六条命令序列 72–75ms vs
  72–86ms（开销在文件读取和 `selftest` 子进程，不在进程启动），已整棵回退，不留一个 root 属主
  socket 当攻击面。结论记在 `docs/v5/ARCH.md` §6。

#### 修复

* **更新检查**：`update-fetch` 先读 `module.prop` 的 `updateJson` 渠道（KernelSU 官方格式，
  带 `versionCode` 可比大小），拿不到再回落 GitHub Release；返回带
  `available / installed_version / installed_code`，没有新版本时不下载、也不再模糊报错。
  `update-install` 缓存缺失时会自己重下一次。顺手修掉「渠道 JSON 是缩进格式、冒号后带空格
  导致解析不出来」的坑（原先只认紧凑 JSON）。
* 位置参数兼容：`webui.sh target-meta com.foo` 与 `keylens-core target-meta pkg=com.foo` 都认。
* `attest-log` 的包名解析：v4 用 `awk -F'\t'` 读空格分隔的 `packages.list`，包名列恒空；
  v5 按空白切分建立 uid→包名映射。
* 首次刷机注入被 SELinux 拒（`avc: denied { execute } … keystore_data_file`）：补
  `sepolicy.rule`（`allow keystore keystore_data_file file execute`）。
* 名单自愈：`boot late` 的 `targets refresh` 会把已安装的固定目标（GMS/Vending/GSF 等）
  补回名单，避免「名单被覆盖后三绿失效」。
* `status` 补齐界面需要的 `lib_state`/`lib_bytes`/`target_file`/`keybox_file`/`log_file`/
  `props_masking`/`pif`。
* keybox 池选箱优先 Google 根：`apply_selection` 按「有 Google 根 > 用户选中 > 到期最远」
  排序，选完把 `selected` 对齐到实际生效的那份。真机上发现池里的 `059a…xml` 一直是
  Google 根，只是从未被选中——旧结论「三份都没有 Google 根」是错的。
* 过期 keybox 拒绝启用：`keybox-use` 遇到已过期的池项直接报 `E_BAD_STATE`（hook 会把
  `not_after` 补成 now+1h，事后从状态里看不出问题），确需回滚旧链要显式加 `force=1`；
  `keybox-save` 也会对过期叶子给出警告。
* 自带的 X.509 解析（`core/src/x509.rs`，零依赖）：`keybox-verify` 逐张列出证书链、
  判断根是不是 `Key Attestation CA1`、给 `strong_ready`；体检的「keybox 链」不再依赖
  selftest 二进制。
* `tools/install-device.ps1` 装完会真的重启并等设备换过 `boot_id` 再校验 `lib_state`，
  修掉「`adb reboot` 是异步的、拿上一轮 `boot_completed` 直接放行」导致的假重启。
  后来发现 `boot_id` 在一次 adb 重连里也会读到旧值，改为三重硬证据：uptime 归零、
  设备上 `.kl-keylens.so` 与模块库 sha256 相同、`status.injected=true`。
* **认证绑定密钥 fail-closed**：软件 TA 没有生物识别闸门，也校验不了 `authToken` 的 MAC
  （那把密钥只在真 TEE 里）。旧逻辑只把「不带 attestation challenge」的认证密钥转发真 TEE，
  带 challenge 的会走软件路径，等于发一把「带证词却无需认证」的密钥；现在
  `generateKey`/`importKey` 只要见到 `USER_SECURE_ID`/`USER_AUTH_TYPE` 就一律转发真 TEE。
* `targets refresh` 的状态不再伪装成退出码：日志里原来的 `targets refresh rc=2` 看着像出错，
  其实只是「名单没变」；现在输出 `unchanged`/`rewritten`/`no-list`/`no-pm`/`no-match`，
  `targets` 与 `backup-restore` 的 JSON 里也换成 `refresh`/`resolve` 字段。
* 行尾护栏：`.gitattributes` 强制脚本 LF，`tools/build.sh` 的结构校验里拒绝含 CRLF 的
  模块脚本（新克隆 + `core.autocrlf=true` 会把 `.sh` 换成 CRLF，设备上的 sh 直接不认）。
* keybox 池的三处收口：同一份内容重复导入时复用旧条目（原来会新写一份、且因为内容和
  active 相同而删不掉）；`keybox-delete` 只拦「生效的那一条」，旧副本可删；删掉选中项后
  `selected` 对齐到仍在生效的那条。
* 摘要算错：`backend-info` 的 `keybox_hash` 与池里的 `sha` 曾用「文件字节的十六进制」
  冒充 sha256（界面上显示成 `3c3f786d6c207665`，即 `<xml ver`），现在统一走
  `sha256::digest_hex()`。
* **证词的 ROT 跟着 keybox 走**：新增 `core/src/x509.rs` 的 `keybox_rot()` 与 `core/src/rot.rs`，
  从叶证书的 attestation 扩展（`1.3.6.1.4.1.11129.2.1.17`）解出 `verifiedBootKey` /
  `verifiedBootHash` / `deviceLocked` / `verifiedBootState` / osVersion / patchLevel，落到
  `.kl-rot`（keystore 属主 0600）；TA 的 `load_rot()` 优先读它，没有才回落 seed 派生。
  `boot late` 与每次 `keybox-use` 都会重算，换到不带扩展的 keybox 时旧文件会被删掉，
  避免 A 箱的 ROT 挂到 B 箱上。`boot-hash` 的 `source` 现在是 `cache|keybox|seed`，
  `keybox-verify` 多出 `rot_present`/`rot_key`/`rot_hash`/`rot_locked`/`rot_state`。
  实测：真机那份 5841B 的 Google 根 keybox 不带该扩展（`rot_present=false`），
  所以本机仍走显式配置；装上有扩展的 keybox 后 `boot-hash` 会显示 `source=keybox`。

#### 性能

* **体检从 137ms 降到 55ms**（同机 `date +%s%N` 实测、取最快）：属性检查不再每次 fork
  `getprop`——开机/应用/改身份时把「不符项数」写进 `props.cache`，体检读缓存（15 分钟过期，
  改身份或切开关立即作废）；真机厂商名先在 `system`/`vendor`/`product`/`odm`/`system_ext`
  的 `build.prop` 里找，找不到才回落 `getprop`；进程内所有属性查询共用一次全量 dump。
* **目标名单页 82ms → 19ms**：`targets`/`target-meta` 的「包名 → uid」改读
  `/data/system/packages.list`（一次读表），不再为了一页名单 fork `pm list packages -U`。
* **`selftest` 结果缓存**：`keylens-km-selftest` 是子进程（~50ms），体检按
  「boot_id + 二进制/keybox/seed/hal-info/attest-ids/rot 的 inode 与 ctime」做戳，
  输入没变且上次 `ids_match=ok && ids_echo=ok` 就直接复用结果。
* 输出对 `EPIPE` 安静退出（`keylens-core doctor | head` 不再 panic）。

#### 验证

* `cargo test` 60 项（含界面契约对拍：界面 `load()`/`write()` 必须在注册表、`EXPECT_API` 必须等于
  契约 api、keybox ROT 的 DER 解析、update 渠道解析、`packages.list` 与 `getprop` 解析）、
  `tools/ui-render.mjs` 35 个页面渲染用例全过（夹具来自真机 QV7709NLJ7 / XQ-DQ72 / Android 17）。
* `tools/verify-device.ps1` 把真机验收固化成 27 项检查（文件权限、契约 api/命令数、
  status 的注入/看门狗/库一致/名单/keybox、hook 门禁、doctor bad=0、keybox 链、出证日志、
  `keylens-km-selftest` 直连 Google 根 + 标识回显、环境自查、三绿就绪、RKP 现状、shim、
  未知命令退出码），装完必跑；最近一次 `total=27 fail=0 warn=4`（warn 是环境项：keybox 4 天到期、
  旧链、身份与真机不同、zygisk 未运行）。
* 装/发/验脚本不再擅自重启设备：热更新 20 秒没注回就报错退出（不再回落 `adb reboot`），
  `release.ps1` 默认只构建、装机要显式 `-Install`，构建只产 `dist/update.candidate.json`
  （公开发布链仍指 v3.0.7，由维护者决定何时切换）。
* 真机刷入 v5：`core status` 显示已注入、`lib_state=synced`、keybox 选中 Google 根那份
  （`root_cn=Key Attestation CA1`、`strong_ready=true`）、targets 134；`doctor` 21 项
  **bad=0**、warn=4（keybox 6 天后到期、旧链、身份与真机不同、zygisk）。
* 过期 keybox 用例在真机上验证：`keybox-use name=dfe733…xml` 被拒，active 仍是 Google 根那份。
* 界面渲染自检：`tools/ui-dom.mjs`（最小 DOM 影子）+ `tools/ui-render.mjs` 在 Node 里用真机夹具
  把 8 个页面各渲染一遍（home / func / func 子页 / log / settings），断言不抛异常、关键文字出现，
  已接进 `build.sh` 的兼容层自检段。它抓的是「影子 DOM 里 `connectedCallback` 不触发」
  「自定义元素没注册」「`setAttribute` 无条件回调导致递归爆栈」这类只有真机才会暴露的问题。
* 身份目录经代理重拉：`tools/fetch-identity.cjs` 取 Pixel Canary 目录（21 条，全部 `2026-11-05`）
  并重写 `module/identity.prop`（Pixel 10 / frankel）。拉取加了 HTTP/1.1、三次进程级重试、
  安全公告页整轮只拉一次；少于 8 条时直接失败、不覆盖已有目录。
  `identities.json` 现在入库并随包发到 `webroot/`，界面先试远端、再读本地，离线也能选机型
  （此前 `.gitignore` 把它挡在库外，远端 URL 实际 404）。

#### 已知

* TA 的证词 ID 校验从「必须与预置身份一致」改成「回显调用方请求」，修掉 GMS 的
  `CANNOT_ATTEST_IDS`（这是此前只有 BASIC 的根因）；`keylens-km-selftest` 的
  `ids_reject` 随之换成 `ids_echo`（请求的 brand 必须原样写进叶证书），体检第 11 项同步。
* 界面已全量重写为 `webui/`（MD3），直接吃 core 的 JSON 契约；`native/webui/` 与 compat 层删除。
* STRONG 需要一份含 Google 根、且叶子长期有效的 keybox；池里唯一一份 Google 根
  （`059a99e975644ba3.xml`）的叶证书 **2026-12-04 到期**，到期后会自动回落到没有 Google 根
  的那份，三绿会退回 BASIC。
* 三绿以最终构建复验通过（2026-11-28，含「注入后 unlink 库文件」与入口 A 接线的那一版）：
  `Labels: [MEETS_BASIC_INTEGRITY, MEETS_DEVICE_INTEGRITY, MEETS_STRONG_INTEGRITY]`，
  同版 `verify-device.ps1` = `total=25 fail=0 warn=5`。之前只有 BASIC 的根因是 TA 拒绝 ID 证词
  （`CANNOT_ATTEST_IDS`：GMS 按真实机型请求，模块预置的是伪装身份），修法见 `docs/v5/PI-DEBUG.md`；
  验收命令 `node tools/pi-play.mjs`。

---

### 4.0.0 - 未发布

#### 架构

* **从「三家统一控制台」改为自托管软件 KeyMint**：模块把 AOSP `kmr-ta` 嵌进 keystore2，
  目标 UID（含 isolated 90000–99999）的证明走软件 TA，其他调用转发真 TEE；名单、身份、
  keybox、属性、审计、体检全部收进一个 WebUI。

#### 运行诊断与构建

* 主页区分 Keystore 服务未运行、未注入和状态读取失败。读取失败时标记上次记录并提供重试。
* 显式关闭属性伪装后，属性差异不再单独触发状态告警。
* CI 检查 v4 脚本并构建 WebUI。模块打包完成后才替换 ZIP，支持使用 Python 打包。

#### 新增（证词保真批次）

* **keybox 热换与开机选择**：WebUI 成功导入/启用后持久化选择；开机优先采用仍有效的选择，
  过期或文件缺失时回落到池内到期最晚的一份。首次启用被 hook 拒绝时清理候选文件，
  替换失败时还原旧文件；开机和 WebUI 都用临时 inode + rename 发布，避免读取半份 XML。
* **证词记录版本跟随设备**：从 `/vendor/etc/vintf/manifest/*keymint*.xml` 读 KeyMint HAL
  大版本，写进 `.kl-hal-info` 的 `attest_version`；TA 不再固定 v2。读不到就沿用 200。
* **设备标识进证词**：`.kl-attest-ids` 写入 brand/device/product（与 zygisk 伪装的
  `ro.product.*` 同源，取自身份指纹）、manufacturer/model（身份）、serial/IMEI（真机
  bootconfig）。TA 作为 `RetrieveAttestationIds` 提供；请求值与配置不符会被拒，
  未采集到的字段（如本机没有 MEID）保持原来的回显行为。
* **HAL 信息热重载**：inotify 现在同时监听 `.kl-hal-info` / `.kl-attest-ids`，
  身份保存后重建 TA，补丁级别/证词版本/设备标识立即生效，不用重启 keystore2。
  `.kl-status` 增加 `attest_version`，体检据此核对库与文件的版本是否一致。
* **体检从 18 项扩到 21 项**：新增「证词版本」（版本 + 系统补丁）、「设备标识」（项数）、
  「标识校验」（匹配请求通过 + 伪造品牌被拒）、「旧链」（换 keybox 后只有旧出证的应用数，
  点名需要重建密钥的 App）。
* **单一入口补漏**：删掉只存在于 shell 的 `sync` / `excluded`；WebUI 契约闸门新增反向检查，
  `webui.sh` 顶层分派的每条命令都必须写进契约，并带「插入 stray 命令必须红」的变异。
* keybox 池页增加「启用下一份」；README 重写为自托管说明与已知边界。

#### 实测

* 真机（XQ-DQ72 / Android 17）：`.kl-hal-info` = `attest_version=200`，`.kl-attest-ids`
  7 项（含序列号），hook 日志 `attestation v200`；重写 HAL 文件后日志出现
  `ta reload rc=0 ... attest_version=200` / `attest info reloaded`。
* `keylens-km-selftest`：链 5 张、Google 根、`ids_match=ok`、`ids_reject=ok`。
* 体检 21 项 `bad=0`；本地全套自检 + WebUI 闸门全绿。

### 3.0.7 - 2026-11-05

#### 新增

* **体检的 keybox 那一格开始看「有效期」**：以前只查 XML 结构 —— 这台机的 keybox 叶证书
  **2026-11-06 到期**（现量：`warn 证书 2026-11-06 到期（还有 2 天）`），只查结构的话体检照报 ok，
  到期那天 attestation 整个失效却没人预警。现在：已过期 → `bad`（说你早过期了几天）；
  ≤7 天 → `warn`（点出日期与天数）；否则 `ok` 里带上到期日。
  两侧同实现：Rust 自己走 DER（不依赖 openssl，设备上也能算）；shell 回退层在有 openssl 时用 openssl，
  没有就照旧只报结构（回退层本来就是参照实现）。
* 这条与 DuckDetector 那份报告对得上：它报的 TEE `Local chain: Failed` / Bootloader 的
  `Key attestation: Unavailable` 都是"拿不到链"，同一时刻 Play Store 也在 `KeyStoreException -10021` ——
  keybox 到期会让这一类更糟，所以先让体检把它喊出来。

### 3.0.6 - 2026-11-05

#### 修复

* **更新卡每一步都整页重画：屏上闪一下、滚动位置跟着跳**（主人装完 3.0.5 报的第一条）。
  查/下载/安装以前都调 `redraw()`，而它是"清空 #view → 重建"——组件全部重新初始化，
  视觉上闪一帧；页面高度在重建过程中先塌到 0，浏览器顺手把 `scrollTop` 夹一遍。
  现在更新卡照体检那张卡的老办法做**局部 paint**：只重建自己这一块，旁边几颗卡一个节点都不换。
  台架加一条"节点身份"断言（点安装后 `#view` 的第一个子节点还是同一个对象）+ 一条滚动位置断言。
* **界面与命令层版本错位时只说一句「未知命令」**（主人看到的第二条：热推了新界面、模块还是旧版，
  点「安装」得到「未知命令：update-install」）。现在 `call()` 见到「未知命令」就当成**版本错位**：
  挂横幅、停写，并把话说明白——"命令层不认识「update-install」，装一个同版本的模块包就一致了"。
  和 api 不匹配同一条通道，不再是一个看起来像"按钮坏了"的 toast。

> 3.0.5 发出来十分钟后就被这一版取代：它自己的「安装」按钮在"界面新、命令层旧"时会卡住，
> 而刚升级的用户恰好都在这个状态里。

### 3.0.5 - 2026-11-04

#### 新增

* **更新卡：下载完直接给「安装」，更新日志就画在卡里**（主人："下载应直接有安装按钮，最好像 ksu 那样，还有更新日志"）。
  学的是管理器自己的那套：装的动作不自己解压，而是把包递给 `ksud module install <zip>`
  —— 落点是 `modules_update`，**不重启不生效**；这比"直接改 /data/adb/modules"安全得多，
  也是管理器按「更新」时走的同一步。新命令 `update-install` **两侧都实现**（shell + Rust，
  前置拒绝那两句逐字一致，对拍 **276 → 281 项**）；没有 ksud 的 Magisk/APatch 直接说清
  "请用管理器自己的「从本地安装」"，不假装支持。
* **更新日志**：检查更新时 api.github.com 已经带回发布说明（`body`），以前读完就扔；
  现在默认收起、点开按 markdown 子集渲染（标题 / 列表 / 引用 / 粗体 / 行内代码 / 分隔线 / 链接），
  不引第三方解析器、不认 HTML（发布说明当纯文本）。

#### 修复

* **卸载后 `/data/adb/keylens-ab` 会留下来**（现量 2.0 MB）：那是我们部署时为真机 A/B 台子推上去的
  整份模块副本，模块运行时不碰它，但卸载只收 `.kl_*` / `.ts_*` 与几个具名路径 —— 这台机上就会剩
  一堆旧代码。普通用户没有这个目录，可"卸载后 /data/adb 里不该有我们的东西"这条承诺对它同样成立。
  现在 `uninstall.sh` 收掉，`tests/uninstall-scope.sh` 的夹具里加了目录内两个文件。
  （顺带核了同一张表：日志缓冲、env 缓存、伪装开关、boot hash、`.kl_*`/`.ts_*` 前缀、
  `restart.*`、旧版 `taa_resetprop.sh` 全都在射程内；`*.bak` 与后端配置仍按原意一个不碰。）

#### 闸

* 界面台架 **175 → 178 项**：检查 → 说出新版本（号 + 大小）→ 日志默认收起 → 点开断言
  标题与两条列表 → 下载后**直接出现「安装」** → 点安装后状态变「已装好，重启后生效」且不再重复给「安装」。
* `tests/ui-shape.js` 加一条"接上了没有"：更新卡里必须有 `call('update-install')`、
  「安装」那颗、`foldButton('updateOpen')`、`mdLite(`；"WRITE_CMDS 没有界面用不到的条目"
  这条判据补上一种合法用法（`call('<写命令>')` —— 契约闸在 `call()` 里对写命令一视同仁，
  而少数写命令要拿回结果才能决定画什么）。
* 真机现量 `update-install` 的两支前置：没有包 → rc=1 + 「还没有下载好的更新包（先点「下载更新包」）」；
  假 zip → rc=1 并把 **ksud 自己的报错原样转出来**（不吞它的理由）。成功那一支要真装，
  留给下一次「安装」按钮自己走。

#### 变更

* **底栏不再透明**（主人："底栏我不要透明的"）：以前是 86% 的 surface-container 再叠 18px 背景模糊，
  长名单从底下过时能看见行影；现在整颗药丸用实色 token，模糊一并去掉（不透明底上它只剩 GPU 开销）。
  闸跟着改成**反向**钉：底色必须是实色 token、不许再掺 transparent、不许再挂 backdrop-filter。
* **主页四格统计始终同一行**：版本号一长（截图里那串 `v2.2.19.5-yuzu`）就会把第四格「体检」
  挤到第二行。现在每格 `min-width:0` 自己压缩、长值在格内换行，整行不塌。

#### 修复

* **安装成功后把 `update.zip` 删掉**：ksud 已经把它拷进待生效区，留着的 538 KB 是死文件
  （装完界面就把「安装」收了，以后也不会再读）。装**失败**时保留，方便重试。
* **装完之后不再给「再检查一次」**：模块版本要等重启才变，这时再查必然还是"有新版本"，
  用户会以为没装上。重启回来这一页是新的，自然重新查。

* **更新卡上三个看图才发现的缺陷**（台架第一次给这张卡存截图）：① 提示文案里的 `**重启后生效**`
  被当成纯文本，屏上原样印出星号；② 装完之后「检查更新」和「再检查一次」两颗按钮做同一件事；
  ③ 展开更新日志时，正文下面还多出一行原始 `# KeyLens v9.9.9` —— 悬空 `else` 绑到了第二个 `if` 上
  （`if (open) A; if (open && cut) B; else C;`）。修完给预览行加了 `.md-preview` 标记，
  台架补成"收起=1 行预览 / 展开=0 行预览"两条断言（原来只断言"md 在、li≥2"，看不见多出来的那一行）。
* **下载更新包加重试**：这台机到 github 的直连会抖（同一晚裸 curl 5 次里 2 次 `Failed to connect … 443`），
  原来一次失败就报「下载失败」。现在两侧都带 `--retry 2 --retry-connrefused --retry-delay 2`
  （shell 与 Rust 必须同参，否则两层在这一支分叉）。
* **发布说明的截断从 1200 字提到 6000**：3.0.5 自己的说明就 1.5 KB，1200 会把正文从中间切掉；
  真到 6000 以上会在末尾补一句"只显示前 6000 字"。

### 3.0.4 - 2026-11-04

#### 修复

* **Rust 侧 4 处"赋了值但没读"的原始初始化**（`read_cmds.rs:597/5356/5357/5770`）：
  四个 `let mut x = String::new();` 后面每条路径都会重新赋值，编译期 4 条告警、读代码时多一层
  "这个空串什么时候用的"的误判。改成延迟初始化 `let x;`，编译 **0 warning**，行为不变
  （77 单测 + 对拍 276 + 55 套全绿）。顺带按"能否说出它现在被谁用"把整库量了一遍，
  读数在 `docs/HANDOFF.md` §5.38：没有别的多余文件 —— 唯一"只为历史保留"的是 `tools/mwc-build/`
  （上一代产物的生成器，许可说明要跟着它一起删，暂留）。
* **命令层的回退实现（shell）在这台机上把名单读成「0 条 · 退码 0」**，而同一命令的 Rust 层读 **131 条**：
  参照 awk 自阶段 5 起不随模块发布（docs/AWK-REMOVAL.md 计划第 2 步"运行期必须显式失败"那半从来没写），
  而每个调用点都挂 `2>/dev/null`、`webui.sh` 的分派又不看命令退码 —— 三层叠起来，"读不到"就变成了
  "名单是空的而且成功了"。界面因此能把 129 条画成空名单，而「加入一个应用」会**拿这份空当基线重写文件**
  （一次点击把 129 条变成 1 条）。现在：`kl_ref_ok` / `target_count` 两颗公共件，
  `current_target_apps` 三条后端分支各自 `|| return 2`（以前是 `|| return 0`），
  `add_target_apps` / `remove_target_apps` / `build_app_list` / `sync_omk_injector` / `omk_write_list`
  一律"基线带着退码一起拿，拿不到就不写"，分派末尾 `exit "$_rc"` 把退码带出去，
  `cmd_target_meta`、`backend-info` 的 `target_entries`、体检「名单」那一格都不再把失败折成空/0。
  默认仍是 Rust 接管，所以**屏上今天没有可见变化**；可见的是"万一哪天回退层顶上"时它说的是
  「回退实现缺少参照脚本：omk_list.awk —— 这一版的正式实现是 bin/keylens，请重装完整包」，
  而不是一个谎。对拍 276 项为什么一路绿：它把 `KL_PATCH` 指向 `tests/fixtures/backends/`（awk 齐全），
  那台子本身是消音器 —— 补的闸见下面那条第 54 套。
* **台架自己的体检假数据在说谎**：demo 的 `doctor` 给 7 行却报 `checks=11 / bad=1` ——
  汇总句写「有问题 1」而屏上一行红的都没有；真机现量是 **12 行、全 ok、bad=0**。
  现在行与计数由同一份 rows 算出来，台架那条也从"至少 6 行"改成钉死 12 行、warn 只有「名单」、
  红行 0、汇总句的数必须与行数对得上（读数：`共 12 项 · 有问题 0 · 注意 1 · 跳过 0`）。
  顺带把体检文案里那句"在「自动同步」页点「立即同步一次」"改口 —— 那一页已经并进名单页了。
* **每一条提示在屏上都是 `[object Object]`**（v3.0.0 起四个发布版全中，界面里只有一处 snackbar 调用）：
  `app.js` 写的是 `snack.show({ message: 文本, timeout: 2600 })`，而 md-snackbar 的 `show` 是
  **位置参数** `show(message, actionLabel, duration)` —— 整个对象被当成 message 落进 `message` 属性，
  于是「已加入 / 已移出 / 已保存 / 命令失败」每一句都渲染成 `[object Object]`，`timeout` 那半也没进
  属性（永远用组件默认的停留时间）。主人反复说"不够直观"，这一条是字面意义上的看不见。
  台架为什么一路绿：它只有一条 snackbar 断言，而且是**反向**的（"点禁用按钮不该冒出『已写入并复核』"），
  读数用的 `textContent` / `s.message` 在这个组件上**恒空** —— 空仪器配反向断言，永远绿。
  现在改成 `show(文本, undefined, 毫秒)`，并补一条**正对照**：点「立即同步一次」之后 `message` 属性
  和影子 DOM 里 `.message` 的**文字**都得是那句提示。变异自证：退回对象写法 ⇒ 这条红、读数正是
  `[object Object]`，而那条反向断言**照样绿** —— 它四天没响的原因就在这里。
* **「立即同步一次」以前只回一句"已请求同步"**：命令层两侧都带 `count`（同步**之后**的目标文件行数），
  做完了却说"请求了"。现在那句是「已同步：名单现在 N 条」；`write()` 的提示语因此支持函数
  （跑完拿到 kv 再决定说什么）。顺带发现台架的 demo **根本没实现 `sync`**（点下去回"未知命令"、
  界面只能看到一条"命令失败"），一并补上。
* **Tricky 的「自动 →」证书模式按钮在发布包里是死的**（`set-mode`）：界面把「包名 模式」当成
  **一个**参数发（`webui.sh` 的分派臂按第一个空格拆），接管点原样转发；而 Rust 只认**两个** argv
  （`args.get(3)`）。于是二进制接管时包名里带着空格，包名校验当场拒绝，怎么点都改不了模式，
  只回一句"不是合法的目标条目：com.android.vending leaf"。只有强制 `KL_USE_RUST=0` 才活。
  对拍为什么照绿了这么久：它的台子按两个 argv 调，还直接调 `cmd_set_mode` 函数、绕过分派臂 ——
  两边互相自证。现在台子改成 sed 抽出**分派臂本身**来跑，调用形状改成界面真发的那样，
  另加一条数 argv 的接管点断言（`argc` 必须是 2）。变异自证：Rust 退回只认两个 argv ⇒ 红 5 条。
* **「已排除」的已装宇宙从 `-3` 改成全量**：名单页刚加了「系统应用」档，用户就会去移系统包，
  而排除表按 `-3` 取已装 ⇒ 移出的系统包在这档里**永远不出现**、计数也不涨（想加回来只能靠搜索）。
  同步的"新装"口径仍按 `-3`，两件事不是一回事。这台机现量 `excluded` = 0 条 ⇒ 今天没有可见变化。
* **体检「目标文件 不存在」的下一步指错了页**：让人"在名单页点「立即同步」"，而那颗按钮在
  「自动同步」页 —— 改成「自动同步」页的「立即同步一次」（两侧一起改口）。
* **属性页那句「下面『立即应用一次』不依赖它」是假的**：命令层第一行就查开关文件，关着直接拒。
  而且 `status` 没读到时「开启开机写入」那颗是隐藏的，用户被指去一条本页没有的路 —— 现在那句改成
  真话，并在读不到方向时给**两颗明写**的按钮（开启 / 关闭），既不猜也不堵死。
* **没有 resetprop 的机器上「立即应用一次」点一万次也只回"未找到 resetprop 命令"**：`env` 早就
  上报了 `resetprop 1|0`，界面从不读。现在 `=0` 时禁用那颗并写明原因（`env` 那次没读到则不降级）。
* **没探测到后端时「后端配置」是整页空白**（不是空态文案，看着像界面坏了）：补一行说清是
  三家都不在/被禁用，还是 backend-info 那次没读到。
* **OMK 的 `verified_boot_state` 由自由文本框改成开关**：命令层只收 true/false，填 `green`、
  `verified` 甚至想留空"取消"都会被打回，而同段隔壁的 `device_locked` 本来就是开关。
* **非默认 TEESim profile 的表单不再把"未知"画成确定值**：模式下拉缺值时以前落到**第一项**（"补丁"）、
  开关画成"关" —— 用户会照着这两个"现状"做决定。现在标签写「· 当前值未知」，下拉插一颗**不可选**
  的占位（选中它 = 留空 = 不改这一项），开关仍可拨（它表达"要改成什么"，不是"现在是什么"）。
* **图标冷路的 60 上限放开到 120（与界面一批要的量对齐）**：界面一次问 120 个包名/图标，
  冷路只补 60 个，差额被**静默丢掉** —— 真机现量"要 120 个只回 65 行"，剩下那几十行在界面上
  永远是首字块 + 包名。这轮新开的「系统应用」档（本机 235 条，多数没有启动器入口）把这条从
  边界踩成日常。代价现量：同一次 `app_process` 里 60 个 2619ms / 120 个 3749ms / 200 个 5709ms
  （约 1.7s 是 ART 启动的固定成本，每包约 19ms），图标是后台补的、不挡首屏，所以取 120 而不是
  循环补到完。真机重测：两侧都回 **120 行且逐字节相同**（`1f374525…`），shell 3844ms / Rust 3435ms。
* **TEESim 的名单/keybox 假成功**：选中非默认 profile 时，名单的加/减写的仍是
  `profiles.default.apps`，keybox 页也已经说了"它的 keybox 是另一个文件"，按钮却照样回
  「已替换 keybox」。现在名单页明说写的是哪一份（选中别的 profile 时点名它），keybox 页在那种
  状态下**不给**那颗按钮，并写清"不是坏了，是这条路还没有"。逐 profile 的写入是功能，没在这轮做。
* **体检里的「启动哈希」改成按三态取生效值**（细节与现量见 `docs/HANDOFF.md` §5.17）：Rust 那半
  直接读 `keylens.boot_hash` 文件，而 auto 档（**3.0.3 起的默认**）那个文件本来就不存在 ——
  于是伪装一切正常也被报成「跳过：没有配置 vbmeta digest」；选了「不写」的（文件里是哨兵 `off`）
  更报成红色「配置的哈希格式不对」并让你重填刚清掉的那串。shell 回退层这两格是对的，所以这是
  **界面（读 Rust）与回退层各说一套**，真机 A/B 里 `doctor` 一条红（只读 17 条 → 16/17）。
  现在两侧同一套状态映射：`off`→skip「已设为不写 vbmeta digest」，`invalid`→skip「配置值不是
  十六进制，这一项没生效」，auto 取不到值→skip「自动档但后端没给出值」，auto 有值→ok/warn
  「自动取到的值与当前值一致/不一致」，manual 沿用原文；两侧都到不了的那个 bad 分支删掉。
* 界面台架的体检假数据跟 `?bh=` 联动，这一格从此能画全六态（原来只画得出"填了/没填"）。
* **`rust/build-release.sh` 会"成功"而不编译**（构建脚本自己的洞）：它用 `env "CARGO_TARGET_…_RUSTFLAGS=…" cargo …`，
  而这台 Windows 机上 `~/.local/bin/env`（uv 装的那个）**排在 PATH 前面**、只改 PATH 不执行参数 ——
  于是 `env … cargo …` 原地退 0、零输出，脚本"全部通过"，产物还是上一轮的旧二进制。我这轮就是拿这个
  旧二进制去查"撤掉的三条属性还在不在"，grep 到才撞破：**退码 0 与"没打印"可以同时成立，而装机用的
  是它的产物**。改法两条：① 不再走 `env`，用 `export "CARGO_TARGET_${upper}_RUSTFLAGS=$FLAGS"`；
  ② 末尾加一条**"产物不许比源码旧"**的自证（与 `parity.sh` 开头那条同款），把"看着成功其实没编"变成红的。
  变异自证：把守卫体抽出来跑（`die` 必须在同一进程里定义，否则它会"没找到命令"继续往下 ⇒ 假过），
  产物 touch 到 2020 年 ⇒ `✗ … 比源码旧 … 这一轮没有真编译`、退码非 0；产物刚 touch ⇒ 退 0。
  另记：Windows 侧的 nightly 被一次中断的 rustup 安装毁了（`missing manifest`），重装后仍需
  `rustup +nightly component add rust-src` + 两个 musl target；且 Windows 上链接 build-script 要 MSVC
  `link.exe`，这台机真正的发布构建环境是 **WSL Debian**（本轮产物就是在那儿出的）。另外 cargo 会读
  Windows 系统代理（127.0.0.1:7890 现在拒连），Windows 侧那次在"Updating crates.io index"上重试到超时，
  加 `--config 'http.proxy=""'` 才直连过去（只在这一条命令上给，没落配置文件）；WSL 侧不受影响。

#### 新增

* **名单能全选 / 反选 / 全不选了**（搜索框下面一行，只出现在非「名单」档）：作用范围是
  **这一屏画出来的行**（含搜索过滤与「继续显示」放出来的那些），不是整个档位 —— 人只能对
  看得见的东西负责。三个动作都走既有的 `restore-apps` / `remove-apps`（逗号分隔），
  没有新增写入口；反选是"先移后加"（顺序反了会把刚加的又删掉）。
  这一行按三个数画（本机现量：已装 **129 条全在** 131 条名单里 —— 上一版在这种形状下给出三颗
  按钮，「全选」点不动，而**「反选」和「全不选」是同一件事，两者一弹就抹掉 129 条**）：
  ① 这一侧没东西可动 ⇒ 那颗**不画**（「反选」因此只在混着的时候出现，不留一排点不动的字）；
  ② 会把**名单清空**的那一下 ⇒ 留着但**置灰** + 一句话点名原因（命令层本来就拒绝清空）；
  ③ 一次动**多于一条** ⇒ 要第二下：字上写清条数（「全不选（129 条）」），第一点换成
  「再点确认（129 条）」且一个字都不写，4 秒内没有第二下自动收回。只动一条的不拦 ——
  那和点那一行是同一件事。确认状态按**完整参数签名**记：搜索一改或点了「继续显示」，
  画出来的行换了，之前按住的那一下就不算数。
  「名单」档不出现这一行：那里本来就全选，反选等于清空。
* **名单屏照成熟模板重做「明了」**（主人："应用列表还是不太行，不够明了…建议你自己找些模板学习"）：
  先调研（本机 Tricky-Addon 与 TEESimulator 的 webroot；业界 M3 lists/selection、NN/g 吸顶头与
  筛选器分类、Vaadin Grid、LSPosed Module Scope），两路收敛到三条，逐条落地：
  - **吸顶层**：芯片 + 搜索 + 计数一起吸在顶栏下面（129 行往下滚二十行就够不着搜索框）。
    坑：`position:sticky` 装进 md-card 里等于没装 —— 组件影子层为圆角自己裁边，滚 1600px 后
    搜索框量到 `y=-1456`；卡本身是透明底，于是把吸顶层挪到卡**外面**做兄弟，视觉零差别。
  - **每一档一句话**（`VIEW_NOTE`）+ 用词去行话：「未纳入 → 待加入」「排除 → 移出过」。
  - **搜索没命中 ≠ 这一档是空的**：改说「没有匹配「词」的条目」，并给一颗真点得动的「清除筛选」。
  - **行的身份标记**：名单档每行补「系统应用 / 本机查不到 / 按 UID 的条目」。判据要 `apps` 与
    `apps system` **两份都读到**才算 —— 把"没读到"说成"没装"是假消息。真有查不到的条目时
    列表上面一句话点名 + 一颗「清出这 N 条」（走既有 `remove-apps`，两段式确认）。标记同时落
    `data-flag` 属性：图标到货时 `swapIcons` 会原位重写行文字，不从属性读回来就被抹掉。
  - **顺手抓到两个真 bug**：① 「计数为 0 的档不占位」以前按**末位字符**判（`slice(-1) !== '0'`），
    于是「待加入 250」「移出过 10」整颗消失、切档切不过去 —— 改成解析末尾数值，两头各钉一条；
    ② 芯片「系统 …」以前常驻（点开才取数），现在进名单页就**后台**预取，判据换成
    "永远不许出现省略号"（要么带数字，要么明写读不到）。
* **功能按任务流重新分工**（主人："各种功能的排序和整合分工也继续全量优化"）：
  「自动同步」那一页整页只有两颗按钮、改的又正是这份名单 ⇒ **并进「目标名单」**（菜单 5 条变 4 条，
  同任务的状态与操作同屏）；「运行体检」从设置页挪到**主页**（先总览 → 再过滤 → 再细节）；
  「备份与回滚」从设置页挪到**后端配置**（它撤的就是那一页写的文件）；菜单顺序改成
  名单 → 后端配置 → 属性伪装 → keybox（破坏性/低频沉底）；菜单里名单那行摘要加「待加入 N」，
  算法与名单页的同一档共用 `pendingCount()`。设置页从此只管界面自己的事：外观、界面自检、版本与更新。
* **长列表的收起做成一颗机制**（主人："像这种长列表可以做个收起按钮"）：`foldButton` 一处实现、
  三处用 —— 属性对照表（原有，迁过来）、体检结果（默认收起，只留不正常那几行；全正常就一行不留）、
  名单那一屏的列表（默认展开，收起时一行都不建）。两条规矩：
  ① **收起 = 不建行**，不是 `display:none`：名单屏收起后页面高度 19370px → 824px，
  图标那一批命令也不发 —— 省的是构建与命令，不只是滚动距离；
  ② 按钮放进**吸顶那一行**和计数并排（第一版放在列表上面，列表一长就被吸顶层挡住、
  台架当场打不中它）：滚到哪儿都点得到。
* **「继续显示」点开的进度不再被抹掉**（被上面那颗按钮撞出来的老洞）：进度以前存在
  `listSection` 的闭包变量里，于是任何一次整页重画 —— 写入后的 reload、切页回来、这次的
  展开/收起 —— 都会把 250 行悄悄变回 200，用户刚点开的那 50 行无声消失。现在存 `S.shownLimit`，
  只有切档才归零（换了一批内容，从头画起是对的）。
* **体检并进主页那张大卡片**（主人："体检可以直接放在主页的大卡片上"）：统计行从三格变四格，
  第四格就是结论（未跑 / N 项有问题 / N 项注意 / N 项都过），按钮与 12 行结果跟在统计下面
  同一张卡里展开；单独的体检卡删掉，主页从此只有两张卡。骨架屏跟着加第四格（否则骨架→真页会长高）。
  两处读数必须同源：那一格是建卡时算的、结果是 `paint()` 改的，所以把那一格交给
  `doctorBlock(doctorCell)` 持有、跑完一起改写 —— 否则会出现"下面 12 行出来了、上面还写未跑"。
* **两处"一弹就没了一份配置"的删除改成两段式**：「删除 · <profile>」（`teesim-profile-del`）
  和「删除这一段」（`tricky-drop-patch`）以前第一下就发命令。确认做在按钮自己身上
  （`dangerButton`，字换成「再点确认 · …」），不用 `confirm()` —— WebView 里它可能被静默忽略；
  与「备份与回滚」那颗同形。批量那三个没共用这颗：它们要把条数写进字里、还要按签名作废。
* **「版本与更新」（只查、只下载，不装）**：设置页多一张卡 —— 当前版本、一颗「检查更新」，
  有新版就说出版本号与大小；点「下载更新包」把 zip 下到模块目录的 `update.zip`，并告诉你
  「在管理器里用『从本地安装』选它」。**装这一步没做**：一个按钮就把模块换掉太危险，留给管理器。
  手机实测：`api.github.com` / `github.com` 通、`raw.githubusercontent.com` **不通**，
  所以版本走 API（CORS 是 `*`）、包走 release 资产；查不到时明说"连不上 GitHub"，不假装已是最新。
  命令层多一条 `update-fetch <地址|路径>`（第 41 条）：下完先落 `.tmp`，校验 zip 魔数与长度
  才改名 —— 半截文件不许冒充 `update.zip`；非 zip 直接拒且不留残骸。
* **体检多一行「名单共用」**（第 12 行）：还有别的东西在写同一份 target 文件时 warn 并点名
  （Tricky-Addon 的自动更新 / TSupport-A 的自动同步，含它留下的
  `/storage/emulated/0/stop-tspa-auto-target` 标记）。只报告、不替人做决定。
* **名单走 KernelSU 的原生快路（照 Tricky-Addon 的做法）**：manager 的 WebView 里有
  `ksu.listPackages` / `ksu.getPackagesInfo`（一次拿到包名 + 显示名 + 是不是系统应用）和
  `ksu://icon/<包名>`（512px PNG，由 `<img loading=lazy>` 按滚动逐个拉）。有它们就不再为
  名单和图标跑 root 命令 —— 本机现量：命令路径 `apps` 99ms + `apps system` 138ms、
  图标一批 120 个 **1823ms**（而且首屏要等它）；原生是一帧里就有名字，图标谁滚到谁拉。
  只剩一条命令 `apps launchable`（141ms，平台自己的"这是个应用"判据，原生面板给不了）。
  没有这些接口的环境（Magisk / APatch / 旧 KSU）**原样走命令层**，所以命令层与对拍一个字没动。
  注：manager v3.3.1 只有顶层 `ksu.listPackages`（`ksu.pm()` 是之后才加的），两条都认。
* **名单的行照 Tricky-Addon 重做**：整行就是那个开关 —— 点一下加入、再点移出，行尾一枚复选框
  显示勾选态；「已装 / 系统」这两档里**已选的排最前**（再按显示名），并且只在"这一屏混着有选有没选"
  时给已选行着色（本机已装 129 条全在名单里，整屏铺同色反而把对比度拉平）。
  行尾那枚 ± 小按钮退役：它只管一半，切档时语义还会变。
* **属性固定表没有加班**（撤掉了本轮一度装机验过的三条）：对着 Tricky-Addon 那项目量到三条"镜像键"
  （`vendor.boot.vbmeta.device_state=locked`、`vendor.boot.verifiedbootstate=green`、`sys.oem_unlock_allowed=0`），
  加进去后真机现量 `props-apply` → `applied=1 / mismatch=0`、全表 **53 → 56 行全 ok**。随后直接读
  DuckDetector 的源码，把它们**又撤了**（`docs/HANDOFF.md` §5.24）：它的属性扫描按**名字白名单**取键，
  这三条既不在读取集也不在计分集，"这台机镜像族缺失"是我脑补的 tell，不是它测的东西。同一次阅读
  还否掉了另一句猜测 —— 他那张 Duck 截图里的 Danger 是「Attested hash vs vbmeta digest — Digest missing」
  （`ro.boot.vbmeta.digest` 为空），而 `/proc/bootconfig` 里那条 `androidboot.verifiedbootstate = "orange"`
  根本没进它的判定（同页明写「Raw boot params — Unavailable」）：**3.0.3 的自动 digest 才是对症的那件事，
  继续加属性不是。** 固定表回到 15 条；机上那三条已 `resetprop -d` 删净（现量三条读回空）。
  同样**有意没照抄**的还有 5 条：`ro.boot.vbmeta.size`（TA 硬编码 4096，我们量不到真实分区大小）、
  `avb_version` / `invalidate_on_error`（设备相关）、`hash_alg`（要按生效摘要长度推：64 位=sha256、
  128 位=sha512，不能当常量）、MIUI/Realme 那几个只有对应厂商机才存在的键
  （进固定表等于在 Sony 上凭空造出 realme 的键，那才是新的 tell）。
* **修掉一个我自己上一步改出来的洞**：界面一次问 200 个图标/名字，而命令层一批只答 120，
  `askedIcons` 又在发出请求前就给整串包名置了位 —— 于是第 121 行往后**既没被问、又被标成"问过了"**，
  那一屏永远只有首字块 + 包名（只有重进名单页才清）。现在按 `ICON_BATCH = 120` 分批问，
  只标记真发出去的那批，前一批落定接着问剩下的；首屏只等一批，其余原位补。
  装机实测尾巴那 115 行：修之前一个都问不到，修之后 **115 行全回来**（68 个系统真给了名字，
  其余只能显示包名），4033ms。
* **名单这一屏按人的找法重做**（`docs/HANDOFF.md` §5.21）。这台机现量：「系统应用」那一档
  235 行里按平台自己的启动器判据**只有 17 行是应用**，其余 218 行是覆盖层/服务/资源包；
  81 条系统里就没给名字；相机排在第 201 行、浏览器第 213 行。改了三件事：
  ① 命令层 `apps` 加一档 `launchable`（`MAIN`/`LAUNCHER` 查询，53–80ms，比取全量列表还便宜），
  系统档默认只列那 17 条，其余收成一句「另有 218 条系统组件 · 点开才列」（点得开，
  要 spoof 蓝牙/框架的人找得到；判据没取到时不筛，宁可长也不藏）；
  ② 列表按**显示名**排（名字还没到货的行按包名参与；到货只改文字不重排，免得手指底下跳）；
  ③ 非名单档里已在目标文件的行加一枚「已纳入」角标 —— 以前只有行尾小图标不同，
  正是"哪些选了哪些没选都不明了"。
  同一批读数下，相机 / 浏览器 / 短信 从 201 / 213 / 84 行变成 13 / 5 / 2 行。
* **系统应用可以在界面里勾了**。名单的数据源一直是 `pm list packages -3`（只列第三方），
  所以系统包在界面上**连一行都没有**，也就没有「加入」按钮 —— 只有命令行 `restore-apps <包名>`
  能加（它只校验包名形态，不校验是不是第三方）。现在 `apps` 多了两档参数（`system` / `all`），
  名单页多一枚「系统应用」芯片，**点开才去读**（那一档要跑两次 `pm`：本机现量 56ms + 62ms，
  不该让默认的「名单/已装」替它付）。这台机现量：第三方 129 · 系统 235 · 全部 364。
  同步的自动加入**仍按 `-3`** —— 不会把 235 个系统包砸进名单，差分语义一个字没动；
  手动加进去的系统包也不会被下一轮同步删掉（删除集是 `gone = was − inst`，两边都不含它）。
* **名单跨过 200 行不再只能靠搜索框碰运气**：以前截断只留一句「只画前 200 条」，余下的
  在界面上摸不到。现在给一颗「继续显示余下 N 条」，点一次多画一档，画全后自己退场。
  200 这个上限本身留着（首屏 43ms / 脚本 15ms 是靠它守着的）。

#### 修复

* **每点一下都被踢回页首**（主人："每次都会直接回顶部"）：整页重建时 `page` 先被清空、
  高度瞬间塌到 0，浏览器顺手把 `scrollTop` 夹成 0 —— 名单里点一行、属性表展开/收起、
  写完一项回来，全都会跳回顶部。现在收在 `draw()` 一处：**同页重画保滚动位置**
  （两帧后放回去，等 MD 组件升级完高度才定），**换页与切档才回页首**（切档显式置
  `S.jumpTop`；芯片只认真指针事件，台架也拿真指针点）。属性表那颗折叠按钮里单独写的
  滚动补偿随之删掉 —— 一份逻辑只留一处。
  台架两条：名单里点一行后 900 → 900；切档（名单→已装）回到 0。
* **属性页那 53 行默认收起**：一致的行（本机 49 条）以前逐行铺满一屏，把真正要看的
  十几行淹掉。现在默认只画**不是「一致」的**（不符 / 读不到 / 本机无），列表上面一颗
  「展开其余 49 行（全部一致）」；点开是全表 53 行，按钮变成「收起 49 行一致的」。
  按钮放在列表**上面**：真机上一旦"不符"有十几行，压在列表底下要先滚到底才找得到。
  台架三条：收起时 13 行（台架数据 9 不符 + 4 本机无）+ 按钮文案；展开后 53 行一行不少；展开时那颗按钮原地不动（内容只在它下面长）。
* **名单页筛选行把第五颗芯片切在边上**（「系统应用」画成"系统应"半截）：417px 视口现量五颗标签
  总宽 **505 > 容器 460**。横滑本身是合法模式，"切半颗又没有任何提示"不是。三处一起收：
  ① 标签缩短（`已排除`→`排除`、`系统应用`→`系统`）；② 计数为 0 的档不再占位（这台机常年
  「未纳入 0」「已排除 0」，两颗空档挤掉了真正要点的那颗），**但当前选中的那一档即使为 0 也留着**
  —— 不然切进去芯片自己消失，看着像坏了；③ 真溢出时补一道 sticky 右渐隐，让人看出后面还有。
  现量改后 460/460、溢出 0、没有切边。
* **「已纳入」角标只在"这一屏混着"时出现**：本机「已装」129 条**全部**在名单里，逐行都挂一枚
  「已纳入」等于 129 行噪音（每行还多占一行高），而行尾那个"−"本来就说清了。
  现在按 `shown` 算一次：有在名单里的、也有不在的，才画角标；整屏都在（或都不在）就不画。
  台架补了一条正对照 —— 注入"全在名单里"的真机形状，角标必须 0 枚（变异：去掉判据 ⇒ 红 2 枚）。
* 名单/已装/系统应用里**已经在名单中的那一行**，按钮以前按"你在哪一档"决定，于是显示「加入」
  而点下去什么也没改（写命令自己判重，只回一句"已加入"）。现在按"它是否在名单里"决定。
* Rust 侧同步用的"已装"集合原来是命令层那条管道的第二份手抄（多一步 `\r` 裁剪，与 shell
  那条 sed 并不逐字节相同），并成同一份 `pkg_names`。

#### 测试

* 对拍 **247 → 261 项**：补体检「启动哈希」7 格 × 两侧，每格各比一次**期望文本**（旧台子的 fixture
  里这四格候选数=0，两侧一起报 skip 也照绿）。变异自证：Rust 退回旧口径 ⇒ 恰好红 4 条；
  shell 退回旧文案 ⇒ 红 5 条并带动"11 项逐行一致"一起响。对拍下限 247 → 261。
* 对拍 **261 → 266 项**：`apps` 三档（默认 / system / all）各钉两侧期望文本。先把台架的 `cmd`
  桩改成认 `-3` 参数 —— 不认参数的话 system 档算成"全量减全量=空"，两侧一起空照样绿。
  变异自证：Rust 的 system 档改成原样返回全量 ⇒ 红 1 条。
* 对拍 **266 → 269 项**：`set-mode` 的台子改走**分派臂**并按界面形状调用（+1），
  「已排除」移出系统包的正对照两侧各一条（+2）。变异自证：Rust 退回只认两个 argv ⇒ 红 5 条；
  `excluded` 退回 `-3` ⇒ 恰好红那一条。
* 界面台架 **102 → 116 条断言**：「系统应用」芯片（未读时写"…"、读后数与行数一致、
  已在名单的那行画「移出」其余画「加入」）+ 250 条那一档的截断与「继续显示」（点前 200 行、
  点后 250 行、那颗**屏上真看不见**）+ 审计那批的六条（没后端时空态、`resetprop=0` 时按钮禁用
  且**真点不动**、`verified_boot_state` 是开关、选中非默认 profile 时名单页点名、keybox 不给按钮、
  缺值画「当前值未知」）。台架自己的四个坑现形：`md-chip`/`md-button` 只认真指针事件
  （`element.click()` 不切视图）；筛选行是横滑的，第五颗得先 `scrollIntoView` 才点得到；
  OMK 的表单在折叠里，断言前要先点开；**只读 `hidden`/`disabled` 属性等于没验** ——
  `md-button` 自带的 `display:flex` 盖掉了 `[hidden]{display:none}`，那颗"退场"的按钮其实
  还占着 48px 在屏上（改成量 `offsetParent` 与真实高度才现形，顺手把产品修了）。
* 对拍 **269 → 273 项**：`apps` 再加一档 `launchable`（两侧各一条期望文本）。桩现在认
  `query-activities`，并按真实形状输出「包名/组件」（没有 `package:` 前缀）—— 不认参数的桩
  会让新档退回默认列表，两侧"一起错"照样绿（装机时就这么骗过我一次：两侧都返回 129 条第三方，
  看着像"相同"，其实是两侧都不认识那个参数）。
* 对拍 **271 → 276 项**：`update-fetch`（本地包那一支；网络那一支不在对拍里）—— 输出、
  落盘字节、非 zip 拒绝（两侧同退码 1）、失败后不留 `update.zip`。台架 **136 → 138**：
  版本卡"点检查 → 说出版本号与大小 → 点下载 → 变「已下载」并说清包在哪、怎么装"。
* **`tests/shell-style.sh` 把 case 的 `/*)` 当成 C 风格注释**：给 `update-fetch` 写绝对路径
  那一支时，`/*)` 单独一行正好撞上那道闸的正则（它本意抓 `/* … */` 说明）。放行 `/*)`、
  真注释照样报（变异验过：加一行 `/* 注释 */` 立刻红），顺带修了它单文件 grep 输出
  「行号:正文」认不出的老毛病（与 write-hygiene 同一个坑）。
* 界面台架 **122 → 142 条**（芯片几何、原生快路三条、整行点选三条各占一格，「已纳入」角标那格
  并进勾选态；下面那条下限闸把计数口径改成"底栏那一行算两条"，同一份日志因此自报 **144**）：
  系统档只列可启动的 + 折叠句能点开变全量 + 勾选态/着色 + 
  两条排序断言 + 一条"整屏分批问完名字"的行为断言（demo 里记录每次 `icons`
  请求了哪些包；现量 批次 4、批大小 [3,120,80,50]、去重 253）。其中那条排序断言原来是
  "把 `got` 自己排一遍再比" —— 两种序长得一样时它永远过，是**假绿**；换成把名字序与包名序
  两个数组都钉死。原生快路那三条用假 `window.ksu` 顶上（注入走
  `addScriptToEvaluateOnNewDocument`，页内改夹具不重新取数）：断言一条 `icons` 命令都没发、
  行上直接是显示名、图标地址是 `ksu://icon/<包名>`、`isSystem` 直接变「系统」档。
  整行点选那两条量的是"点 → 写 → reload 重读"的闭环（demo 里 `restore-apps`/`remove-apps`
  现在真的改 `demoTargets`，否则刚勾上的行下一帧又变回未勾 = 台架自己造的假绿）。
  变异自证：排序短路 ⇒ 两条排序同时红；把"没发出去的不算问过了"退回旧写法 ⇒ 去重包数从 253 掉到 **173**；
  着色去掉 `mixed` 判据 ⇒ 红（整屏铺色，`{"勾选":2,"着色":2}`）；把原生快路关掉（`if (!native)` 改成
  `if (true)`，也就是"有 ksu 也照样问命令层"）⇒ 原生那三条一起红（行变回 demo 的四个包名）。
* 界面台架 **144 → 154 条**（批量那一行改规则 + 两颗删除改两段式 + 提示改完补的那条正对照）：
  新增里最要紧的是一条 **真机形状** —— 夹具给「已装 129 条全在 131 条名单里」（本机现量），
  旧版在这一格画出三颗
  按钮，而默认夹具只有 4 行、`off=1`，永远走不到 ⇒ 144 条一路绿。这一条钉：只给一颗
  「全不选（129 条）」、第一点换成「再点确认（129 条）」且 `__klWrites` 不动、第二点发的
  **正好一条** `remove-apps` 且参数是那 129 个包名（逗号分隔、没有空格）。另两条量作用范围：
  「继续显示」前后批量字上的条数从 `（200 条）` 长到 `（250 条）`（按钮跟着画出来的行，
  不是跟着整档），和写完之后确认态自己收回（留在「再点确认」上就意味着第三下直接动手）。
  删 profile / 删补丁段各钉"第一下不写 + 第二下正好一条"。变异自证：去掉 arming（`a.n > 1`
  那半短路）⇒ 红 **4** 条（含"反选换掉那一条"那条被连带打回原形）；「反选」退回无条件出现
  ⇒ 红 3 条（200/250 那一档、整屏已选那一档、真机形状那一档）；两颗删除退回一弹就发
  ⇒ 红 4 条、退码 1。第 154 条是提示的正对照（`message` 属性 + 影子 DOM 的 `.message` 两处都读到
  那句中文），它同时是 `[object Object]` 那条修复的变异位：退回对象写法 ⇒ 只有它红，
  那条反向的 snackbar 断言照样绿。
* 界面台架 **154 → 161 条**（"你再仔细地全量检查一下"那一轮，见 `docs/HANDOFF.md` §5.33）：
  ① 新闸「属性通道」×6 —— 界面往 md-* 上落的属性，组件既不 observed、原型上也没同名 getter
  就是"设了等于没设"；observed 了却没把那份字画进影子 DOM（`[object Object]` 那一类）也算一条。
  挂在四格 + 属性伪装 + 后端配置（TEESim/alt，md-select/md-option 唯一大量出现的那屏）各一次。
  ② 「菜单不把未知报成 0 项对照」那条**只有反向判据**（同 §5.32 的形状），补一条同通道的正对照：
  读过属性之后菜单真的带出「53 项对照」。
  变异自证：给 `button()` 加一个组件不认的属性 + 把那句摘要改成恒空 ⇒ 红 **5** 条
  （主页/功能两屏当时是骨架，没有 md-button，所以那两条不响 —— 记为覆盖边界），
  而"0 项对照"那条反向断言**照样绿**。
  另：全量扫描器 `tools/md3e-build/attr-audit.mjs`（55 屏 / 累计 720 个 md-* 元素，带仪器自测
  与覆盖下限，覆盖不足直接退 2）—— 第一版就是拿一个非法选择器 `#view md-*` 扫出"零条"的假绿，
  自测当场把它抓住。
* **台架从此自报条数并带下限闸**（`FLOOR_CHKS`，本轮抬到 **175**）：以前"跑了多少条"只能靠 grep 日志数，
  而某一整块被条件跳过时退码照样是 0 —— 本轮属性表从 56 行改回 53 行时，"56 行"那条断言就是
  靠一个数字活着，改了实现不改它就静默不响。计数把三处手写 `if (!ok) bad++` 也算进去
  （`底栏不跳` 那一行其实是两条，4 页 ⇒ 144 = 日志 140 行 + 4）。变异自证：下限抬到 200 ⇒
  `✗ 断言只跑到 144 项（下限 200）` 且退码 1。
* **`tests/sh-syntax.sh` 的扫描范围扩到 `rust/*.sh`**（构建脚本也要过 `sh -n`）：这轮撞的坑是
  `rust/build-release.sh` "跑成功"而产物一个字节没动（见上条），这类"构建侧静默失效"以前不在任何
  闸的视野里。清单从目录 glob 推，另加一条"build-release.sh 确实在范围内"的正对照（防止 glob 写错
  变成数瞎）；文件数从 17 → 19，`lib/` 与 `backends/` 那两条覆盖断言照旧。
* `cargo test` 72 → **77 项**（新增 5 条钉体检那一格的状态映射）。
* `tests/ui-shape.js` 加一条**三个数一致**的闸：图标冷路的量同时写在界面、shell（`-ge 120`）
  与 Rust（`miss.len() >= 120`）三份源码里，以前各写各的、改一边没人响。界面侧现在读命名常量
  `ICON_BATCH`（这条闸原来 grep 的是 `need.slice(0, 120)` 那个字面量，实现改成分批后它就"没读到"
  —— 判据得跟着实现搬家）；另加一条"预取量不超过一批"。
* `tools/doc-consistency.mjs` 加一条：文档写的对拍条数必须等于 `parity.sh` 的下限常量
  （本轮同时存在过 261/266/269 三种说法，而"文档落后于代码"不会让任何东西变红）。
* **台架可以注入真机数据了**（`window.__KL_DEMO_FIXTURE = { 命令: 原始输出 }`，值也按参数分档
  `{ 'apps': { 'system': …, 'launchable': … } }`）：这轮被点名的是"应用列表做得太差"，而四行手写
  假数据永远看不出排序、密度、认不认得出东西 —— 得先看见用户看见的那一屏。用它把真机读数
  （名单 132 · 已装 129 · 系统 235 · 可启动 133 · 图标 364 张）拼进包内 `index.html` 渲染并**截图看**，
  当场看出第五颗芯片被切成"系统应"。只在 demo 模式生效、没注入时逐字照旧，不进发布路径。
  芯片行同时补了一条**量几何**的断言（被切的芯片数 / 容器宽 / 滚动宽 / 有没有"还能滑"的提示），
  上一版没有任何一条断言在量这件事。
* 界面台架 **161 → 175 条**（名单屏"明了"这一批 + 功能重排 + 体检并进英雄卡 + 长列表收起）：吸顶（滚 1600px 后搜索框仍在视口里、
  计数就在吸顶层）、每档换一句话、搜索无匹配那句 + 「清除筛选」真清掉、
  「末位是 0 不许藏 / 真为 0 才藏」一对、卸载残留点名 + 两段式清出。
  变异自证：`.list-head` 改 `position:static` + 摘掉说明句 + 不挂残留那一行 ⇒ 红 **7** 条
  （连带：系统组件那颗折叠句没了红 2 条；"切档回页首"也红 —— sticky 与滚动策略是耦合的，记下来）；
  把体检搬回设置页 ⇒ `tests/ui-shape.js` 新那条当场红（读数「主页 1 处 · 设置页 1 处」）。
  另外「待加入 250 被误藏」这条不是补出来的：它先让台架当场红了一轮，才回头改的判据。
* 真机临时副本：只读 **17/17**、含写 **38/38**；`apps` 三档 shell 与 Rust 逐字节相同
  （sha256 前 16 位 `16146dc4… / b2690c6c… / 9a2138f0…`）。机上装的 3.0.3 仍是旧行为，
  要随下一个包才改口。
* **新增第 54 套 `tests/fallback-shape.sh`（44 条断言，CI 的 `for t in tests/*.sh` 自动收）**：
  用**没有 awk 的临时根**跑同一批 shell 函数，钉"读不到必须报错、写必须因此拒绝且目标文件一个字节不变"。
  两节形状分开：参照全缺（writer 也死）与**半坏**（`omk.awk` 在、`omk_list.awk` 不在 ——
  只有这一种能测出"拿空基线落盘"），反向对照钉"参照齐全时读得到 / 加得动 / 真落盘 / 发了 OMK 重载"。
  四条形状判据 + 两条扫描的开火对照（扫描器被改坏成恒 0 时，只有对照会响）。
  变异自证（`tools/mutate-fallback-shape.sh`，本地跑、不进 CI）：M1 `|| return 0` ⇒ 红 2；**M2 删掉 `add_target_apps`
  的基线守卫 ⇒ 红 5**，其中一条读数就是「原有条目被吃掉了」；同步那两道守卫单删任一道都仍全绿
  （纵深，台子把这句话写进输出），全删 ⇒ 红 2；M4 分派退 0 ⇒ 红 1；M5 扫描器改名 ⇒ 只有对照响。
  两边环境现量：**WSL(mawk) 55/55、Git Bash(gawk) 55/55**（补下面那套之后重跑），对拍 276 全通过（exit=0）。
* **第 55 套 `tests/device-fallback.sh`（设备侧 runner，已上机：44 条 + 7 条现量全绿）**：
  把同一份 44 条断言搬到 **mksh + toybox awk**（`/system/bin/awk`）下再跑一遍（主机那两遍量的是
  gawk 与 mawk，证不了这台机上回退层会说什么）。它先自证形状（模块里 0 份参照 awk，被推过参照就红，
  不静默跳过），再现量：`KL_USE_RUST=0 … targets` **rc=2**、0 行、stderr 说出"下一步是 bin/keylens"；
  `KL_USE_RUST=1 … targets` **131 行**；`KL_USE_RUST=0 … backend-info` 的 `target_entries=` **空**
  （不是 0）；`target-meta` **rc=2**。不在设备上时它按 `device-*.sh` 家族的口径自跳（不算假绿）。
* **体检那颗「名单 vs 已装」把读不到的锅甩给了错的输入**：回退层读不到**名单**时（已装 129 条读得好好的），
  原来那个兜底 `else` 写的是「读不到已装应用列表」。现在按"名单读不到 / 已装读不到 / 都可读"三分支报，
  并向真机台子加了一条"甩锅就红"的断言。同一轮还抓到自己在**仓库形状的副本**上量生产形状
  （`use_backend` 会顺着 `$mdir/../tests/fixtures/backends` 找到参照，给出 rc=0 + 131 行的假读数）——
  现量判据已改成一律跑真模块目录。
* **`tools/wsl-suites.sh`（新）**：WSL 侧逐套跑并把每套退码落进 `tests-wsl.log`，末行给
  `suites=N failures=M`。理由与 `tools/wsl-parity.sh` 同一件：从 Git Bash 内联
  `wsl -d Debian sh -c 'for t in …; do … $t … $? …'` 时，`$t` 与 `$?` 会被**本地**先展开掉 ——
  本轮据此拿到过一份四行"FAIL "（连套名都被吞）的假失败清单，真跑是 54/54。
* **`tools/replay-check.mjs` 那条"功能页是菜单（五项入口）"是过期的**：菜单在这一轮从五项减到四项
  之后它自己变红（它不在 CI 那 11 条里，只有本机跑）。判据从"数一个数"改成
  **恰好这四项、按顺序**（目标名单 → 后端配置 → 密钥箱 keybox → 属性伪装），下一次重排会直接点名。

---

### 3.0.3 - 2026-11-03

#### 变更

* **打包不再把运行时缓存带出去**:`tools/build-zip.mjs` 的 walk 会把 `module/webroot/icons/`
  (设备上 `webui.sh icons` 写的应用图标缓存,`.gitignore` 里本来就是运行期目录)打进发布包 ——
  v3.0.2 实测带了 3 张、33KB。现在 walk 跳过 `webroot/icons` 与 `bin`(后者由脚本显式追加,
  磁盘上有残留就会变成两条同名条目),并在 `--check` 里加两条断言:
  「包里没有 `webroot/icons/`」「`bin/keylens` 只有一条」;落盘前也自证一次,跳过表失效时当场退出。
  第一步 **-20,924 字节**（728,684 → 707,760），条目 34 → 31；加上后面的二进制优化，
  最终 **728,684 → 533,142（-26.8%）**。
* **交付体积的构成（优化前量的）**:压缩后 `keylens` 368KB(52%)、`index.html` 241KB(34%)、
  shell 层 91KB(13%)、其余 3KB —— 大头是二进制，不是界面，所以下一刀落在二进制上。
* **二进制 -50%（652,960 → 326,416 字节）**:新增 `rust/build-release.sh` 固定发布构建 ——
  nightly + `-Z build-std=std,panic_abort` + `-Zunstable-options -Cpanic=immediate-abort`
  （std 跟着 `opt-level=z` 重编、panic 的格式化与展开整块去掉）。CI 改成装 nightly +
  rust-src + 两个 musl target 后调这个脚本。发布包因此 **728,684 → 533,142 字节（-26.8%）**。
  代价与前提写进脚本抬头：panic 时不打印消息、退出码由 101 变 SIGABRT；命令的错误路径
  全走 Result + 自己的退出码，247 项对拍、`cargo test` 72、真机 `device-boot-hash` 20 条与
  `device-props-mask --write` 17 条（跑完现场还原）都在这份产物上验过。
* **量过但决定不做的三刀**（都留了数）:去 unwind 表（产物一字未变，`.eh_frame` 来自预编译
  std/crt）、tokens 瘦身（154/382 个变量没人用，只值 8.8KB）、color-spaces 换小实现
  （133KB 覆盖 20 个色彩空间且被泛型遍历，收益约 40KB 压缩而风险是色值静默偏移）。
* **WebUI 台架加性能基线**（`verify.mjs` 末尾，3 次导航取中位）:首屏可见 **45ms** · FCP 48ms ·
  脚本 15ms · 布局 3ms（本机 Chrome 417×975@2x）。第一版量测写错了并当场被自检抓住：
  `Performance.getMetrics` 跨文档导航会清零，做差得负值；改成导航完读一次累积值。

* **「启动哈希」改成三态，默认是「自动」——新用户一个字都不用填**。以前这一格只有
  「填了 / 没填」两态，而多数 ROM（本机是 LineageOS）根本不给 `ro.boot.vbmeta.digest`，
  于是"钥匙盒在证明一个启动哈希、系统属性里那格却是空的"正好踩中检测器的
  `vbmetaDigestMissingWhileAttestedHashPresent`（这台机实测 Danger 4 → 2 的差就是它）。
  现在：文件不存在 = **auto**，开机时从当前后端自己的配置取（OMK 的 `[trust] vb_hash`、
  TEESim 的 `overrides.json verifiedBootHash`），拿到合法 hex 才写；文件里是 hex =
  **manual**（优先，升级前填过的机器行为不变）；文件里是 `off` = 明确不写（旧版
  「清除」的语义搬到这里）。界面那一格跟着改成三态，并给出「保存并应用 / 改为自动 /
  不写 digest」三个动作。
  **为什么 random 必须熄火**：OMK 允许 `vb_hash = "random"`（每次 keymint 启动重新生成），
  镜像过来的值下一开机就过期，而检测器对"过期值"和"空值"给的是同一级 Danger——
  写了反而更糟。所以派生只认 64/128 位十六进制，`random`/`null`/缺文件/注释行一律当
  取不到，且**绝不缓存**：每次开机、每次应用都重读后端配置。只问启用的那一家后端，
  不读卸载后残留的配置目录（那会把一个不再被证明的 hash 写进 prop）。
  真机正对照：夹具里只放真实的 `config.toml`、不放 boot_hash 文件，auto 算出的值与
  手抄那串 `0561fff0…` **逐字节相同**。
* **属性伪装补齐「构建身份」这一族：期望表从 17 项涨到 43 个属性名**。以前只钉顶层
  `ro.build.type` / `ro.build.tags`，而每个分区还有一套自己的
  `*.build.type`（本机现量 8 个还是 `userdebug`）、`*.build.tags`、`*.build.fingerprint`
  （`ro.system.build.fingerprint` 尾巴就写着 `userdebug`），再加上 `ro.build.flavor`
  （`lineage_pdx234-userdebug`）。结果是「顶层说 user、分区说 userdebug」这种自相矛盾——
  检测器今天只把它印在 `[Info]` 不判级，但任何应用逐键都读得到，而矛盾比统一的
  userdebug 更难看。特征表从 2 行补到 38 行。
* **特征行从「整值替换」改成「就地替换每一处命中」**。旧语义把
  `ro.bootloader=engineering-x` 直接压成 `release`、把整条 `ro.build.description`
  压成 `release-keys` —— 那比不改更像被动过。同名多条规则（description、每个指纹）
  现在**链式串完只落一次盘**。
* **本机没有的分区报 `absent`**：不计入「写入并复核」的不符项，也绝不凭空写出来。
  凭空多一个 `ro.system_dlkm.build.type` 本身就是破绽——stock 不会给不存在的分区留属性。
  固定表那 15 项保留「缺失就补」的原语义，没动。
* **判定改成一次 `getprop` + 一次 awk 出计划**，这是上面两条能落地的前提。
  两条看着最自然的方案都被真机读数否掉了：逐键读 43 行 = 1484ms；
  把 dump 读进 shell 变量再查表更糟——**mksh 的字面匹配随字符串长度平方级增长**
  （66897 字节上 15 次匹配实测 160307ms，先 `grep -F` 裁到 2.7KB 后 53 次仍要 1841ms）。
  还有一堵是 **设备上 `printf` 不是内置**：在 shell 里逐行拼数据，53 行 ≈ 850ms，
  比 awk 本体贵一个数量级。现在表原样交给 awk，shell 只执行计划：
  `props_plan` 942ms→208ms，同一张表 **awk 路 485ms vs 逐键回落 1484ms**。

#### 修复

* **属性页会把「本机没有这个分区」画成红色「不符」**。界面那句状态分派只有
  `ok / missing / 其余算不符`，命令层新增的第四种状态 `absent` 掉进 else：行上标红、
  标题写「13 项不符」，而命令层同一刻报的是 `mismatch=0`。现在 absent 走中性
  （灰点 + 「本机无」+ 一句"这台机没有这项属性，模块不写它"），标题只数
  `diff`/`missing`。
  **为什么对拍 216 项、真机 15 条都没抓到**：缺陷不在命令层，而在"这一屏从没按真形状
  画过一次"——台架的 `props` 假数据是手写 5 行，其中 `ro.product.brand`、`ro.serialno`
  根本不在期望表里。已把假数据换成真机现量的 53 行（vendor_dlkm 那一族 4 行除外，
  这台机有那个分区、给不出 absent，只能在台架里补），并给行数/配色/标题三条断言
  各配一个变异。
* **`device-ab --write` 跑完没把运行期属性还原**。它原来只快照伪装开关与 boot hash，
  表一补齐，`props-apply` 就会把分区属性掩上并留在那里——是它自己那条「差项数与跑前相同」
  的不变量报出来的（跑前 10、跑后 0）。现在逐个键快照 + 还原 + 逐字节比对。
  这是 2026-11-01 那次「台子把主人设备弄坏」的同类项，只是这回闸先响了。
* **两侧读法对齐**：Rust 的复核不再拿 `resetprop` 给失效的 `getprop` 兜底（留着就会出现
  「shell 读不到、二进制读得到」的假差异），对拍的桩也统一成一份存储
  （以前两个桩各拿一份来源，改完判定层后两侧决策不同，`mismatch` 差 16 项）。

#### 闸

* 新增 `tests/props-plan.sh`（30 条）：表形状、四列与状态、坑值（值里有 `]`、以 `[` 开头、
  带空格、中文、空值）、链式改只落一次盘、absent 不进计划、**awk 路与逐键回落路落到同一个
  属性区**；三处变异各自自证。
* 新增 `tests/device-props-mask.sh --write`（真机 **17 条**，按现跑的 ok 行数）：台子**自己种出待改状态**再测
  （不能指望现场正好在泄漏，否则"改对了"这条正对照其实是"没测到"），臂 A 实测改写
  11 个属性、shell 与二进制两臂从同一起点跑完 43 个键逐字节相同、属性区无新增键、
  `applied=1 / mismatch=0`、
  **toybox awk 与 busybox awk 结果逐字节相同**（本轮在 mawk 上撞到一个方言差：
  赋值语句里的 `(k in goal)` 会被 mawk 提前创建元素，链式改写整条变成写空值，gawk 却不这样）、
  跑完还原到**原始现场**。不加 `--write` 直接 skip，不在 CI 上改现场。
* 对拍 205 → 216 项：两侧写完的**属性区**逐字节相同（状态 A/B，不只比 stdout）、
  链式改只落一次盘、absent 不凭空创建、`getprop` 全废的降级三条。
* 新增 `tests/device-boot-hash.sh`（真机 **20 条**，**全程只读**）：夹具里只放真实
  `config.toml`、不放 boot_hash 文件，断言 auto 算出的 effective 与**参照值**逐字节相同
  （现场是手动档取手抄那串；默认的 auto 档没有文件，取已在 prop 里生效的那串 —— 台子按
  档位选，不把"没测"报成失败）；另有 4 条钉 TEESim 那一支（夹具里放诱饵 override，
  必须采用属性里那串而不是诱饵）；random/off/invalid/无后端四种形状各自熄火；
  跑完核对现场档位没变。
* `tests/props-boot-hash.sh`：**20 → 52 条**（上一版文档写的「22 条」早就过期了，本轮按
  现跑的 ok 行数改口）：三态 + 派生 + random/注释行/不带引号/不缓存 + 变异（摘掉「只认 hex」
  的守卫 ⇒ `random` 被当成值）。对拍 216 → **239 项**（启动哈希三态 23 条）。
  `mutate-verify.mjs` 从 5 个变异加到 **6 个**（第 ⑥ 个把界面 auto 档说回「未设置」，必须响）。
* **修掉一处读数口径分叉**（真机现场切 auto 时抓出来的）：`props-boot-hash` 的 `current=`
  原先两侧都用 `resetprop` 读，而生产的 shell 侧 `prop_now`（`module/webui.sh`）用的是
  `getprop`。裸 shell 里 `resetprop` 不在 PATH，命令于是报 `current=`（空），属性其实有值。
  对拍当时抓不到，因为夹具 `pb.sh`/`pba.sh` 自己**手抄**了一份 resetprop 版 `prop_now` ——
  台子和被测物共用同一把坏仪器。现在夹具改成从 `module/webui.sh` 抽那一份，`current=` 两侧
  统一走 `getprop`（写完的复核仍走 `resetprop`，两边同），并补 `RP_READ_DEAD=1` 这条控制与
  「那种情况下 `current=` 必须等于真值」的绝对判据：只加"两侧相同"不够，那版两侧一起报空照样过。
  两个变异各自自证（夹具退回手抄版 → 两侧相同那条响；Rust 退回 resetprop → 绝对判据那条响）。
  对拍 239 → **242 项**（下限同步抬）。
* **TEESim 那一侧的 auto 不再覆盖守护进程**（读上游源码查出，`docs/HANDOFF.md` §5.15 记了行号）：
  TEESim 每次 push 都把 `ro.boot.vbmeta.digest` 强制成它自己正在证明的值
  （`App.kt:510-523`「the value we attest wins unconditionally」，含 bootloader 根本不填这格的
  机器，上游 #228），而 `overrides.json` 里那串 hex **只有当它当前是合成兜底值时才被采纳**
  （`Harvester.kt:183-189` + `applyUserOverrides:399-415` 对不可编辑字段直接 continue）。
  所以 auto 在 teesim 下改成：**属性已有合法值 → 采用它（`source=daemon`，一个字都不写）；
  属性为空 → 才按 override 补**（老版本 TEESim 没有那条强制）。拿 override 去覆盖已有值，
  恰好会在上游不采纳时亲手造出 `vbmetaDigestMismatch`（与空值同级的 Danger）。
  OMK 那一家相反：`vb_hash` 是显式 hex 时上游**不写**这条 prop（`vbmeta.rs:452-462` 的
  `needs_sysprop_write` 不含 ExplicitHex/Property），所以 omk 分支保持"照配置写、可覆盖"。
  对拍 242 → **247 项**（新增 5 条：属性空时两侧逐字节 + 取 override、计数器自证「该写时数得到 1」、
  属性已有值时两侧逐字节 + `daemon/那串` + 写次数 0 + 跑完 store 仍是守护进程那串）；
  单元 52 → **64 条**（新增 `source=daemon` 一支与变异「摘掉那一行 ⇒ override 覆盖」）；
  界面多认一个来源（`?bh=daemon` 画出来是「TEE Simulator 正在证明的值（属性里已有，模块不覆盖）」），
  `verify.mjs` 加 1 条断言、`mutate-verify.mjs` 6 → **7 个变异**（⑦ 把 daemon 说回 override；
  实测 7 个全响，还原后重新构建复跑退码 0）。
* **顺带查清并写下：TEESim 的多 profile 与这一格无关** —— 一份 profile 装的是设备身份 /
  keybox / mode / 三档补丁级别 / `apps[]` / `autoIncludeNewApps`（`ConfigStore.kt:23-46`），
  里面**没有 root of trust**；证明里的 verifiedBootHash 在 profile 循环**之外**一次性写进
  `bootInfo`（`Resolver.kt:41-43`），而 overrides.json 上游明写是扁平一张表
  （`OverrideStore.kt:6-9`）⇒ 切 profile 不会让 digest 过期，这一格不需要"选哪一份 profile"。
  模块的多 profile 支持本来就有：`teesim-profiles` 列全部（名字/keybox/mode/apps/是否默认）、
  `teesim-profile-new` 复制 default、`teesim-profile-del` 删（default 是兜底不许删）、
  写路径按 payload 里的 `profile=<名字>` 决定"改哪一份"（省略仍是 default，旧界面行为不变），
  界面先选份再编辑。
* 新增 `tools/wsl-parity.sh`：在 WSL 侧跑对拍并把**结论和自己的退码写在同一行**
  （`parity exit=0｜全部通过（chk 用例 242 项）`）。理由是本坑：从 Git Bash 内联
  `wsl bash -c '…; echo $?'` 里的 `$?` 会被本地 shell 提前展开，量到的永远是 0 —— 本轮
  差点据此误报"对拍的退码逻辑坏了、CI 那道闸形同虚设"。这条 runner 自带反面对照
  （指一个不存在的二进制 → `parity exit=1`），也顺带被对拍的陈旧守卫救了一次。
* 台子覆盖：真机 A/B 38 条全过，shell 测试套 53 套在 WSL(mawk) 与 Git Bash(gawk) 两边全绿。
* 界面这一层：`tools/md3e-build/verify.mjs` 加 4 条属性页断言（53 行逐行上屏、absent 画
  「本机无」、标题只数 9 项、absent 不挂 warn 色），`mutate-verify.mjs` 从 2 个变异加到
  **5 个且全部会响**；尾部截图 `new-props-tail.png` 进台架产物。

### 3.0.2 - 2026-11-01

> 这一版才是「命令层只剩二进制」的发布包。已发布的 **v3.0.1 资产仍是纯 shell/awk 那份**（396 KB、
> 19 份 `backends/*.awk`、没有 `bin/keylens`），与本文档当时写的阶段 5 内容并不一致 —— 阶段 5 的
> 成果是从这一版开始真正进包的。

#### 变更

* **命令层的实现只剩 `bin/keylens`，awk 参照实现不再随模块发布**（阶段 5 收尾）：19 份 `backends/*.awk`
  移进仓库的 `tests/fixtures/backends/`（继续当 shell↔Rust 对拍的参照），发布包里的 `module/backends/`
  只剩被 source 的 `tricky.sh`。配套三条：安装脚本发现包里没带 `bin/keylens` 就**中止安装**
  （没有二进制就没有命令层，留着半残模块只会变成"我明明装了却不生效"）；带了就点名 `chmod 0755`
  （KernelSU 解包会把执行位抹成 644）；三个真机台子都加了"参照 awk 必须推进 A/B 树"的前置——
  缺了它 shell 那半边退化成「缺少 X.awk」，报出来的差异看着像实现写坏了。
  `sh tools/deploy-webui.sh --shell` 会把参照一起推上去。对拍网不变：`rust/parity.sh` 仍 175 项全绿。
  **打包也跟着变**：`node tools/build-zip.mjs` 现在要 `rust/target/aarch64-unknown-linux-musl/release/keylens`，
  没有就拒绝出包（`--check` 同样报缺 `bin/keylens`）。选 musl 而不是 `aarch64-linux-android` 是实测定的：
  Android target 默认动态链 bionic，CI 那道 `NEEDED=0` 的静态判据对它永远不成立；musl 自带 crt-static，
  本机不用 NDK 就能交叉编译，而真机验证跑的正是这份产物。

#### 修复

* **带命令层二进制的发布包里，「写入前预览」会真的写入**（发布前必须修，别从这版之前的提交出包）：
  `webui.sh` 的接管点排在「剥 `preview-` 前缀」之后，二进制收到的是一条不带前缀的写命令。
  真机复现：点 `preview-omk-save-config` 之后 `config.toml` 的 `security_patch` 从 `auto` 变成 `2026-10-01`，
  界面拿到的是 `saved=1`、连差异都没有。现在接管段排在剥前缀之前并认识 `preview-*`：
  成功就整份采用二进制打印的信封（`preview=1` / `changed=N` / `diff=`，不会打两份），
  退码非 0（老命令层不认识 `preview-*`，或它自己失败）回落 shell 原地预览。
  本机已安装的模块 `bin/` 是空的，所以这台机没被波及。
  闸：`tests/rust-dispatch.sh` 的 preview 接管/回落 6 条，`tests/device-preview.sh` 的三条腿逐字节 +
  信封恰好一份 + 三条腿都不许落盘。
* **命令层二进制的预览落脚点**：影子根以前只认 `temp_dir()`，而 Android 上没有 `/tmp`。
  TMPDIR 一坏，影子根建不出来 → 子进程什么都读不到 → 父进程照样报 `changed=0` → 界面把"没有差异"
  当成无需确认直接写。现在按 `TMPDIR → /data/local/tmp → temp_dir` 依次找落脚点，
  全都建不出来就退 2 交给 shell 算预览（宁可退化，不可谎报"没变化"）。

* **写前预览不再谎报生效代价**：OhMyKeymint 的 `[trust]` 保存整块代价判定（`apply_scope`）原本连同"重启请求 + 日志条目"
  一起留在 `KL_PREVIEW != 1` 的闸门后，于是预览把一次「四个补丁字段整组热生效」（同一条命令真写时报 `hot`）
  报成 `apply_scope=restart`，界面据此提示"要重启 keymint"。代价是判据不是副作用，现在预览照常算；
  留在闸门后的只剩重启请求与日志（"还没真写，不能留假条目"这条要求不变）。
  命令层的影子根预览同步对齐：预览时不再写 `restart.keymint`、也不打 `apply_note=已请求重启 keymint`（那句在预览里是假话）。
  闸：`rust/parity.sh` 新增 preview-* 11 例（逐字节 / 夹具不落盘 / `changed>0` 正对照，含 hot·restart·reboot 三条臂），
  真机侧新增 `tests/device-preview.sh`。
* **`module.prop` 的权限会跟着调用者的 umask 漂**：命令层改描述走"写 tmp + 改名"，
  而改名会把 tmp 的权限带过去。shell 那份一直有显式补 chmod，移植到二进制时漏了 ——
  真机上实测漂成过 `-rw-rw-rw-`（整棵模块目录里唯一世界可写的文件）。现在两边同口径：
  改名前记下原 mode、改名后补回；tmp 名也带上 pid（原来是固定名，两个进程会踩同一个临时文件）。
* **发布链自洽**：`build-zip` 必须打进 `bin/keylens` 否则拒绝出包；安装脚本缺二进制就中止；
  CI 的产物换成 `aarch64-unknown-linux-musl`（`NEEDED=0` 的静态判据对它才成立）。
* **`versionCode` 用 12 位日期码会被 KernelSU 整个丢掉**：`ksud module list` 里 keylens 那条
  **没有 `versionCode` 字段**（同目录 nomount 有 `"versionCode": "605"`）—— 12 位码超出它解析用的
  32 位范围。管理器的更新检查按 `Int` 比较（v3.3.1 的 `Module.versionCode: Int` + `obj.optInt`），
  且只在 `ModuleUpdateSignature(updateJson, versionCode, …)` 变化时才重取。改成 10 位 `YYYYMMDDHH`
  （`2026110123`，到 2147 年都不越界）后 ksud 能正常读出；`tests/module-desc.sh` 加了范围闸
  和"12 位码必须被判红"的反面样本。

#### 性能（同机交替、各取 5~6 次最快）

* **命令层壳的固定开销**：把 `webui.sh` 的二进制接管点从第 1273 行挪到第 54 行（在 `umask 077`、
  PATH 导出之后，在脚本自己的 70 KB 函数体之前 —— mksh 是边读边解析的），每条命令 **69~89ms → 25~37ms**。
* **props 页**：17 次单键 `getprop` 改成一次全量 dump 查表，**311~366ms → 59~91ms**。
* **env 页**：同样吃快照，并把 shell 那套 19 键探针缓存落到二进制（两边共用 `/data/adb/keylens.env.cache`，
  键 = `v1|模块目录|module.prop 的 version|/system/build.prop 的 mtime`，FRRO 强调色按 路径+mtime 判重编），
  经界面入口 **410 → 334 → 热 70~98ms**。

#### 测试

* `rust/parity.sh` **205 项**逐字节对拍（含 preview 11 例、env 缓存 24 条）、`cargo test` **72 项**、
  `tests/*.sh` **50 套**（WSL 与 Git Bash 各一遍）、11 条 node 静态闸，全部进 CI。
* 真机台子：`device-ab`（只读 17 + 写 21）、`device-preview`（16）、`device-run-sync`（14）、
  `device-env-cache`（28）、`device-six`（83，teesim/tricky 六条的写与预览）、
  `device-omk-write`（20，OMK 写路径的夹具真写）。

### 3.0.1 - 2026-11-01

#### 修复

* **安装即接管旧名模块**：从 TS-AUTO-ADD（id `ts-auto-add`）升级不再需要"先卸载再刷"——
  安装脚本先跑 `migrate_legacy_paths` 把 `ts_auto.*` 与后端目录里的 `.ts_*` 搬到新名字，
  随后自动移除旧模块目录。旧目录留着会是两套 `service.sh` 同跑（两份守护进程各写同一份
  后端配置），这是改名后唯一需要人工规避的坑，现在安装器自己处理。
  迁移目录表补上旧版 OMK 状态目录 `/data/adb/ts_auto.omk`（只装过旧版的 OMK 机器上
  基线/ever/pid 原样躺在那里，漏扫等于一个都不搬）。闸 `tests/legacy-migrate.sh` 加三条断言。

### 3.0.0 - 2026-11-01

#### 新增

* **写入前 diff 预览**：界面的后端配置保存先走 `preview-<写命令>`（命令层同一条实现，但 `commit_backend_file` 在 `KL_PREVIEW=1` 时不落盘、不建 .bak，把「现文件 → 新文件」的行级差异用一次 awk 的 LCS 攒进 `$KL_PREVIEW_DIFF` 交给界面），差异块（+ 主色 / − 错误色）摆在表单下方，确认才真写；没有差异就直接走原路。预览时日志与 OMK 重启请求都被闸住（还没真写，不能留假条目）。白名单钉死在九条写命令上，`preview-*` 不进 KL_COMMANDS 声明（分派表里没有它们的 arm，声明必须=实现）。旧命令层没有 preview-* 时界面自动退回直写，不卡升级顺序。闸 `tests/write-preview.sh`（预览不落盘 / 不走原子写 / 不建 .bak / 差异内容 / 关预览照常写 / 白名单与信封 / 声明卫生）。

* **视觉语言重做一版**（用户指出"还是不够优雅美观"）。保留四格信息架构，换掉上一版从 Android 设置抄来的重样式：
  * 页标题 28px 移到**内容层**（随页滚走）；顶栏不再常驻大标题，滚动过 8px 才浮现 22px 小标题与底边线；二级页的返回箭头常驻。主页英雄卡改用 `secondary-container` 底色。
  * 行标题从 19px 收到 **16px/500**、supporting 14px；行高由组件自己的 72px 保持。
  * 行首不再是一人一个粉彩圆底，改成 **40px 单色轮廓图标**（无底色块）；应用列表的真实图标改为 12px 圆角。
  * 分组标签改成 **14px/500 主色、无图标**；删掉「功能 / 功能」「目标名单 / 目标名单」「自动同步 / 自动同步」这类同名重复层级。
  * 底栏改成半透明模糊面；**只给当前项显示文字**，活动图标留在组件的 secondary-container 胶囊里。
  * 页面过渡改成 280ms 弹性曲线；主页矩阵的说明从长句压成 `target.txt + keybox.xml` 这种短摘要。
  * **组件层发现**：`md-navigation-bar.alwaysShowLabel` 在这一版是兼容存根（getter 恒 true），所以"只显示当前项"只能在 shadow 里做；顶栏标题第一次把 `.titles` 的宽度也覆盖成 `max-content`，组件量到 8px 宽、标题直接消失 —— 改成只放大字号、让组件自己量宽度。两条都写进 `tests/ui-shape.js` / `verify.mjs` 的断言（28px 内容标题、非活动标签 hidden、行标题 16px、滚动后顶栏标题可见、回到页首再隐藏）。真机回放也在 129 条名单页上验过滚动前后的两态。
  * **KeyLens 自己的识别**（"界面要有自己的风格"，随后按"颜色不好看，logo 就用 KL"修正）：品牌标识：淡粉底 `#FCE4EC` + 墨色 `#031019` 的 **KL**（用 Google Sans Flex 渲染后构建内联，只有字符从 Oi 换成 KL）；英雄卡上方保留 `KEYLENS` 品牌眉题。
  * **颜色收回**：英雄卡从 secondary-container 蓝灰块改回中性 `surface-container-high`；正常态用动态主色/`primary-container`，注意用固定琥珀，问题用 `error`；去掉青绿信号色（它和动态主色、按钮打架），页面上不再出现第三四种主色。动态取色仍保留。
  * 分组标题的镜头光圈点、页脚镜头点保留；包名、摘要、keybox 指纹等技术值仍走等宽字（`--kl-mono`）。
  * **行内文字垂直居中**（"板块的字有点靠上"）：组件把正文块按 `top:14px` 定死，单行行只剩上半截字；注入 `.content{top:50%;translateY(-50%)}`，和行首图标、行尾操作同轴。verify/replay 直接量"行中心 vs 文字中心"，实测 0px（阈值 ≤2px）。
  * **底栏改悬浮药丸 + 长页阅读隐藏**（"底栏做成悬浮药丸，上滑长页面时可以收缩消失"）：四格导航从贴边通栏改成左右留 16px、圆角 999px 的浮起胶囊（模糊+边框+阴影），不再用 `padding-bottom` 长高，而是用 `bottom: calc(--inset-bottom + 12px)` 整体抬离手势条；长页向下滑（手指上推）时 `translateY + scale(.94) + opacity:0` 下沉缩小消失，向上滑/回顶恢复，短页不隐藏。verify/replay 量药丸不贴边、滚动后 hidden/opacity 0/pointer-events none、回顶恢复；底部 inset 的判据也从"高度 +24"改成"药丸底边再上移 24"。
  * **切换标签时不再"字一跳一跳"**：非活动标签原先用 `visibility:hidden` 瞬切、图标 top 10→20 硬切、字形的 FILL 也瞬间变化。现在标签走 opacity/transform 0.22s，图标 top 走同曲线缓动，并取消字形的 FILL 瞬变；verify 直接读 label 的 `transition-property/duration` 与 icon 的 `top` 过渡，确认不是瞬切。
  * **底栏改成自绘四格（图标中轴 / 文字侧边 / 边缘同心）**：MD3E 导航组件做不出这个结构，换成原生按钮。每个按钮是 52px 胶囊，24px 图标永远居中；活动项向左端扩出 44px 圆（圆心 = 4 + 22 = 6 + 26，与 26px 胶囊端、外层 64px 药丸的 32px 端同心），文字从圆的右侧淡入并横向展开；不再有图标 10/20px 的上下位移。verify 直接量四个圆心的 x、图标垂直中心差和文字左缘，确认同心与侧边。
  * **活动圆直接横向拖拽切页**（"不需要长按，直接就可拖拽活动圆"）：按住活动圆横向移动超过 6px 就拿起（横向意图不明确时不闪 ghost），源格变淡、活动圆作为 ghost 浮在导航上跟随横向指针；拖过目标格时目标格亮起；松手才 `show()` 切到最近一格（不在拖动中反复 load），源格按钮的 click 被捕获层拦掉，避免松手后又切回。只按不拖不切；普通点击/长按非活动项不受影响。verify 用真实 pointerdown/move/up 事件从第一格拖到第二格，断言页面变成「功能」且没有残留 ghost。
  * **名单第一次与第二次进入不一致**（"第一次加载完和第二次点进来有点不一样"）：图标/显示名是异步命令，首次绘制先用包名 + 首字块；图标到货时 `swapIcons` 只把首字块换成 `<img>`，**没更新标题**，于是第一次停在包名，第二次命中 `S.icons` 缓存才显示应用名。现在行上额外记 `data-tok` / `data-note`，图标到货时同步原位更新 headline / supporting-text；verify 对照第一次与第二次进入的前 5 行文字（Google Play 商店 / Mihon / com.tencent.mm）完全一致。
  * **名单首进改为预取，连"闪一下"也不要**（"第一次加载那个闪动也不想要，改成预取"）：首次进入目标名单先画「正在加载应用名与图标…」占位卡；`lists` 到手后按**当前档**（名单 / 已装 / 未纳入 / 已排除，前 200 条与页面 LIMIT 对齐）把应用名与图标一次取齐，再画第一帧 —— 不再先露包名 + 首字块、等图标到货原位替换。预取集合与 `listSection` 共用 `listSource()`，两处不会分叉；第二次进入时 `askedIcons` 已齐，`pagePending` 为假，直接画完整名单。verify 在点进二级后**立即**取第一帧，断言"要么是载入占位，要么已带应用名"；`mutate-ui-shape` 的第一把预取刀（摘掉 `prefetchListIcons()` 的 await）要求点名响。真机 129 个包经 adb 量：冷缓存 2.7s（sqlite 写 PNG + app_process 补图标）、暖缓存 0.5s，占位卡就是给这段等待的。
  * **首进一律等数据，不再先画假状态**（用户追问"还有别的地方有这种问题吗"后全量审计）：`pagePending` / `subReady` 从名单推广到属性伪装、后端配置（Tricky/TEESim）、keybox 与日志 —— 没取过数就画 `.load-card` 占位（文案分别说清在等什么），`ensure` 完成后整页画一次。修掉的假状态：属性页先闪"系统属性 · 全部一致"与 boot 哈希"读不到"、Tricky 配置先闪"读不到 tee_status"、TEESim 先闪"读不到 profile 列表"、日志首进先闪"还没有日志"；已有旧数据（刷新/切回）时仍先显示旧值，不插占位。
  * **落点与数据新鲜度补漏**：boot 在首画前也取 `backend-info`（主页版本胶囊、菜单条数/keybox 状态不再空一拍；带 800ms 兜底，命令卡住也不会让启动页一直转圈）；功能菜单的属性对照数在未读取时不再报"0 项"；Tricky 名单的 `自动 →` 判定与 lists 一起取 `tee_status`（新增 `ensure('teestatus')` 单组，不拖补丁表），首进就显示"不匹配/叶证书"，不用先进一次后端配置。占位按页 key 归属：慢页面回来得晚时只清自己那一页，不会撤掉用户已经切过去的新页面占位；页面切走后旧页面的取数结果也不再重画当前页（不打断正在输入的 keybox/profile 表单）。另修两个同源 bug：日志"自动刷新"以前走 `ensure('log')`，命中缓存时根本不会重新 fork —— 改为直接 `loadLog()`；`reloadAll()` 以前只重取 base/backend，写完名单/属性/配置后屏上还是旧值 —— 现在按 `S.sub` 重取当前二级页，并重取 `backend-info`（名单增删会改它报的 target_entries），名单增删、属性保存、keybox 替换立即刷新。
  * **等待时给骨架加载页**（"应做出过渡的加载页面，不然会让人感觉很卡"）：原来的首进占位是一小张转圈卡 + 一行字，页面几乎空着，等 0.5~2.4 秒看起来像卡住。现在 `.load-card` 是骨架屏：名单页 = 两行说明条 + 四颗筛选芯片 + 搜索框 + 7 条分组行；日志页 = 控制条 + 46vh 日志台；其余二级页 = 五行分组。骨架用真实行/面板的色调与圆角，只做 1.6s 轻呼吸（尊重 `prefers-reduced-motion`），数据到齐后整页替换。台架用 `?slow=icons` 把图标命令延后 900ms，verify 断言"骨架页（7 行 + 搜索框 + 4 芯片 + 0 个真实行）→ 完整名单（应用名到位）"，并留截图 `new-loading-skeleton.png`。
  * **二级页"卡一下"的根因是 md-list-item 太重**（"点击进入二级菜单总是会卡一下"）：4 倍 CPU 限速台架实测，129 行的构建+布局 —— md-list-item **881ms**、同内容普通 div **43ms**；点击处理器里的同步建行把页面入场推迟了整整一拍。目标名单改用轻量 `.app-row`：外观（72px、surface-container、组首/末 22px 圆角、2px 缝、16/13px 排版、40px 行尾操作）保持不变，行尾加入/移出按钮与 Tricky 三态按钮也换成原生 `<button>`（图标字体连字 / 文本按钮）；列表一次画全，删除 16 行/批的分批挂载、`listToken` 与"已显示 N"。台架：verify/replay 改用 `.app-row`，"40ms 后已 129 行"、"二次进入名单 **45ms（原 163ms）**"；4 倍限速下点击后的长任务从 455+244+260ms 降到一次 167ms（关动画）/217ms（开动画），帧数从 14 回到 ~100。
  * **二级页缓存 + 重页面延后构建**（"点击进入二级菜单总是会卡一下"的后续）：配置页一次构建在 4 倍限速下仍要 ~358ms，而且缓存命中时 `openSub` 画完、`loadSub` 的 ensure 返回缓存后又整页重画了一遍 —— 点击处理器同步跑两次构建。现在：① 只在新数据真的取回来时才重画（`res.some(Boolean)` / `did` / `didIcons`），缓存命中不再重建；② 配置 / 属性 / 名单这三个重页面首进先画骨架、`afterPaint` 两帧后再构建，点击当帧就有反馈；③ 离开二级页时把整页 DOM 存进 `pageCache`，再次进入直接贴回，不跑 render、不建节点（名单贴回后跑一次 `swapIcons` 补异步图标；keybox 按 `S.profile` 签名失效）；写入/重新读取清空整仓。真机回放二次进入名单 **17ms（此前 45ms / 更早 163ms）**。
  * **大块内容切换加旧页淡出**（"画面突然大规模变化会显得卡"）：骨架页换成真内容、或从菜单进入缓存页时，旧页会被克隆成固定遮罩压在新内容上，新内容先在底下就位，遮罩 200ms 淡出 —— 不再从骨架整页"啪"一下换成正文。遮罩 `pointer-events:none`，z-index 在内容与顶/底栏之间；`prefers-reduced-motion` 下直接切换。台架用静态门禁钉住 `.swap-veil` + `fadeOldPage` + `pending-page` 标记，变异台第 29 把刀把它改回瞬换必须点名响。
  * **打开 WebUI 不再裸转圈瞬切主页**（"尤其是打开 webui 的过渡，很生硬"）：启动时先挂品牌启动页（KL 标识 + KeyLens + "正在读取设备状态…" + 细圆环），**至少停留 460ms**（品牌动画 400ms 内收住，命令层很快也不会只闪一下），壳和主页在下面先画好，`afterPaint` 两帧后启动页 280ms 淡出；深链、启动失败（红条在 z 60，启动页 55）同样走淡出。MD3E 的变形指示器在截图里是一颗抢戏的蓝色齿轮，换成 22px 细圆环。verify 用 `?slow=env` 延后 900ms 断言"启动页先出现 → 淡出后露出主页（≥2 张卡）"，并留 `new-boot-splash.png`。
  * **名单搜索不再整页重画**：以前 `input` 每次都 `redraw()` 整页 —— 输入框连同焦点被换掉，打第二个字就丢焦点；而且重画后的输入框是空的（`S.search` 没回填），过滤还在、框却像没搜过。现在搜索只重画行（90ms 防抖），输入框和焦点原地保留，重建/再进入时 `tf.value = S.search` 回填；芯片切档仍整页重画（md-chip 的选中态靠重建），但搜索词保留。verify 用真实键盘输入 `mi` → 只剩 Mihon、焦点仍在 `MD-TEXT-FIELD`、同一输入框；退格清空后 3 行复原；点「已装」芯片行数 4、选中态正确切到该芯片，再切回名单。
  * **台架**：verify 新增"菜单不把未读取的属性对照报成 0 项"、"Tricky 名单的自动模式首进就判定"、搜索保焦点/芯片切档；`mutate-ui-shape` 扩到 **31 把刀**（搜索只重画行、启动页淡出、旧页淡出、重页面骨架+缓存、缓存命中不重画、轻量行一次画全、骨架页、首进占位、日志载入态、tee_status 同取、boot 先取 backend、reloadAll 重取二级页与 backend-info、自动刷新重读、菜单 0 项、占位按页归属、旧页面结果不重画当前页、长页入场不缩放、设置页同帧画完），每把都要求点名的那条断言响。
  * **页面切换动画**（"页面切换应该要有动画"）：原先只有内容 stack 有 page-in，标题在动画外；而且 `show()` 先 draw 一次、缓存数据回来后 `load()` 再 draw 一次，第二次会把正在入场的整页替换掉 —— 动画等于被瞬间抹掉。现在标题/内容/页脚包进同一个 `.page`，300ms 一起淡入/推入（tab 按顺序给 ±22px 方向，进二级页从右、返回从左）；同页重画复用 `.page`，动画不被打断；`#view` 加 `overflow-x:clip`，横向推入不再短暂撑出横向滚动条把 fixed 底栏顶起 3px。verify 切到功能页时读 `page-in / 0.3s / 标题在页内 / dx 方向`，并复查底栏 y 恒定。
  * **长页入场不再"拉高"**（用户报"目标名单页点进去后它突然会拉高"）：入场动画原来对整页做 `translateY(10px) scale(.992)`，缩放原点是整页中心；名单 129 行时页高近万像素，视口顶部的标题在 300ms 内被带着上下位移约 19px（台架在 129 行长名单上逐帧量到），看起来就是页面突然被拉伸。现在入场只做 `translate3d(--page-dx,0,0)` + 淡入，标题纵向位移为 0；verify 在点进名单后的 380ms 内逐帧读标题 `top`，跨度必须 ≤2px（实测 0.0px）。
  * **设置页也不再进场后长高**：自检卡原来用 `setTimeout(0)` 推迟一帧挂载，台架逐帧量到页面从 **243px 长到 641px**（页脚下移 398px）—— 与长页缩放同类的"突然拉高"。自检只有五行本地数据，改为与外观卡同帧画完；verify 在切到设置页后的 350ms 内逐帧量页面高度，跨度必须 ≤2px（实测 0px）。
  * **底栏收紧到内容宽度，并整体上移 12px**（"各个符号间距太大" / "底栏稍微放上面点"）：原先 `space-between` 把四格摊满 385px，图标间距被拉得很开；改成 `width:fit-content` + `justify-content:center` + 4px gap，药丸收到约 304px，图标聚拢，活动项展开时四格总宽不变。底边从 `inset-bottom + 12px` 抬到 `+ 24px`；台架截图前补了 320ms 等待，避免拍到标签过渡中的半截字。

  * **真机双倍让位（上机截图"头又没了"）**：`md-top-app-bar` / `md-navigation-bar` 的 shadow 里各还有一条 `padding: env(safe-area-inset-*)`；桌面台架 `env=0` 看不见，真机 `env=28px`，与 `#barwrap` / `--inset-bottom` 的让位叠加成双倍，内容标题正好被多出的 28px 切掉。已在注入样式里把组件内部的 env padding 归零（让位只由外层负责），并加静态断言；底栏同样处理，避免底部也叠一次。
  * **不同类版块之间留白**（"搜索框和应用列表不要紧贴"及后续"属性伪装按钮/输入框"）：搜索框↔名单 20px、筛选芯片↔搜索 16px、说明↔按钮 16px、名单↔计数 12px、日志台 16px、keybox 输入框 18px；列表↔按钮/表单/输入框统一 20px、输入框↔保存 16px。属性伪装页实测列表↔按钮 20、按钮↔属性列表 20、应用值↔输入框 20、输入框↔保存 16；同类行与芯片仍保持 2–8px。verify/replay 直接量矩形间距（搜索框↔名单实测 20px，阈值 ≥18px）。

* **OMK 1.2.5 适配面补齐：主页出后端版本，OMK 配置页新增「运行状态」**（设备上的 OMK 升到 `1.2.5-17b0eb6` 后做的兼容收口）。1.2.5 把 keymint 与 injector 拆成两个独立 daemon，keystore2 由 injector 注入；界面此前只看得到本模块自己的守护进程数，后端 daemon 真死了也显示正常。现在：
  * 主页状态条在后端名旁显示后端 `module.prop` 的版本（与 KeyLens 版本分开），换/升后端后第一眼能确认设备上跑的是哪版。
  * OMK 配置页顶部新增「运行状态」：keymint daemon、injector daemon（pid + 存活；pid 文件里的 pid 还要核对 cmdline，防 PID 复用）、keystore2 是否已注入（`injector.payload` 的 pid 必须等于当前 keystore2）；底部注明 `OMK 版本 · config v3 · 后端 injector`。任一异常显示红条并指向 `/data/misc/keystore/omk/logs/`。
  * 命令层 `backend-info` 新增 `omk_keymint_daemon/alive`、`omk_injector_daemon/alive`、`omk_keystore_pid/injected`；`omk_info.awk` 解析 1.2.5 新增的 `[main].backend`。写回仍只动目标键，`[main].backend` 与 `[crypto]` 原样保留（`tests/config-write.sh` 钉住）。
  * 假数据从 `1.2.0` 刷新到 `1.2.5-17b0eb6`（含 config v3 与两条 daemon / 注入真值）；verify 新增「后端版本在主页」「运行状态卡」「daemon 死掉必须报红（`?omk=dead`，不冒充已注入）」，replay 按真机 backend-info 的 pid / 存活 / 注入值断言。设备上的 1.2.5 回放全部通过。

* **底栏定回四格：主页 / 后端 / 日志 / 设置**（用户拍板）。分工按"这一格回答的是什么问题"：主页 = 在不在跑（状态条 + 三家互斥矩阵 + 自动同步卡），后端 = 这一家的配置文件怎么改（名单 + 配置面 + keybox），日志 = 出了什么事，设置 = 与后端无关的模块自身开关（系统属性 + Verified Boot + 外观 + 界面自检）。两次反复的结论都留在源码注释里：自动同步**始终不占位格**（附加功能占一格 = 摆到主体前面），「伪装」也不再单列 —— 一格只放一个开关太薄。
  * **落地页换了，取数跟着换**：主页只问 `base + backend`，不再为名单 fork `targets/apps/target-meta/excluded` —— 打开模块先回答"在不在跑"，配置面的那批命令等点进【后端】再问。后端格反过来白得一个修正：进格时 `backend-info` 已在主页取过，按家取的配置数据不再拿空值猜成 omk。
  * **顺带抓出一个一直没炸的雷**：`screens.js` 里六处重画写的是没 import 的 `draw()` —— 产物能跑只是 esbuild 把三个模块摊平进同一个 IIFE 作用域，源码层它是自由变量；换打包器或哪天撞名就是当场 ReferenceError，而台架只驱动切页、点不到那几颗按钮，所以它一路绿。改成照 `onToast`/`onReload` 的套路注册回调（`onDraw`），并新增 `tools/module-scope-check.mjs` 守这一整类：专查"用了兄弟模块的名字却没 import"（判据收窄到**我们自己的三个源文件互相之间**，浏览器全局与库组件不误报）。它第一版自己就踩了两个坑：import 的模块路径被字符串剥离替换成 `''` 后，要求 `[^'"]+` 会让整条 import 匹配不上、把 app.js 里每个 import 来的名字都误报；`catch (e)` 的形参不进声明集，`e` 也被误报 —— 都修了，并拿真雷（`draw`）当正对照。
  * **新断言全部过变异**：`node tools/mutate-ui-shape.cjs` 八条刀（自动同步挪出主页 / 主页塞 setTimeout / renderTheme 挪进主页 / 日志设置换序 / propsCards 不挂 / redraw 退回自由变量（这把同时要 module-scope-check 响）/ renderSettings 摘掉 export / keybox 卡挪走），每条要求**点名的那一条**断言响，不是"退码非 0 就行"；跑完逐字节还原。变异台第一版把 8 条真变异全读成"没响" —— ui-shape 的失败行前缀是"两个空格 + ✗"，按列 0 匹配 `✗` 一条都对不上。
  * 台架与文档同步：`verify.mjs` 的 `PAGES` 改四格、逐后端 / 读失败驱动改去 index 1（它们要的块在【后端】格）、互斥矩阵那屏留在主页；`replay-check.mjs` 冷启动判据从"文本长度 > 200"改成"长出三张卡"（md-list-item 的标题都写在**属性**里，textContent 数不到，落地页一换那条阈值就是碰运气），桥接自检那行改到【设置】格去读，主页钉 `生效 N 条`（来自真机 backend-info），主页/后端/设置三格都量二次进入耗时；README 界面节整段重写（顺带修掉两处更早的过期描述：`@material/web 2.5.0`、"图形语言是内联 SVG"）。
  * 清掉上一版结构留下的死代码：`app.css` 的英雄数字区块（`.hero*`/`.recent`/`.warn-card`/`.sk`/`@keyframes pulse`，MD3E 换版后就没有人用了）、`bridge.js` 状态对象里同样没人读的 `appsSrc`/`selectMode`/`selected`/`targetSet`/`targetBaseSet`/`logSig`（多选与撤销那套界面退役时留下的）。

* **模块改名 KeyLens**：`name=TS-AUTO-ADD` → `KeyLens`，`id=ts-auto-add` → `keylens`。按"凡是代表老模块的地方都换"执行，动了约 **500 处**：`TAA_*`/`_taa_*` 标识符 → `KL_*`/`_kl_*`（`KL_DIR` 一项就 108 处），后端目录里的运行时文件 `.ts_lock` / `.ts_ever` / `.ts_fingerprint` / `.ts_installed_last` / `.ts_daemon_pids` … 全部 → `.kl_*`，`/data/adb/ts_auto.*` → `/data/adb/keylens.*`，临时文件后缀 `.ts_auto.$$` → `.keylens.$$`，logcat tag `TS-AUTO` → `KeyLens`，界面标题与 README 的日志/路径段同步。
  * **老名字只剩三处必要地方**：① 清理老版本遗留在用户机器上的文件名（`taa_sys.txt`、`service.d/taa_resetprop.sh`、`/data/adb/ts_auto.*`）—— 按旧名才找得到；② 迁移函数的源路径与它扫的旧 glob；③ 更新说明与 GitHub 仓库 URL（仓库改名由人做，`zipUrl`/徽章等它改完再动）。
  * **不靠人眼保证不漏**：`node tools/name-residue-check.mjs` 扫全部 git 跟踪文件，白名单外的旧名一律退非 0。这道闸第一版把 `ts_auto` 全局放行，于是 README 里那些已经过期的 `/data/adb/ts_auto.log` 路径被一起放过 —— 改成**按文件豁免**（只有 core.sh / uninstall.sh / customize.sh 这类"必须按旧名找东西"的文件能用旧名），当场抓出 28 处。它自己也带正对照：往 `lib/props.sh` 塞一行旧锁名 → 闸门必须响且点名文件，跑完逐字节还原（在 `tests/legacy-migrate.sh` 里）。
  * **改名把运行时状态文件名也换了，所以必须有迁移**：`ts_auto.props_off` 存在 = 用户关掉了属性伪装，`.ts_installed_last` 是快照差分的基线，`.ts_ever` 决定"手动删掉的包不再回来" —— 丢了就是静默改行为。新增 `migrate_legacy_paths`（`lib/core.sh`），在 post-fs-data / service / webui 三个入口各调一次：只在新名不存在时 `mv`，所以幂等、也不会覆盖用户在新路径上写过的东西；按目录扫 `.ts_*`，不依赖 `detect_backend` 的顺序。`tests/legacy-migrate.sh` 抽的是真函数，钉住"搬到位 / 不覆盖已有新值 / 反复调用 no-op / 缺目录退 0 / 不带点的同名文件不被误搬"。
  * **id 变了意味着必须重刷**：管理器按目录名认模块，`/data/adb/modules/ts-auto-add` 与 `keylens` 并存 = 两套 `service.sh` 同时跑、各自监听、各自写同一份后端配置。README 新增一节写明"先卸旧再刷新"，以及**旧 id 的装机收不到自动更新**（`updateJson` 按 id 走）。本轮**没有**往设备推这一版：推过去就是在那台机器上造第二个模块目录。
  * 顺带修掉 README 一句现在说反了的话："本模块**不再修改安全补丁**" —— 新版界面三家都能改补丁级别（Tricky 写 `security_patch.txt`、TEESim 写 profile 的 `patchLevel`、OMK 写 `[trust]`）。
  * `tools/rename-keylens.cjs` 留下做重放：这种规模的机械改名，手改的结果一定是"改了我记得的那几处"。
  * 回放台架同轮补了一道**采集自检**：它曾经把 Git Bash 改写路径造成的满屏 shell 报错当成"真包名画到屏上"判全绿。现在必须先证明 16 条读命令都拿到该有的键、targets 128 条形状正常，才允许去驱动界面。

* **产物从 894 KB 降到 761 KB：同一份图标字体不再落三遍**。库里 `Outlined / Rounded / Sharp` 三个族名的 `@font-face` **指向同一个 `material-symbols-rounded.woff2`**（在 `dist/tokens.min.css` 里逐条看过），整份内联就是 50 KB 字节 ×3。现在只留 Rounded 那一条：组件内部一律写 `var(--md-icon-font-family, 'Material Symbols Rounded', …)`，Rounded 在链首；库里唯一把 Outlined 放第一位的是 `md-fab`，而它不在本界面的 import 列表里。
  * 守这个前提的是**运行时量测**，不是静态扫：`verify.mjs` 现在逐个元素取 computed `font-family` 的第一个族名，查它有没有对应 `@font-face`。静态扫试过，会被库里那两条**没人用的工具类规则**（`.material-symbols-outlined{…}` / `-sharp{…}`）绊倒，判成假阳性 —— 死规则不渲染，就不该判死。
  * 变异验过（`node tools/md3e-build/mutate-fontface-gate.cjs`）：把唯一那份 Rounded 也删掉 → 台架退码 1 并报「落空: Material Symbols Rounded×13」，同时正对照也塌（`home` 从 24px 变 65px）；还原后重新构建复跑回绿，并逐字节确认 `build.mjs` 回到原样。
  * 以后真 import 了 `md-fab`，这条会在台架响，而不是等图标在手机上变成字面词才发现。

* **`THIRD_PARTY_NOTICES.md` 之前整份是假的，按产物实测重写**。它写着 `@material/web 2.5.0` + `lit` + `tslib`，还说"Material Symbols 图标字体**没有**包含，界面用自己的内联 SVG" —— 换版之后这两句**正好都反了**：上机的是 `@materialwebunofficial/md3e-web` 1.0.14（`dependencies: {}`，没有 lit），而符号字体确实内联了。
  * 现在逐条对着产物量：`@font-face` 三条→一条、每条约 50 KB、`data:font/woff2` 出现 1 次、Roboto 的 `@font-face` 全部剥掉（库带五个 Roboto 文件，SIL OFL；管理器的 WebView 里网页字体不生效，实测退回系统字体）。旧包（`@material/web` / `lit` / `tslib`）挪到"上一版产物"一段，`tools/mwc-build/` 标成历史目录。
  * 补了 `md3e-web` 自己 `NOTICE` 的实质：它是 M3 / M3 Expressive 规范的社区非官方适配，token 与色角色源自 Google LLC（Apache-2.0），部分值派生自 AOSP AndroidX Compose Material 3。

* **界面换版：`module/webroot/index.html` 现在是 `webui/src` 的 MD3E 产物**（894 KB，MD3E Web 2.5 组件 + 内联符号字体子集，零网络依赖）。同一提交里把只对旧产物有效的三个护栏退役：旧 `tests/ui-shape.js`（79 条 grep `var KV_REQUIRED` / `.grp{}` / `id="p-func"` 的断言，新产物是 ESM 压缩过的，这些锚点全不存在）、`tests/ui-font.js`、旧台架 `tools/ui-cdp-check.mjs`；并把 `tests/ui-next-shape.js` **改名成 `tests/ui-shape.js`** —— 换版之后还叫 "next" 是个谎。
  * 顺序是早就定过的："换产物的那一个提交里同时退役旧的、提升新的，不留空窗"。反过来做会留下一个**绿但什么都不测**的套件：实测把新版直接 `--ship` 到旧护栏还在的位置，`ui-shape` 在第一条抽取就中止，79 条断言一条都没跑却仍然退 0。
  * `build.mjs` 改成 `--ship` 时**两条产物一起写**（`webui/dist/index.html` 与 `module/webroot/index.html`），`--check` 两条都比。以前 `--ship` 只写 webroot，于是 dist 停在上一版，而 `verify.mjs` 默认读的正是 dist —— 台架会在一份过期产物上判"全绿"。
  * CI 改成**循环跑全套**：`tests/*.sh` 一个不漏、五个静态闸门一个不漏。以前的 step 清单是手抄的，后来新增的十个套子（keybox-shape / patch-keywords / omk-apply-scope / teesim-overrides-write / tee-status-read / payload-last-field / omk-validation / teesim-profiles / backend-edit-scope / config-write）根本没进 CI —— 本地全绿、CI 只跑其中一半，这种"绿"最坏。自检单独成 job：runner 的 awk 是 mawk，与本机 gawk、设备 toybox awk 三家可能有差异，真差异要看得见，但不该因此把刷机包卡住不发。
  * CI 触发路径从 `module/**` 扩到 `module/** webui/** tools/** tests/**` —— 改了界面源码却不动 webroot 的情况，旧配置压根不会跑。
  * 自报缺口：CI **不重建产物**（要装 npm 依赖），所以"产物与源码同版"这条只能靠本地 `build.mjs --check` 加 `check-artifact` 的"每个源码文件都从入口可达"来兜。CI 里加了一个 step 把这句话印出来，免得以后误以为 CI 查过。

* **KV 形状对账闸：界面读的那个键，命令层真的会输出吗** —— `node tools/kv-shape-check.mjs`（纯静态，CI 可跑，不需要设备）。三份真源交叉比：`webui.sh` 里 `kv <键>` 的字面量 + `backends/*.awk` 里 `print "键="` 的字面量 = 命令层实际会输出的键集；再拿①界面从 parseKV 对象上读的每个 `x.<键>`（别名只在该变量声明所在的那段函数里有效）、②`KV_REQUIRED` 要求的每个键、③**台架假数据里的每个键**去对。任何一方出现命令层从没输出过的名字就退非 0。
  * 为什么要这么绕：`tee_status` 那次是**假数据与代码互相自证** —— 我按想象的键名写了 fixture，代码也按同一个想象读，两边一起错，逐页驱动看不出来。"假数据里有、命令层从不输出"这一条就是专门用来打断自证的。
  * 三处变异各验一次（界面键名改回小驼峰 / 假数据跟着改 / `KV_REQUIRED` 编一个不存在的键）→ 三次都退非 0 且点名对应那条：`node tools/mutate-kv-shape.cjs`。
  * 写这个闸自己踩到的两个坑也记在这儿：① 别名列表为空时 `(?:S\.env|)` 会留下**空分支**，空分支匹配一切，第一版因此报出 40 多条"界面读了 S.env.createElement"；② 右边界原来取"下一个常量的位置"，而 `WRITE_CMDS` 定义在 `KV_REQUIRED` **前面**，于是切到文件末尾，把 `S` 自己的字段（`tab:'over'`）当成要求键报假警。

* **验收台架改成"逐后端各跑一遍"** —— `node tools/md3e-build/verify.mjs`。假数据按 `?backend=tricky|teesim|omk` 切整套路径与条目语法（路径取自 `lib/core.sh:7-17`，显示名取自 `backend_name()`，条目形状按各家的 awk 分类逻辑生成），每家的块要画出**只有真读到那个键才会出现的值**才判过；再加一趟 `?fail=targets`，断言"读不到"报成错误行而不是空态。
  * 以前只跑默认那一家（omk），Tricky/TEESim 的分支等于没测过 —— 这次两处真 bug 都藏在那两条没测过的分支里。
  * 台架自身的两条变异由 `tools/md3e-build/mutate-verify.mjs` 代跑（改源码 → 重新构建 → 跑 verify → 逐字节还原 → 再构建再跑一遍确认回绿），不用手动备份。
  * `check-artifact.mjs` 顺手改两处：默认查**候选**产物 `webui/dist/index.html`（新版还没换掉 `webroot/` 里的旧界面，之前它一直拿旧产物报"3 项不通过"），字节门槛用 `statSync().size` 而不是 `html.length` —— 后者是 UTF-16 码元数，904 KB 的文件量出 347"KB"，看着像被截断。

* **命令层每写一行输出就 fork 一次进程**。Android 的 `/system/bin/sh` 是 mksh R59，**它没有 printf 内置命令** —— `type printf` 的答案是 `/system/bin/printf`（toybox）。所以 `kv() { printf '%s=%s\n' "$1" "$2"; }` 表面上一行代码，实际每行一次 fork+exec：真机现量**一行 13~21ms**，而 `status` 有 21 行、`env` 30 行、`backend-info` 23 行、`props` 每行还要再来一次 `getprop`，没有 `print` 的 shell（换 busybox/dash 时）由一次运行时探测退回 printf 老路；`backend_state` 从"echo 出去被 `$( )` 捕获"改成把结果放全局 `BACKEND_STATE_VALUE`（一次子壳约 40ms，status 三家各一次）。
  * **同一会话交替配对实测**（各取最快）：`status` 547 → **180ms**、`env`（缓存命中）733 → **301ms**、`backend-info` 992 → **606ms**、`props` 672 → **372ms**、`contract` 166 → **127ms**。合起来就是界面开屏那一趟四条命令并行（后台 `&` + `wait` 现量）从约 **1100ms**（等最慢那条）降到 **272~369ms**（三趟）。字节形状验过：`contract` / `env` / `backend-info` / `boot-hash` / `tee-status` / `props` 六条命令的输出与旧写法逐行相同（`backend-info` 61 行、`props` 17 行一字不差；`status` 那处差异是临时副本的 `module.prop` 描述还没被守护进程改写过，与本次改动无关）。
  * 新闸 `tests/kv-writer.sh`：从真源抽出 kv 定义块判"主路径是 print -r + 留了 printf 兜底 + 有 else"，两条变异（改回每行 printf / 摘掉兜底）都要求点名响且**先自证变异真的落地**；另钉 `backend_state` 走全局、`cmd_props` 不再逐行 printf。写这条闸自己踩到两个坑也记着：① `grep -n '^if print -r'` 现在有 kv/tsv 两处命中，不 `head -1` 就会把 sed 的范围写成乱码；② "命中 0 处"这类判据要先数一处必然非 0 的参照（`backend_state "$TEESIM_MODULE"` 恰好 1 处），否则判据瞎了看不出来。
  * ~~还剩的最大一块：`props` 每行一次 `getprop`~~ —— **这条已经用测量关掉了，别再试第五种**：2026-10-31 把第四种读法量了，`getprop 全量 | grep -E "^\[(k1|k2|…)\]: "` 一次成小表 = 270~297ms，与「17 次逐个 getprop」的 298ms 没有差别 —— dump 本身 115ms 是便宜，但过滤 1583 行的代价把省下的 fork 又吃回去了。四种读法（逐个 / 全量+`grep -F -f` / 全量+参数展开 / 全量+`grep -E` 一次）里没有一种赢，结论连同新数字写回 `prop_now` 的注释，免得有人再试第五种。

* **首屏改成"先画壳"，命令层把每次都要重跑的读量缓存起来**。
  * **界面**：boot 原先是"契约 + 基础状态 + 后端信息三条全 join 才让壳出来"，命令层慢 1 秒就是空屏 1 秒。现在契约一到就 `show()` 画壳（主页/功能菜单没数据时是那三格统计 + 分组行的骨架 `.sk-hero`），`status` / `env` / `backend-info` 在后台 join，启动页只在 `env` 到位（或 1200ms 兜底）后淡出。`loadBase()` 拆成 `loadStatus()` / `loadEnv()`（`ensure('base')` 仍是两者并行），桥接层第一次把"哪条命令回来了"分开记。verify 用 `?slow=status` 量两段：220ms 处 `#view` 已是骨架（3 格统计 + 3 行 + **0 张卡**），再等到启动页真的开始淡出（实测 opacity 0.12）时**再断一次"屏上看得见骨架"** —— DOM 里有骨架不等于看得见，第一版就是只查了 DOM、截出来的图还是整屏品牌页；到齐后换成真主页。这两条断言自带反面对照：串行版在 220ms 那个点连 `#view > .page` 都还没有。截图 `new-home-skeleton.png`。真机数据回放冷启动 **239ms**。
  * **量不出来就撤掉：`find_awk` 懒加载试过又回滚了**。上一版记录里的「status 800→563ms、backend-info 1020→750ms」是**两次不同会话的单次采样**，不是配对测量。这次把新旧两份命令层放在同一台机、同一次会话里交替各跑：`status` 旧 782 / 新 798ms，`backend-info` 旧 995 / 新 1002ms —— 没有差别。原因是 `find_awk` 本身只有约 9ms（一次调用 38ms，其中空 fork 基线就占 29ms），而 `backend-info` 迟早要用 awk，懒加载只是把同一笔钱从 `use_backend` 挪到消费点。改动（`use_backend` 里三处赋值改空 + 三处 `[ -n "$AWK_CMD" ] ||` 守卫）**全部撤回**，`lib/backend.sh` 回到与 HEAD 逐字节相同。留着的是量得动的那一条：`env` 缓存。
  * **命令层 `cmd_env` 加磁盘缓存**：`/data/adb/keylens.env.cache`（`600`，TAB 分隔，键 = `v1|MODDIR|module.prop mtime|/system/build.prop mtime`），命中就复用 15 个静态字段 + 3 格 FRRO（resetprop / awk / base64 命令行、ino 模式、品牌与安卓版本、状态栏高度…），`sys_dark` 每次仍现量 `dumpsys uimode`；FRRO 取色只在**路径或 mtime 变了**才重新 base64 编码；慢的那条 `dumpsys wallpaper` 只在没有 FRRO 时才跑，而便宜的 `settings get secure theme_custom_color` 永远照读 —— 它是"我们的解析器认不出这张 overlay"时的唯一退路（第一版为了省时间把 seed 整条跳过，等于把退路一起省掉，改回来了；配对量过这笔钱是 ~38ms：留退路 712ms / 不留 674ms）。缓存只在内容变了且目录可写时才写（tmp + `mv -f`）—— 主机上跑台架不会留下任何文件，卸载脚本把它和 `.tmp.<pid>` 一起删。**配对实测（同一会话交替 5 次）**：`env` 线上旧版平均 **1102ms** → 缓存命中平均 **741ms**，冷缓存 1511ms；输出与线上旧版**同键同值**（把两份 `env` 拉回主机逐行比：除 `webui_sh` 因跑的是临时副本路径而不同之外，19 个键一字不差）。
  * **replay 那条"exec 调用 ≥6 次"是个坏判据**：假桥接对形状错的调用会**多记一行**（"丢给真机也会静默不回调"），所以计数式门槛对真正的坏情况反而更友好。换成按命令名点名："契约 / status / env / backend-info 四条都真回了话"，并在整趟驱动结束后要求"界面问过的命令台架都答得上"（静默不回调的行数必须为 0）。本轮改成并行后 exec 从 6 行降到 4 次调用 —— 这正是旧判据会把一次真改动读成退步的例子。
  * **`tools/module-scope-check.mjs` 的 strip() 坏过，且坏得很安静**：它用四条链式 replace 摘注释与字符串，而 `String(arg).replace(/'/g, "'\\''")` 里那个**正则字面量的引号**不在摘除范围，从这一点起所有字符串配对整体错位 —— 表现为报假警（"bridge.js 用了别的模块的名字 `target`"，其实是 `'target.txt'` 的后半截），实质是把错位之后的真代码当字符串吃掉，那段里的真·未 import 引用一条都不响。改成一遍扫：块注释 / 行注释 / 三种引号字符串（认反斜杠续行）/ 正则字面量各成块摘掉，正则按"前一个有效字符"判定（`(`、`,`、`=`、`:`、`return` 等之后才算正则，`)` 之后算除号），扫不到闭合斜杠就退回除号、不吃行。新闸 `tools/mutate-scope.cjs` 四条变异各验一次：真阳性（screens 用 app 的 `draw()`）、**变异下在带引号的正则之后**（证明那段现在看得见）、URL 与注释里的英文撇号不得误报、除号不得吃行 → 4/4 按预期。
  * **CI 静态闸门清单里躺着一个手打的 `\n`**：`… tools/name-residue-check.mjs \n tools/klpatch-init-check.cjs; do` —— shell 把 `\n` 当字面量，多出一个词 `n`，本地按同一条 shell 复现得到的是 `[n] → 退非 0 → fail=1`，也就是这一步每次都红（GitHub 上的 run 记录没查：这个会话没有 gh 凭据）。同时 `module-scope-check.mjs` 从来没进那份清单，现在补进它和 `mutate-scope.cjs`。

* **每次调用的固定地板砍掉一截：root 检查不再 fork，写命令的实现改成懒加载**（"能优化就尽全力去优化"）。先把地板拆开量（同一份 98KB 脚本，真跑中位数 142ms，把每一行都换成 `:` 空操作只要 62ms，空脚本 26ms）：**读+lex 约 36ms，把两百多个函数定义建出来约 80ms** —— 也就是说"脚本有多大"本身就是每条命令都在付的钱。两处下手：
  * **root 检查**：入口原来是 `[ "$(id -u)" -eq 0 ]`，而这个 shell 里 `id` 是外部命令 → 一次 fork+exec。改成读 `/proc/self/status` 的 `Uid:` 行（纯内置，取第一个数字段 = real uid），文件读不到或没有那一行时**退回 `id -u`**（宁可慢也不能不检查）。新套子 `tests/root-check.sh` 抽真源跑正反两面：Uid=0 放行、Uid=1000 拒绝、多个 id 取第一个、没有 Uid 行 / 文件不存在都必须走兜底（用桩 `id` 证明那条路真走到了），三条变异（不截数字段 / 非空就当 root / 摘掉兜底）各自都要点名响。
  * **写实现搬出去**：19 个只有写命令才用的实现（949 行 / 42.8KB，占原脚本的四成）搬进 `module/lib/write.sh`，`webui.sh` 只在命令名命中 `KL_WRITE_CMDS` 时 source 它。搬运用脚本做（`tools/split-write.mjs`：每个函数必须恰好命中一次、注释块跟着走、行数对不上就拒绝落盘），逻辑一个字节没改。新闸 `tests/write-lazy.sh` 钉这个边界：命令层那张表与界面 `bridge.js` 的 `WRITE_CMDS` **逐条相同**（20 条）、写实现只被分派表调用（读路径一处都不许引用）、`common.sh` 不许把 write.sh 加进加载清单（那等于白搬且没有任何一条断言会变红）；三条变异 + 一条"原样对照组"都按预期。
  * **配对实测**（同一会话交替各 15 次取中位数）：`contract` 127→**91ms**、`status` 82→**65ms**、`env`（缓存命中）230→**197ms**、`backend-info` 618→**561ms**、`props` 528→**496ms**、`targets` 283→**242ms** —— 每条命令省 17~57ms。七条读命令的输出与线上版**逐行相同**（`targets` 129 行、`backend-info` 61 行一字不差）。写路径在真机上验过：`props-boot-hash "不是一串十六进制"` 被参数校验挡下（退 1，没写盘），`keybox-save ""` 函数在位 —— 即 write.sh 确实被加载了。
  * **顺带撤回一个我报过的数**：上一条消息里说 `$(id -u)` 一次 68ms，那是错的。那个数来自一台把 stderr 丢进 /dev/null 的量测台 —— 它的变异版因为 sed 转义把参数展开写坏了，脚本在第 42 行就"需要 root 权限"退出，**少干了 68ms 的活**而不是省了 68ms。真数是 **9~37ms**（新旧两份完整命令交替跑、并且比对输出，跑不完就会露馅）。同一个坑的教训写进了 `tests/write-lazy.sh` 的注释：量测台必须自证"被测的东西真的跑完了"。
  * 5 个套子（keybox-shape / omk-apply-scope / omk-validation / patch-keywords / teesim-overrides-write）与 2 个静态闸（ui-shape / kv-shape-check）改成看"命令层整体"而不是单个 `webui.sh`：实现搬家之后只读一个文件会集体报"抽不到 case 分支"（kv-shape 一次报 34 处假警）。共用入口是 `tests/lib/kl-src.sh`（拼一份完整源码给套子，放在 `tests/lib/` 里所以不会被 CI 的 `tests/*.sh` 当成套子跑）。

* **写路径与热路径的静态账：`backend-info` 再去掉 71ms**（"你自己再检查优化"）。先补一个仪器：`fork-budget` 式地数每条命令实现里有多少次 `$(子壳)` 与外部命令行 —— `backend_info` 15 处子壳、`env` 20 处、各条写命令 10~20 处外部命令。挑了关键路径上确定能省的四处置换：
  * 两个 OMK pid 文件的 `$(cat …)` → 内置 `IFS= read -r … < 文件`；
  * `$(pidof keystore2 | awk '{print $1}')` → `set -- $(pidof keystore2)`（少一个管道成员）；
  * `kv backend_name "$(backend_name)"` 与 `bname=$(backend_name)` → 新增 `backend_name_into`（把显示名放进 `$KL_BACKEND_NAME`，不输出），`backend_name` 保留成它的 echo 包装给 `$(backend_name)` 的老调用方；
  * 一次**自己差点改坏**的记录：本想顺手把 `ver=$(sed -n 's/^version=//p' "$mdir/module.prop" | head -n 1)` 换成 `mod_prop version` —— 但 `$mdir` 是**当前后端**的模块目录（`module_version=1.2.5-17b0eb6` 是 OMK 的版本），而 `mod_prop` 读的是我们自己的 `$PROP_FILE`，换了就会把本模块版本号当后端版本报出去。已回退并在原地写了注释；逐行比对正是为这种错准备的（换了之后 `backend-info` 那一行就会不一样）。
* **配对实测**（同一会话交替各 15 次取中位数）：`backend-info` 588 → **517ms**（省 71ms）、`status` 206→201、`targets` 239→230。七条命令（`status/backend-info/boot-hash/env/targets/apps/log`）输出**逐行相同**，含 `omk_keymint_alive`、`omk_injector_alive`、`omk_keystore_pid`、`module_version`、`target_entries` 这几行最容易被改坏的。
* **顺手纠正一处我自己写过的成本模型**：`$(子壳)` 并不恒值 40ms —— 40ms 那次量的是 `$(backend_state …)`，而它内部含一个外部 `printf`，等于"子壳 + fork"。纯内置的 `$(backend_name …)`（内部只有一次 printf）实测只值约 5ms，所以 `status` 这一轮只动了 5ms。**结论：别拿"每次 fork 20~40ms"当定律去推算收益，只有同会话交替配对的整命令数算数。**
* **滚动那一层：加了仪器，然后发现自己的假设是错的**（"那你测试吧"）。给 `tools/replay-check.mjs` 补了一条真触摸甩动的滚动量测：CDP `Input.dispatchTouchEvent` 在 417 视口上甩两下，同时采 rAF 帧间隔、`longtask` 条目，以及 `Performance.getMetrics` 的累计 `LayoutDuration + RecalcStyleDuration`（滚动前后作差）。
  * 假设是：滚动处理器每帧读 `document.documentElement.scrollHeight` 判"是不是长页"，而同一帧里先 toggle 过 class → 强制同步重排 → 掉帧。**量下来不成立**：真机 129 行数据、4 倍降速下，两趟甩动期间布局+重算样式总共 **11.3ms**（约 70 帧，摊到每帧 0.16ms），`>34ms` 的帧 **0/132**，长任务 **0** 个，p50 16.6ms / p95 32.8ms 就是 60Hz 的 1 帧与 2 帧。所以**没有改代码** —— 为一个量不出差别的地方动渲染路径，正是这轮之前刚撤回过的那类事（`find_awk`）。
  * 两个仪器自身的坑，都写进了注释：① 帧间隔被 vsync 锁住，1× 与 4× 降速量出来一模一样（都是 p50 16.6 / p95 33），**主线程变慢的表现是丢帧不是间隔变长**，所以只量帧间隔等于没量；② `Performance.getMetrics` 在 `Performance.enable` 之前返回空表，第一版因此读出"布局 0.0ms"并差点把它当成"没有强制重排"的证据 —— 现在有一条前置断言要求四项计数器存在且累计 > 0（当场读出 Layout 231ms / Recalc 362ms / Task 1434ms 才算仪器会响）。
  * **台架证不了的那一半**：KernelSU 的 WebView 没开调试口（设备上 `@chrome_devtools_remote` 属于 `com.microsoft.emmx`，不是管理器），所以"你屏幕上真实掉帧率"只能从系统侧取 —— `dumpsys gfxinfo me.weishu.kernelsu` 可用（现量：累计 11090 帧、janky 1.20%、legacy 7.38%），归因到名单页需要一次"清零 → 你甩几下 → 读回"的配合。
  * **这一半现在也量完了，结论是"不用改"**（他解锁后全部步骤我自己驱动：进名单页 → 甩 12 下 → 读回计数）。
    真机 129 行名单页、`dumpsys gfxinfo me.weishu.kernelsu` 清零后测：**778 帧里 janky 4 帧（0.51%）**、
    50/90/95/99 分位 = 7/10/10/**15ms**（60Hz 一帧是 16.6ms）、**Missed Vsync 0**、Slow UI thread 1。
  * 有一个数看着吓人：`High input latency 704/778`。**它是 adb 注入触摸的产物，不是界面的问题** —— 同一套
    注入手法打在管理器自己的**原生**列表上做对照：734 帧、janky 0.95%、p99 17ms、Slow UI 5，而
    `High input latency` 是 **809/734**（比 WebView 还高）。所以那一格量的是注入路径，不是这一屏。
  * 顺带的结论值得记：这个 WebView 页在**每一项**上都不输托管它的原生列表（jank 0.51% vs 0.95%、
    p99 15 vs 17ms、Slow UI 1 vs 5）。**"不丝滑"如果还有，那不在滚动这一层** —— 剩下的只有打开到
    数据填齐那约 450ms（已压三轮）与写命令本身的耗时。量完清零的 gfxinfo 只是调试计数，无副作用。



#### 修复

* **按 pid 收进程前先证明"这是我们的"**（余账第一项）。守护进程的 pid 名单是上一次运行写下的，隔一段时间/重启后那些号可能已经属于别人，而旧代码是 `kill -0 $pid && kill -9 $pid` —— pid 复用时会杀掉不相干的进程（极端情况是 zygote）。现在统一走 `core.sh` 的 `kl_kill_pid`：`/proc/<pid>/cmdline` 里认得出本模块（`keylens` 或改名前的 `ts-auto-add`/`ts_auto`）才动，认不出就记一条 warn 并拒绝；死 pid / 垃圾内容 / 空串都直接跳过。**"杀进程"与"等锁"两边默认值故意相反**：杀要"确认是"，等锁则"看不出来也算活着"（宁可这次不写也不拆别人的锁），`lib/lock.sh` 的 `kl_lock_holder_alive` 改成共用同一份 `KL_OUR_MARKS` 清单 —— 升级前起的守护 cmdline 里还是旧名，只认新名会把它当成别人的进程。
  * 顺带修掉一个更严重的问题：`uninstall.sh` 的 pid 名单以前只收 Tricky/TEE Sim 两个目录，**OMK 机器上卸载会留下守护进程**，它还在按名单改 `injector.toml` —— 用户卸了模块，配置却继续被改。现在按 `KL_BACKEND_DIRS` 逐个收。
  * 新闸 `tests/kill-scope.sh`（16 条）：不相干的进程必须活着、自己的（新名与旧名）必须杀掉、死 pid/垃圾/空串不报错，变异把"证明"摘掉后不相干的进程当场被杀才算①不是空转；静态另钉"两处不许再退回裸 kill"并自带正对照。真机侧 `uninstall.sh` 那一份没有部署路径（只在卸载时跑），改动随下次刷机生效。

* **`module.prop` 的 description 改成"改名落盘"**（余账第二项）。旧实现 sed 到 `tmp.$$` 之后又 `cat "$tmp_file" > "$prop_file"` —— 那一步照样先截断再写，写到一半掉电/被杀就留下空文件或半截 `module.prop`，管理器里整块模块显示成坏的；而且 tmp 这一步白做。现在 `mv -f` 原子改名，改名后再把原权限 `chmod` 补回去（改名会带上 tmp 的、umask 077 下的 600）。新闸 `tests/module-desc.sh` 钉 description 替换、其它行与 id 不丢、无 tmp 残留，外加静态"落盘不许退回 cat 覆盖"与它的正对照；权限那条在 MSYS 上验不了（chmod 敌不过 umask），台架会明说"跳过/没测到"而不是假装通过。

* **备份与回滚中心**（加功能第一批的第三件）。模块每次覆盖后端文件前都会留 .bak（keybox / config / injector / overrides / security_patch），但一直看不见也用不上。新增只读命令 \`backups\`（名称/字节/mtime/对应文件，只列**当前后端**的）与写命令 \`backup-restore\`：只认一张映射表里的名字（不接受任意路径）、空备份拒绝（否则"回滚"会把目标清空）、回滚前先把当前文件存成 \`<名>.pre-restore\`（可撤销）、落盘用**目标文件**的属主与权限（OMK 的 injector.toml 属于 keystore:keystore，cp 成 root 会让 OMK 读不了）、keybox 回滚前另过一遍结构校验。界面在设置页：列时间/大小/对应文件，「回滚」是两段式（第一下变"再点确认"，4 秒自动撤销 —— WebView 里的 confirm() 不可靠）。台架：\`tests/backup-restore.sh\` 8 条（含"去掉非空校验后空备份真的清空了目标"的变异）、ui-shape 1 条、verify 点上屏断言、变异台 42 → **43 把**。真机 \`backups\` 读数是设备上真实的三个 .bak。

* **一键体检（doctor）**（加功能第一批的第二件）。用户说"不生效"时最费时间的是判断坏在哪一层，所以按依赖顺序逐层查 11 项：权限 / 后端识别 / 守护进程（只数 cmdline 认得我们的）/ 目标文件可写 / 名单条数与已装数（**只比数量**，文案里写清"可能只是你手动排除过"）/ keybox 结构（复用 keybox_check.awk）/ 属性伪装对照 / 启动哈希 / 监听工具 / 并发锁 / 日志。每项给 ok/warn/bad/**skip** 加一句"下一步"，汇总走 kv（checks/bad/warn/skip），行是 TSV。**只读**：不写文件、不重启后端。设置页一张卡可重跑，结果留在 S.doctor 里切页不丢；skip 不涂绿（涂绿会让人以为"这项也查过了"）。真机实测 11 项、902ms，读数：权限 ok、OMK 1 个进程、已装 127 · 名单 130、keybox 结构通过、属性对照全一致、监听 inotifyd、锁空闲。台架：ui-shape 3 条、verify 一条上屏断言（点「运行体检」→ 11 行、名单行是 warn 档、有汇总句）、变异台 41 → **42 把**（把 bad 档染成绿必须点名）。

* **日志页加关键字过滤**（加功能第一批）。搜包名/错误词/命令名，只重画日志台；匹配按**显示出来的文本**（渲染时剥掉的 emoji 不参与），查询词存在 S.logQuery 里，整页重建或重新进入都不丢；没有匹配时提示"没有匹配「x」的行（N 行里）"。
* **日志页切级别芯片只重画日志台**（余账最后一项）。以前 `S.logFilter = v[0]; redraw();` 整页重建 —— 60 行日志、每行三个节点重造一遍，滚动位置与焦点一起丢。现在抽出 `paintLogRows(console_)`，芯片选中态就地切换（`selected` 属性），只换日志台的内容；`tests/ui-shape.js` 钉"`paintLogRows` 至少两处调用"，`mutate-ui-shape` 第 40 把刀把其中一处改回 `redraw()` 必须点名。

* **界面四条：假数、假承诺、整页重建吃掉输入、闸的盲区**（全量复查第三项）。
  * **`undefined 个进程`**：`status` 那一次读失败时，功能菜单与自动同步页都写的是 `st.daemon_alive + ' 个进程'`，屏幕上就是「undefined 个进程」；而红态判据 `=== '0'` 又不成立，于是同一行"undefined"还配着绿色 ok。`daemon_alive` 是**三态**（读不到 / 0 / N），新增 `daemonLabel()` 与 `daemonDown()` 两个出口，界面不再自己拼。同族的还有两处：菜单里 `props_masking === 'on' ? 已开启 : 已关闭`（读不到时报"已关闭"）与主页那颗**切换键**——它得先知道现在是开还是关才知道该发 `props-on` 还是 `props-off`，以前拿"当成关"补默认值，用户点下去动的可能是他没打算开启的写入；现在读不到就不给那颗键，主页状态条与状态行的"开/关"同样多出 `?`。`target_exists` 未知时也不再尾随"不可写"。
  * **超时那句谎话**：`failText()` 写的是「命令超时，结果未知；**已重新读取当前状态**」，而 `write()` 的失败分支只 toast、谁都没重读（读取失败那条路复用同一个函数，更没重读）。现在文案只说"结果未知"，重读由 `write()` 在超时时真的做一次 `reload()` 并把话补全（「正在重新读取当前状态」）——超时不等于没写成，命令可能在守护进程那边跑完了。
  * **写入/重画不再吃掉正在输入的表单**：`reloadAll()` 与所有 `redraw()` 都整页重建，草稿以前一并抹掉。OMK 那一页有 `config.toml` 与 `injector.toml` 两份表单，存一份另一份正在粘的就没了；keybox 页粘完整份 XML 再点一下 profile 芯片也一样。新增草稿机制：控件登记 `data-ek`（key = 命令 + 字段），`draw()` 在**同页重建**前 `captureEdits(prev)`、**换页**时 `clearEdits()`（草稿只在本页内活着，不会哪天回来冒出一周前的半截东西），`fieldKey()` 建控件时回填，保存成功只 `dropEdits(cmd)` 清那一条命令的。配套修掉一个会让草稿变成"没有改动"的坑：`form()` 的变更基准改用**服务端值** `cur`，不再用回填后的显示值。
  * **`tests/ui-shape.js` 的"每个写命令都被闸门拦住"看不到 6 条**：它只 grep `write('x'`，而 `form(spec, fields, cmd, …)` 交给 `write()` 的是**变量** —— 五条 payload 写命令（`teesim-save` / `teesim-save-overrides` / `omk-save-injector` / `omk-save-config` / `tricky-save-patch`）加属性开关那两条三元式选的命令，全在盲区里。现在扫法改成：先剥注释（源码注释里就有 `write('…')` 这种形状）、再按引号/括号深度切出每个调用点的第一个实参并取出其中所有命令名字面量（覆盖 `'x'` 与 `a ? 'y' : 'z'`），然后找出"把变量转手给 write()"的辅助函数（`form` 这一类）并扫它所有调用点的对应位置；辅助函数体内那个转手点本身不算调用点。同时修了 `WRITE_CMDS` 的解析（以前按行拼接的续行 `\` 会被当成命令名混进集合），并加反向断言"清单里不许有界面根本不调的命令"——`restore-app` 是唯一例外，界面增删一律走批量版，豁免连理由一起钉住。现在界面可达的写命令 **19 条全部有闸**。
  * **验收**：`ui-shape` 新增 14 条静态断言；`mutate-ui-shape` 从 33 把扩到 **39 把**（`daemonLabel` 退回两态拼接、`failText` 谎话改回来、摘掉 `if (r.timeout) reload()`、摘掉 `captureEdits(prev)`、把 `init` 基准换成回填值、**把 `omk-save-config` 从 `WRITE_CMDS` 删掉**——最后这把就是那条盲区的证据，旧版一声不响，现在必须点名），还原后逐字节回到原样；`verify.mjs` 加三条上屏判据：`?fail=status` 那一屏报"运行状态读不到"且没有 `undefined`、TEESim 配置页改一个 `md-text-field` 后点 profile 芯片触发同页重画、草稿逐字回填，并补一条**正对照**（status 正常时同一判据必须看得见「1 个进程」——否则 `unread=false` 分不清"没显示读不到"和"探针根本看不见行"）。
  * 台架踩到的两个仪器坑记在这里：① `md-list-item` 的文字走的是**属性**（`headline` / `trailing-text`），渲染在 shadow 里，`view.textContent` 读不到 —— 第一版判据因此把"行存在"读成"行是空的"；② 构建产物把中文写成 `\uXXXX` 转义且是**大写**十六进制，`grep -c '运行状态读不到'` 与 `grep -c 'u8fd0'` 都恒 0，要 `grep -aci 'U8FD0'` 才数得到（又是"0 命中先证仪器能开火"那一类）。

* **卸载：该删的按前缀一次收全，不该删的一个不碰**（全量复查第二项，含 rules.txt 归属）。旧的 `uninstall.sh` 是一张手抄的文件名清单，而写文件的地方散在 `lib/` 与 `webui.sh` 里 —— 加一个新临时名没人会回头补一行。实测漏掉：`.kl_keybox.$$`（**里面是解码后的 keybox 私钥材料**）、全部 `.kl_save.$$ / .kl_mode.$$ / .kl_ov.$$ / .kl_prof.$$ / .kl_excl.$$ / .kl_drop.$$ / .kl_restore*.req.$$ / .kl_remove.$$` 临时件、改名前那代的 `.ts_*`、`v2.2.19.4` 的 `.last_month`，以及 `KL_BACKEND_DIRS` 里的第四个目录 `/data/misc/keystore/omk` 本身。现在改成按前缀 `rm -rf "$dir/.kl_"* "$dir/.ts_"*`，目录清单直接从 `core.sh` 的 `KL_BACKEND_DIRS` 取（以后加第四家，卸载自动跟上），另收我们写给 OMK 的 `restart.*` 请求。
  * **同时收手两件越界删除**：① `*.bak` —— 那是我们覆盖后端文件前留的回滚副本，旧版会顺手删掉 `injector.toml.bak` 与 `security_patch.txt.bak`；设备上现在真躺着 `config.toml.bak / injector.toml.bak / keybox.xml.bak`，最后一个可能是用户花钱买的上一份 keybox，删掉等于销毁他唯一的回滚件。② `rules.txt` —— 上一版本模块的"常驻列表"，用户能手编；而 `/data/adb/tricky_store/rules.txt` 这个名字对 Tricky Addon 那类分支**是它自己的配置文件**。现在的模块既不读也不写 rules.txt，再按路径删就是替别人的模块做决定。同一段里 `pkill -f` 早就学会了必须带上我们自己的绝对路径，删除行却一直在用裸路径 —— 两边标准统一成"证明得出归属才动"。
  * **新闸 `tests/uninstall-scope.sh`（8 条）**：不是 grep 文本，是在沙箱里造出 22 个自家文件 + 14 个别人家的文件、跑一份**只改了路径**的 `uninstall.sh`，再看文件系统剩什么；自家 22 个必须一个不剩，别人家 14 个必须**逐字节原样**（只看"名字还在"挡不住被改写）。夹具自己会自证"每一条都真造出来了"（这一版就漏造过一个 `teesim/rules.txt`，被变异段的"在场 2/3"当场抓出来）。变异把旧版那两行 `rm -f "$TS/rules.txt" "$SIM/rules.txt" …injector.toml.bak` **插在 `exit 0` 之前**再跑一遍（追加到文件尾等于没执行，这类假阳性本项目踩过），三条目标确实消失才算②有牙；变异版同时仍清完自家，证明①②互不遮蔽。另有静态断言钉住"删除行里不许再出现 rules.txt / *.bak"、"必须走前缀 glob"、"目录清单与 `KL_BACKEND_DIRS` 挂钩且数到 4 个"。
  * 设备现状核对（只读）：`/data/adb/omk` 里属于我们的只有 `.kl_daemon_pids.list / .kl_ever / .kl_fingerprint / .kl_installed_last` 与三个 `.bak`；OMK 自己的 `injector-daemon.pid / keymint-daemon.pid / injector.payload / omkdata` 都不带 `.kl_` 前缀，glob 碰不到 —— `injector.payload` 我们只读不写（`webui.sh:662`），确认归 OMK。

* **并发锁改成"等不到就拒"，守护侧同步补有界重试**（全量复查第一项）。旧 `acquire_lock` 等满 `LOCK_TIMEOUT` 就 `rmdir` 再 `mkdir`，而锁目录平时是空目录、`rmdir` 对空目录**会成功** —— 守护进程正在写 config.json / target.txt / injector.toml 的那几秒里，界面一句"加锁成功"就把它的锁拆了，两边同时做整文件读-改-写；表现是偶发丢更新且日志一个字都没有，更糟的是上一任随后 `release_lock` 还会把接管者那把再拆一次。现在锁目录里记持有者 pid，接管要有证据：`kill -0` 活着 **且** `/proc/<pid>/cmdline` 认得出本模块（pid 会复用，只看存活会把不相干的进程当成持有者、从此永远抢不到锁）；拿不出证据就退非 0，且不许动别人的锁。`release_lock` 只放自己拿的那把。调用方本来就全写了 `acquire_lock … || return 1` / `webui_lock || return 1`，所以"拒"这条路是通的：界面侧等 6 秒后拿到的是已有的那句「守护进程正在写入，请几秒后再试」，不再覆盖守护进程的写入。读路径不取锁，所以列表/状态照常，不会变成"暂时读不到"。
  * **改完多出来的新失败点**：`service.sh` 的 `dispatch_sync` 里 `acquire_lock "$LOCK_DIR" || exit 1` 从"几乎走不到的分支"变成活的分支 —— 后台那一趟同步被整个跳过，而指纹没推进，只有下一次 `packages.list` 变化才补得回来（用户可能不再装应用，那就永远不补）。现在按 `SYNC_RETRY_MAX=3` 轮重试（每轮内部仍等满 15 秒、间隔 10 秒），全失败才收口，并把"这一趟跳过 + 下次文件变化会自动补"写进日志而不是悄悄 exit。防抖窗口内的重复触发仍合并，重试期间新事件再起一个子壳也是安全的：拿到锁的那个写完指纹，另一个被 `do_sync` 的指纹比对判成"与上次一致"。
  * **两条新闸**：`tests/lock-steal.sh` 11 条（持有者活着→拒、拒绝时不破坏别人的锁与 pid 记录、非持有者解锁无效、死锁/无记录锁可接管），变异按旧版的真实形状（**空**锁目录、没有 pid 文件）跑，必须真能抢到才算"活着→拒"那条不是空转；`tests/sync-retry.sh` 12 条（重试满 3 轮 / 无锁时 `do_sync` 一次不跑 / 放弃时日志同时含"跳过"与"packages.list" / 第 2 轮拿到锁就停且不产生噪音 / 防抖仍合并 / 静态不许再出现「拿不到锁就 exit」），变异=把实现改回旧那一句，读数 1 轮 / 0 条日志。两条都从 `module/` 里抽真源，不抄写。

* **修掉设备上整个写路径：`${AWK_CMD:-awk}` 那次批量替换吃掉了两行行首的 `$(`**（全量复查里 `sh -n` 抓出来的）。上一轮把裸 `awk` 换成 `${AWK_CMD:-awk}` 时，`prof=$(awk …)` 与 `sc=$(awk …)` 两行变成了 `prof=${AWK_CMD:-awk} …)` —— 替换把 `$(` 一起吞了。后果不是"这两个函数坏了"而是 **`lib/write.sh` 从解析阶段就失败**，而它是 19 个写命令的懒加载实现：界面上每一个写入都只得到「无法加载 lib/write.sh」，而 `status`/`env`/`contract` 这些读路径照常工作，所以打开界面完全看不出事。真机证据：`webui.sh contract` 退 0，`webui.sh restore-app 'not a pkg'` → `write.sh[180]: syntax error: unexpected ')'` + 退码 1。
  * **为什么满绿的自检没抓到**：命令层的套子几乎都是"按 `^cmd_x() {` 抽一个函数出来 eval"，坏行不在被抽那一段里就永远不响；`tests/write-hygiene.sh` 数的是 `AWK_CMD:-awk` 出现几处（≥4），而那两处坏行恰好把它喂饱了。CI 里本来有 `sh -n module/lib/*.sh`，但它只在 push 时跑，本地攒了两百多个提交没推 —— 这道闸从未在本地执行过。
  * **补的闸**：`tests/sh-syntax.sh` 把 `sh -n` 挪进 `tests/*.sh`（本地一条 `for t in tests/*.sh` 就带着它）。清单由 glob 推出 17 个机上文件并要求 ≥12、`lib/write.sh` 与 `webui.sh` 必须在列，防的是"清单自己数瞎"；变异对照原样种回当年那处损坏（真源命中 1 处 / 副本 1 处 / 两文件确有差异三条同时成立才算落地），副本必须退非 0。端到端也真验过一次：往工作区注入故障 → 闸点名 `module/lib/write.sh` 退 1 → 还原并逐字节比对相同。

* **逐个核对 WebUI 写入口的接线，抓出 `props-boot-hash` 的参数形状错了**（"检查一下是否真的接入"）。界面把 digest 先 `b64()` 再发，而命令层 `cmd_set_boot_hash` 收的是明文十六进制或 `-`：真机上点「保存并应用」只会得到"哈希必须是 64 或 128 位十六进制"；留空取消恰好因为空串等于"不带参数"而能用。改成直发明文；命令层在读回不一致时补 `apply_note`，界面不再把"已保存"说成"已应用"。其余写入口逐条对过（名单增/删、`set-mode`、Tricky 补丁保存/删段、TEESim profile 增删、overrides、OMK 两份 toml、keybox、属性开关/立即应用、同步、清日志、OMK 重载），命令名、参数编码与 payload 键名均一致。
  * **加静态闸**：`tests/contract-pair.sh` 现在从 `screens.js` 抽出所有 `write('命令', …)`，要求命令在 `KL_COMMANDS` / `WRITE_CMDS` 里，并把"允许直发 base64"的命令钉成清单（`keybox-save`、`omk-save-injector` 与五条 payload 写命令）。先跑未修版 → 点名 `props-boot-hash` 退 1；修后全绿。demo 台架不过桥、真机又没人逐颗按钮点，这类"按钮在、参数形状错"以前谁也拦不住。
  * 全量自测：23 套 shell、9 道静态闸、`build.mjs --check` 全过；产物随之重建。

* **不用整机重启也能轮换：`ksud soft-reboot` + 真机补齐最后三块**（"你不是可以单单重启进程吗"）。验证出来的边界：从 adb 起的后端 daemon 活不过会话、也不会被开机阶段接管，所以"只杀进程"不够；**`ksud soft-reboot`（用户态重启，内核 uptime 不变）** 会重跑 init 与模块 service 阶段，这才是等价于"重启那几个进程"的做法。三轮用户态重启完成：
  * **Tricky 真启动（OSS v3.1.0）**：`tee_status` 只有一行 `teeBroken=true` —— 老格式；界面的 AUTO 解析只认四行 `status=…`，于是显示"无法判定"。已加 `teeBroken` 回退（true→证书生成、false→叶证书、unknown→不判定），状态行写出回退理由；真机上 AUTO 卡现在显示"证书生成"，回放按真机 tee_status 断言这条。
  * **keybox 替换（真机）**：同字节重写 → `saved=1`、sha 不变、生成 `.bak`、权限收到 600；塞坏内容 → 拒绝且文件不动。
  * **TEESim overrides 写回（真机）**：`attestationSecurityLevel=2` 写入并读回、清空回未设置，`overrides.json` 由无到有再到 `{}`；**编辑非默认 profile**：新建 `ktest2`、写 `mode=generation`、读回 default=patch / ktest2=generation，再删除。
  * **顺带修一个我自己引入的回归**：软重启后真机名单涨到 137 条，图标分批到货时整页重画把 16 条/批的分批反复打断（回放抓到列表停在 16 条）。改成原位替换首字块（`data-base` + `swapIcons`），不再重画。
  * **收尾状态（已核对）**：`backend=omk`、OMK daemon 在跑、TEESim/Tricky 模块与它们的 `/data/adb/*` 数据目录全部清除、OMK 的 keybox 与配置未动。三家轮换脚本的互相拆台（Tricky 装 OMK、TEESim 禁 Tricky）已记档。

* **后端轮换的"上游会互相拆台"记一笔（差点删掉用户的 OMK）**：TrickyStoreOSS 的 `customize.sh` 在安装时对 `oh_my_keymint` / `teesim` 直接 `touch remove`（"下次重启时删除"），TEESim 的 `customize.sh` 反过来给 Tricky 打 `disable`。轮换收尾复查时发现 OMK 目录里躺着一个 `remove` 标记 —— **要不是复查，用户下次重启 OMK 模块就没了**（keybox 与配置本身未被改动）。已撤标记；`ksud module enable/disable/uninstall` 实测都只动目标模块，误伤全部来自上游脚本。以后轮换必须在装完对方后检查并撤掉 `remove` 标记，收尾时再确认 `oh_my_keymint` 目录里既无 `remove` 也无 `disable`。

* **真机后端轮换跑完（Tricky + TEESim 各一轮），抓出三个只在真机上才现形的问题**：
  * **全新 Tricky 第一次保存补丁表必失败**：`security_patch.txt` 只在用户第一次保存时才存在，而 awk 对**不存在的输入文件会在 END 之前就退出** ——"文件不存在时按请求新建"那段根本跑不到，命令层只看到空状态，回"补丁表写入失败"。保存前先落空文件；目录缺失给明确错误。
  * **`tricky-patches` 读命令没解析后端**：每次 `webui.sh` 都是新进程，`KL_PATCH` 只在 `use_backend` 里赋值 —— 读命令拿到空路径，报"缺少 tricky_patches.awk"，界面据此把整个补丁块画成"还没有这个段"，**错得很安静**。回放台架当时没断言这块文字，所以一路绿。新增 `tools/klpatch-init-check.cjs` 守这一类（凡用 `KL_PATCH` 的命令函数必须自己 `detect_backend`；唯一豁免是 helper `backend_keybox_path`），CI 已挂。
  * **回放台架补上"后端专属卡片"断言**：按当前后端把命令层真读到的一行钉到界面上（Tricky → 全局补丁值、TEESim → profile 名），否则"画成空"与"没有内容"在台架眼里一样。变异验过：临时挪走 `tricky_patches.awk` → 退码 1 且点名"命令层没返回任何补丁段"。
  * **真机结果**：TEESim 轮 —— `backend=teesim`、名单同步 3 条、`ktest` profile 新建→删除往返成功（`config.json.bak` 生成）；Tricky 轮 —— `backend=tricky`、target.txt 13 条、全局+按包补丁写入、`tricky-patches` 读回正确、`tricky-drop-patch` 删除后文件与基线**逐字节相同**、两条阴性（缺段 / 删全局）按预期拒绝。两轮回放各 27/28 项绿。
  * **收尾状态**：只禁用、不卸载过任何原有模块；OMK 已重新启用，TEESim/Tricky 已标记卸载（下次重启生效），OMK 的 keybox 与配置全程未动。**手机当前没有后端守护进程在跑（OMK 从轮换开始就没启动），要恢复 attestation 需要重启一次** —— 这步留给用户。

* **补齐两处"只增不删"，并开始真机后端轮换**（"要完美适配"）：
  * **Tricky 按包补丁段可删**：`tricky_patch_set.awk` 加 `-v drop=<包名>` + 新命令 `tricky-drop-patch`。边界是测试钉出来的：紧邻**下一段**的空行与说明注释必须保留（第一版把 `# b 段` 连同 [bbb] 的说明吃掉了），紧贴本段段头的注释随段删除；全局段拒绝删除；阴性对照（缺失 / 前缀 / 删全局）要求文件逐字节不变。
  * **TEESim profile 可建可删**：新 awk `teesim_profile.awk`（new = 复制 default 整份对象 + del = 删成员，其余字节保留；default 不可删、重名报 exists、别人名字的子串不误伤），命令 `teesim-profile-new` / `teesim-profile-del`，界面在 Profile 表里加"新建 profile"与"删除 · <当前>"。
  * **真机轮换（TEESim 轮已验）**：装 TEESimulator v4.0、只禁用 OMK（不卸载），重启后 `backend=teesim`、名单同步 3 条；**新功能真机往返**：`teesim-profile-new ktest` → 列表出现（复制自 default：keybox.xml / patch / 3 条）→ `teesim-profile-del ktest` → 回到 1 份，`config.json.bak` 生成。真机回放 27 项绿。
  * **回放台架的图标断言改了口径**：它原来要求"每个应用都建出 `<img>`"，这在名单只有 3 条、本地又没导过那几张 PNG 的后端上必然红 —— 而界面此时按设计退首字块。改成"每个条目都有行首（img 或首字块）"，像素只对本地真有贴图的包要求；没交集时明确打印"这一项没测到"，不冒充通过。
  * Tricky 轮的 release 包本机下不到（GitHub 直连断、`api.github.com` 反而通），最后走 `ghproxy.net` 镜像取到 OSS v3.1.0（与官方资产字节数一致 1289252）。

* **四条上机反馈**（名单首帧没图标 / 行顶贴搜索框 / 图标偏小；无层次 + 标签溢出；输入框丑；比例不协调）：
  * **首帧没图标**是异步取图标造成的：`icons` 命令回来之前行首是空的。现在**先画首字块**，图标到货后 `loadIconsFor` 触发一次重画把 `<img>` 换上（只在还停在名单二级页时重画）。图标 32→**40px**，首字块同步放大。
  * 搜索框与第一行之间加 12px（以前是 2px 的缝，看着像粘在一起）。
  * **真 bug：下拉行标签溢出**。为修上一轮的"标签被挤成竖排"加了 `nowrap`，长标签（"日志级别（可写 warning/off/prop）"）就被撑出容器、直接压在下拉上。改成标签正常折行 + 下拉固定 210px 宽。
  * **层次感**：表单之前是裸在页面底上的字段堆，现在是一块 `.form` 面（surface-container + 16 圆角）；OMK 的 10 个拦截开关原来塞在 `.acts`（横向换行 flex）里，两三个挤一行、宽度参差 —— 改成自己的 `.form` 面里纵向"标签左、开关右"。
  * **输入框**：三处 `md-text-field` 之前都没开 `single-line` —— 组件默认是多行编辑器，所以又高又怪；统一成 **MD3 filled 单行**。keybox 的裸 `<textarea>` 换成 **filled 多行文本框**（6–14 行），深色下不再是浏览器默认灰块、字也不再被裁。
  * 比例：行高与 19px 标题、40px 图标的组合按上机截图重看过；台架 verify 38 项、真机回放 27 项全绿。

* **协调性一轮（"界面还是不够完美" → "你看着来"）**。先量后改：主页一屏 6 档字号、圆角 6/12/22 三档混用、每页下半屏全空。四件事：
  * **字号收敛到 13 / 15 / 19 / 24 四档**（12 只留给日志终端面）：英雄卡统计值 16→19、分组标签 14→15（靠字重与颜色区分层级，不靠字号）、缩略块 14→13、日志行标签 15 保持。一屏最多四档。
  * **页脚**：每页底部一行 `KeyLens <版本> · api 4 · 机型` —— 短页下半屏的空白因此显得是有意留的，也把排障最常用的三个事实放在随手可见处。
  * **圆角与提示条**：阅读面 12→16（与控制台一致）、错误提示条 8→12。
  * **切页过渡 160ms 淡入 + 4px 上移**，但**只在换页时播**：搜索框每次按键都会重画同一个 stack，无条件播动画就是打字时一直闪；`draw()` 按 tab/sub 变化才加 `.page-in`，并尊重 `prefers-reduced-motion`。真机回放证明不影响手感：主页 26ms / 功能 26ms / 设置 28ms / 名单二级 137ms。

* **全量优化三：表单节奏、属性状态点、日志级别筛选**（"继续，都做完"）：
  * **表单节奏**：`.form` 之前一点样式都没有 —— 开关/下拉行是裸的 span + 控件。现在字段之间 14px、开关与下拉行两端对齐并给足 48px 触控高度；下拉行的标签不再被挤成竖排（`white-space:nowrap` + 下拉自己伸缩）。
  * **属性伪装页 17 行配状态点**：ok=主色、读不到=琥珀、不符=error，一眼扫出哪几项要处理。MD3 没有 warning 角色、而 tertiary 与 error 在默认色板里都是粉的 —— "读不到"与"不符"会分不开，所以琥珀走 `--md-sys-color-warning` 的字面兜底。顺带把塞在 `md-list` 里的两颗动作按钮挪出来（组件会把列表里的控件居中，看着像另一行数据）。
  * **日志级别筛选**：全部 / 问题 / 错误 三颗芯片，计数直接写在芯片上（问题 = 警告 + 错误），空档给一句"这一档没有行"。排障时不用滚到底靠颜色找。

* **全量优化二：控制条与行尾动作统一成 MD3 语言**（"继续，全量优化"）：
  * 名单行的"移出/加入"文本按钮改成**行尾图标按钮**（remove/add，标签走 label 属性）—— 文本夹在标题后会把行撑乱，小屏上最该一眼看全的是应用名；
  * 名单筛选芯片四颗从 2×2 网格改成**单行横滑**（不折行、隐藏滚动条）—— 折两排会把首屏往下顶两行；
  * 日志页的行数档位 30/60/120/300 从四个按钮收成**筛选芯片**（与名单/外观同一控件），刷新/清空仍是动作按钮；
  * 主页英雄卡的状态芯片接上动态强调色（`primary-container`）—— "运行中"从灰块变成一眼可见的活信号。
  * 顺带修一个闸门盲区：行尾动作的两个写命令用**字面量分支**调用（写成三目时 `write('…')` 扫描看不见它们，等于静默削弱 ui-shape 的写命令对账）。

* **排版层级与节奏过一轮（"让界面更加现代化"）**：主角应该是行，不是标题 ——
  * 分组标题从 16px/600 的粗体降成 **14px/500 的次要色小标签**（图标 18px），组间距 16 → **20px**、标题离组 8px；
  * 提示文字 12px/1.55 → **13px/1.65**、左右各留 4px 与行对齐；
  * 行尾状态文字（"未安装 / 启用 / root"）组件默认 11px，注入 shadow 提到 **13px/500** —— 这一条最显"老气"，11px 的行尾在深色下像注脚；
  * 外观的三档从"一颗实心按钮 + 两颗文字按钮"换成**统一的筛选芯片**（与名单筛选同一控件），并修掉自检行里没解析的 `max(0px, 0px, 28px)`（改量包壳的 padding-top）与强调色来源的括号套娃。
  * 台架顺带学到一个组件行为：**md-chip 也吞合成 click**（与列表行同类），主题断言改用 CDP 可信点击后复绿。

* **顶栏标题被自己的裁切框切掉上沿**（用户截图："半个头没了"）。上一版把状态栏让位直接加在顶栏组件的宿主上（padding-top + min-height），组件内部的行定位会因此算错 —— 截图里标题被压低了几十 dp、字形上沿沿着一条水平线被切掉，而状态栏下面反而空着一大段。改成**外层包壳 `#barwrap` 承担让位**（sticky + padding-top + 底色），顶栏组件回到原生 64px 的干净盒子里排版；`--inset-top` 同时把 `env()` 从 max() 里去掉 —— env 由组件内部的 `.bar` 自己吃，两边都算就是双倍。
  * 台架改量三件：包壳高 = 64 + 让位、组件高恒 64、包壳有底色；注入 60 时 60 赢、拿掉回兜底高。

* **按钮/行板块按参考图一比一复刻**（用户："版块只有最顶部和最底部是大圆角，别的都是小圆角，版块之间贴得近但没有贴在一起，图标要在中轴上"）。四件事：
  * **分组圆角**：一个 `md-list` = 一组 —— 首行只放大**上角**（22px）、末行只放大**下角**，中间行小圆角（6px）；行距 2px，贴得近但没有贴在一起。分组行之间的缝露出页面背景，所以是暗缝，与参考图一致。
  * **卡片退成透明壳**：参考图里的"组"就是行本身、没有外框 —— 卡片改为透明布局壳（`--md-card-container-color: transparent`，公共旋钮；`--_` 那个内测名不认），页面背景直接露出来；行底色提到 `surface-container-high` 才有参考图那种"组面比页面亮一档"的对比。主页英雄卡保留自己的面。
  * **图标在行中轴**：组件的 leading/trailing 是绝对定位、对着**首行**排的，多行行里图标偏上（探针量到 -22px）；注入 shadow 的样式把它们钉到 50% 垂直居中 —— 探针复测偏移 0。
  * **行面的底色/圆角是组件写的行内样式**，shadow 规则必须带 `!important` 才压得住（不带时 computed 仍是 `surface/4px`：属性看着改了、画面没变）。这一条和上面三条都进了 `ui-shape` 静态闸。

* **圆底图标按参考图补到位**（用户："你这学的还是不够到位"）。对着参考图逐项量了差距，三处：
  * **配色**：tonal 容器色在深色下又暗又灰，跟参考图对不上 —— 参考图是**亮圆底 + 深色图形，深浅两态同一套**（Android 设置正是这么干的），换成六组固定色值（蓝/长春花/粉/橙/黄/绿），interactive 的主色（按钮/选中态）仍走动态配色。
  * **尺寸**：圆底 40→48px、图形 22→24px（list-item 的 leading 槽给 60px，放得下）。
  * **行标题**：组件把 headline 字号写死在 shadow 里（16px），四个 typescale 变量逐个试过都撬不动 —— item() 是所有行的唯一出口，往 shadow 里注一张构造样式表（`.headline{19px/400}`），全部行一次生效。探针实测 headline 19px/26px、圆底 48/24。
  * 五个菜单入口的配色从三色轮转摊成五色（蓝/长春花/粉/橙/黄），自动同步二级的两行用黄/绿收尾。台上截图与参考图并排比过：亮圆底、大标题、行块层次都对上了。

* **行首加彩色圆底图标，照系统设置的样子**（用户给了 Android 16 设置的截图：应做成类似这种的）。功能菜单五行与三家互斥矩阵三行、自动同步卡的两行，行首都换成 **40px 彩色圆底 + 图标** —— 底/前景用 MD3 的 tonal 容器色三组轮转（primary/secondary/tertiary-container），前两组会跟着动态配色重着色，所以圆底的颜色也是"这台机器自己的"。配对按行固定，不用全局序号 —— 重画顺序一变，同一行的颜色就换。名单里的应用图标本来就是圆形贴图，与圆底同语言。
  * 台架 37 项 + 真机回放 27 项全绿后截图逐张看过：菜单、矩阵、主页英雄卡在暗色下的层次与参考图对得上。

* **列表行之间加呼吸缝**（用户反馈：板块之间贴得太近，一点缝隙都没有）。量出来的真相：卡片与卡片之间本来就有 16px，**真正的元凶是卡里的列表行 —— 行与行 0px 堆叠**，每行又各自是一块带底色的圆角面，深色下整卡的行糊成一条。给 `#view` 里的 `md-list-item` 加 8px 的 margin（末行不加），每行的圆角终于露出来。
  * 中间踩了个值得记的坑：先在 `md-list` 上设 `display:flex; gap:8px`，computed 值明明是 `flex/8px`，布局**纹丝不动** —— md-list 的子项由它 shadow 里的容器排版，宿主的 flex 根本不参与。margin 落在子项上，哪儿都生效；探针（`_harness/list-probe.mjs`）逐行量过 rect：407→415、503→511，8px 到位。
  * 台架全绿后截图逐张看过：矩阵三行、名单二级页（129 条真机名单，每行一个独立圆角块）、属性对照，深浅两态的层次都立得住。

* **撤掉"本模块附加"的强调 + 界面润色一轮**（用户反馈：没必要这么强调、界面太简陋）。
  * **强调下屏**：菜单项与卡标题里的「· 本模块附加」全部拿掉 —— 定位说明住在源码注释里，不画在用户脸上；`ui-shape` 反向钉住"剥掉注释后源码字符串里不许再出现这五个字"。
  * **主页状态条 → 英雄卡**：原来是四段小字用 `·` 连成一行，"在不在跑、跑的是谁"要凑近读；现在是状态芯片 + **大字后端名**（headline-small 档）+ 三个小统计（版本 / 生效名单 / 属性伪装开关），小标签 + 16px 数值、`tabular-nums`。旧 `.strip-*` 样式随之退役。
  * **菜单与矩阵补图标**：功能菜单五行各配 leading 图标（group/tune/refresh/https/verified，全部在 257 连字子集内，icon-gate 构建时拦）；三家互斥矩阵的行也带上各家的图标（label/verified/extension）。台上截图逐张看过：暗色下英雄卡、菜单、矩阵层次都立得住。
  * 台架同步：主页/菜单的真数据判据从「生效 N 条」改成「N 条」（英雄卡的统计文案变了），菜单 must 去掉附加后缀。

* **【后端】格改成【功能】页：一张菜单集成所有功能，长列表默认收进二级**（用户定稿，同日第三次重排）。菜单页五项入口、各带一行**当下状态摘要**（生效条数、守护进程数、keybox 有无、伪装开关），落地即用；目标名单 / 后端配置 / 自动同步 / keybox / 属性伪装（含 Verified Boot）全部收进二级页，点进去才画。伪装与 Verified Boot 归位到【功能】—— 它们是改设备状态的功能；【设置】只留界面自己的事（外观 + 界面自检）。
  * 二级页压一层 `pushState`（`#/func/<名>`），顶栏 leading 槽出返回箭头（`md-icon-button`），系统返回键由 `popstate` 接管回菜单；一级页之间仍是 `replaceState`，深链 `#/func/targets` 直落二级。
  * **性能白赚一截**：功能菜单页不再为名单 fork `targets/apps/target-meta/excluded`、也不为伪装问 `props` —— 这些进二级才问（`loadSub` 按需取）。真机（129 条名单）：主页 22ms、功能菜单 24ms、设置 21ms，名单二级走 popstate 路径 198ms / 92 节点。
  * **台架抓出一个组件行为**：`md-list-item` 会吞合成 `dispatchEvent`/`click()` —— 探针实测事件到了 document capture、元素监听器却不响（连临时挂在同一元素上的监听器都不响）。verify 与 replay 的二级页驱动全部改成 CDP `Input.dispatchMouseEvent` 可信点击，一次就通 —— 也更接近真手指。
  * 菜单摘要只放文件名不放全路径：`/data/misc/keystore/...` 会从词中间折成三行，全路径在二级页第一行 hint 里本来就有。
  * 静态闸（`tests/ui-shape.js`）重写层级组：菜单页必须"无长列表"（负面断言剥掉注释再查 —— 下一段的说明注释里就写着 listSection）、二级页按 `FUNC_PAGES` 分发、pushState/popstate/leading 箭头、主页只有状态两卡；变异台 9 把刀全部点名抓住。README 界面节整表重写。

* **自动同步并进【后端】格**（用户定稿，同日第二次挪这张卡）。它维护的就是后端格最上面那张名单文件，跟"这一家的配置面"同格才是它的语境 —— 位置在配置面之后、keybox 之前，与 keybox 一起推迟一帧挂载（都在折叠线以下）。主页只剩状态条 + 三家矩阵，落地页更轻；主页/后端取数不变（自动同步卡的 status/env 本来就在 base 里）。台架与变异台同步：verify 的 home must 移出自动同步两条、backend must 移入；replay 冷启动判据从"三张卡"改"两张卡"；`mutate-ui-shape` 换刀（从后端批里摘掉自动同步必须点名响、往主页塞回一张也要响）。

* **界面不是动态配色**（换 MD3E 时整套丢了的第三发，用户报的）。命令层一直在报 `sys_frro`（SystemUI overlay 的 base64）与 `sys_seed_raw`，界面这头却没人读 —— 上一版的 FRRO 解析、tonal 自检、四级回退与"明度取内置、彩度按实测比值"的映射全在换版时没了，界面退回 MD3E 库默认的静态紫。
  * 新增 `webui/src/theme.js`：解析与映射照上一版搬回（判据一字未动），落点从自绘 `--hue/--sat` 换成 MD3E 的 `--md-sys-color-*` 角色 —— 只重着 accent 染出来的六个角色（primary ×4 + secondary-container ×2），primary 的彩度精确落到系统实测值，其余按"内置彩度/内置 primary 彩度"的比例跟随；角色明度用**当前深浅档**的内置令牌（所以 `applyAccent` 挂在 `data-theme` 之后，切档重算；内置值按档缓存，落 overrides 前先抄走库的值，不然读到的是自己的 override）。
  * `applyAccent` 优先级不变：frro（tonal 阶梯明度必须单调，不单调整份丢）→ `theme_custom_color` → 壁纸 `colorValue0` → 平台默认 `system_accent1`（framework-res 的 **#4b5d8b**，不是库的紫）。外观卡照报来源与落点色相。
  * 新闸 `tests/accent-theme.mjs`（CI 已挂）：拿**合成 FRRO** 验解析与自检 —— 正对照先证明台子能从合成数据里解出金标准 400 档，变异（两档对调 / 条目不足 8 / 名字不带 system_ 前缀）必须退 null；种子解析六种存法、OKLCH 换算拿 #FF0000 与框架默认 #4b5d8b 当锚点。造台子自己先踩了两脚：`lerp` 闭包拿了外面的 `t`、传第三个实参被无声忽略（"金标准"其实是另一档的值），FRRO 的 ARGB8888 带 alpha、构造时丢了就永远差 0xff000000。
  * 台架（`verify.mjs`）钉端到端：无种子 → primary 覆写成 oklch 且色相 ≈267°（平台默认）；`?seed=0xFFC00000`（demo 数据新增的种子注入路）→ 色相落到 ≈29°。真机回放里按钮已是本机的青蓝。
  * 顺带修掉 README 两处上一版留下的过期描述（`--r-*`/`--sp-*` 令牌、`?dark=1`/`&tab=` 这些已不存在的预览参数）。

* **状态栏那条是透明的，像缺了一块**（用户上机报的）。两个半截原因叠加，各自只造成"看不见的带子"：
  ① 换 MD3E 时 `app.css` 重写，安全区改成了只读 `env(safe-area-inset-*)` —— 而管理器注入 insets 用的是**自定义属性**（从管理器 APK 的 dex 里挖出 `insets.css` 的生成格式：`:root{--safe-area-inset-*: …; --window-inset-*: var(--safe-area-inset-*, 0px)}`），这个 WebView 里 `env()` 恒 0。上一版读的正是 `var(--window-inset-top, env(…))`，重写时丢了。现在两边取大者：`max(var(--safe-area-inset-*), var(--window-inset-*, env(…)))`。
  ② 顶/底栏组件把颜色画在 shadow 里的 `.bar` 上，**宿主元素是透明的**，而让位 padding 恰恰加在宿主上 —— 不给宿主涂底色，padding 那条就是透明带。给两个宿主补上与内层一致的背景。
  * 还有第三处容易踩：组件把宿主高度钉死在内容的 64px（行全是绝对定位，`height:auto` 会让宿主塌成只剩 padding），border-box 下 `padding-top` 又是从这 64 里抠 —— `.bar` 溢出宿主、正好压住页头。用 `min-height: calc(64px + inset)` 压过显式 height，padding 让给内容，不挤不溢。
  * 台架钉死（`verify.mjs`）：往 `:root` 塞假 inset —— 顶栏必须长高 40 且宿主背景不是 `rgba(0,0,0,0)`；底栏吃 `--safe-area-inset-bottom` 同理；拿掉后回原高。静态侧 `ui-shape` 钉"读注入值与 env 的较大者 + 两个宿主有底色"。

* **界面不跟随系统深色模式**（换 MD3E 时引入，用户上机当天报的）。两层叠加：
  ① MD3E 的暗色盘挂在 `[data-theme=dark]` 上（tokens.min.css 里唯一的一块），而 `applyTheme()` 只设了 `color-scheme` —— 它翻的是表单控件与滚动条，界面自己画的 99% 是 custom properties，一个都不动；换成 MD3E 前的旧版是自己映射 `--md-sys-color-*` 的，这步在换版时丢了。
  ② 就算涂对了地方也白涂：`applyTheme()` 只在 boot 跑一次，而那时 `env` 还没回来，`S.env.sys_dark` 是 undefined —— 永远停在首次判断（demo 数据里 `sys_dark=1`，台架截图却全是亮色，就是这个时序在自证）。现在 boot 与 `reloadAll` 各在 env 落地后重涂一遍。
  * 台架钉死两层各一条：demo env 报 sys_dark=1 → `data-theme=dark` 且 body 背景是暗盘的 `rgb(20,18,24)`；点「浅色」→ attribute 与 surface **一起**翻回 `rgb(254,247,255)`（证明 attribute 真的在驱动调色盘，不是碰巧同值）；点回「跟随系统」→ sys_dark=1 赢。源码层 `ui-shape` 钉 "setAttribute('data-theme') + 两处重涂"。

#### 新增

* **TEESim 的 `overrides.json` 从"只读"变成能写**：新命令 `teesim-save-overrides` + 新 awk `module/backends/json_flat_set.awk`（扁平 JSON 的定点改/插/删）。界面上那六项（两侧安全等级、两侧版本、启动键哈希两项）从只读行变成表单，其余仍按上游判定显示为不可写。
  * 判据照抄上游的 `validOverride`（`Harvester.kt:423-432`）：等级只认 **0/1/2 = Software / TrustedEnvironment / StrongBox**（`Const.kt:75-77`）—— **不是** KM1 那套 `KEYSTORE=1 / TRUSTED_ENVIRONMENT=2 / STRONGBOX=3`，写 3 上游直接丢；版本 1–100000；启动键/哈希 = 可选 `0x` + 恰好 64 位十六进制 + 非全零。等级按**数值**比（上游 `toIntOrNull` 认 `01`），按字面枚举就严于上游了。
  * 白名单外的字段当场拒：那些在上游是 `OverrideSource.REQUIRED` 锁死的，写进去守护进程**丢弃并记一条日志**（`Harvester.kt:403-405`）—— 静默收下就是让用户以为设好了。
  * 启动键/哈希的可编辑性是**数据决定**的（只有守护进程自己那份是合成兜底值时才可改，`Harvester.kt:183-189`），写之前问自家那条只读汇总，不在这里另判一套。
  * `keymasterSecurityLevel` / `keymasterVersion` 标了「只记录，不上线」：上游 `Resolver.kt` 全文不读这两项，只有 `attestation*` 会进证书。
  * 留空 = 删掉这一项（上游同义：`system-controller.js:75` 空值即删除，`Harvester.kt:409` 空值复位默认）。值一律写成**带引号的字符串** —— 上游自己的写入器就是这么落的（`overrides-io.js:34-39`），守护进程按 `Map<String,String>` 读；我们写裸数字会让界面读回另一种形状。
  * 生效方式如实报出去：上游是 `FileObserver` 监听该文件 → `resolveAndPush`（`ConfigStore.kt:204-214`），**不需要重启任何进程**，所以命令层回 `apply_note`。
  * 新建这个文件时补 `chmod 644`：守护进程以 keystore 身份读它，留成本模块默认的 600 会直接读不到（私钥在 keybox.xml，那个仍是 600）。
  * 测试：`tests/teesim-overrides-write.sh` 49 条（本地 + 设备 toybox 各一遍），三个校验函数是从 `webui.sh` **抽真身**跑的；写回那一段用真 awk 真形状，产物还要过 `JSON.parse`（手工吃逗号这种事只有解析器会立刻抓出来），并钉住"重复写 = same、产物逐字节不变、未知键原样保住"。
  * 另配一个台架 `node tools/json-flat-set-check.cjs`（19 例）：删中间/第一条/最后一条/唯一一条/全删、紧凑一行写法同样四种、改+加+删混一单、空对象插入、值里带引号要转义回来、只动一行、未知键保留。删除分支第一版就是靠它抓坏的 —— 它只吃了值没吃键名，产出 `"a": ,` 这种东西，而"看起来差不多"的 JSON 是守护进程读不出来的。
  * 顺带修一处文案 bug：`serial`（来源 `supplement`）以前被写成"上游锁死为 REQUIRED"，那是把别家的判据安到这条头上。现在两种锁分开说：这一台不可改 ≠ 本模块不写。

* **OMK 的"生效代价"改成分档算，不再一律重启 keymint**：`cmd_omk_save_config` 以前写完就 `omk_restart keymint`。上游把代价写得很清楚（`docs/CONFIGURATION.md:415-425`）：**同一次保存里只动** `security_patch` / `os_patchlevel` / `vendor_patchlevel` / `boot_patchlevel` 这四个字段时，keymint 在运行中整组热生效，已有 TA 原地更新、在途操作与 per-boot 计数器都不丢；掺进任何别的字段才重启；`vb_key`/`vb_hash` 从 `random` 改成 `auto` 要重启**整机**。现在抽出 `omk_apply_scope`（按这一单提交的字段集判 hot/restart）与 `omk_reboot_needed`（只认 random→auto 这一条），结果用 `apply_scope` / `apply_note` 报给界面，`write()` 优先采用命令层那句而不是自己写死的"已保存"。
  * `tests/omk-apply-scope.sh` 22 条：抽的是 webui.sh 里的**真函数**；分类表把"四个全动 / 只动一个 / 四个+os_version / 四个+日志级别 / 四个+[device] / 四个+vb_key / 空参数"各钉一档；重启那 7 条含反向（auto→random 不算）与"vb_key 没变但 vb_hash 变了"；最后三条钉写路径确实接上了（函数里 `omk_restart` 只许出现一次，多于一次就是又退回无条件重启）。
  * 界面 `[trust]` 那一单的说明改写成同一套规则 —— 生效代价是**算出来的**，界面写死一句话就会说错。

* **三家后端互斥矩阵：三态、三家齐全**：命令层 `status` 新增 `omk_state`，并把 `teesim_enabled`/`tricky_enabled` 换成 `teesim_state`/`tricky_state`（`active` / `disabled` / `absent`）。原来的两态旗标有个说不通的洞：`backends_conflict()` 是把 OMK 一起数的，可状态表里**没有 OMK 那一位** —— 于是"多家冲突"的横幅能亮，却答不出是哪几家；而"没装"与"装了但被禁用"给的下一步动作完全不同（去装 / 删 `disable`），两态旗标把这两件事压成一样。
  * 界面在 keybox 卡下面加一格矩阵：三行、当前那家打 `●`，冲突时红底点名"同时启用 N 家（具体哪几家）"，并复述模块自己写进 `description` 的那句停写原因。
  * 台架新增一趟 `?demo=1&backend=tricky&conflict=1`：真机上碰不到的停写画面，不造就没有任何证据它渲染得对。假数据在冲突时连 `state=stopped`、`⛔ + TAA_CONFLICT_MSG`、`daemon_alive=0` 一起改（`service.sh:30-34` 就是这么做的），不然台架看到的是"停写但还在跑"这种机器上不存在的状态。

* **keybox 结构校验按后端分叉**：新增 `module/backends/keybox_check.awk`，`cmd_keybox_save` 改成 `-v backend=$TAA_BACKEND` 调它。三家判据互不相同（逐家对着源码核过）：Tricky 要求根元素 `AndroidAttestation`（`KeyBoxUtils.kt:67` 在深度 1 就判死）；TEESim 的运行时**不看根元素名**，只要小写 `algorithm="rsa"|"ecdsa"`、`<PrivateKey>` 与 ≥2 张 `<Certificate>`（`attest.rs:63-124`）；OMK 根本不是 XML 而是四条正则，必须有 EC 密钥、每个 `<Key>` 块自带 `<NumberOfCertificates>N>` 且**本块**证书数正好等于 N（`keybox.rs:35-42,286-314`）。
  * 语料用上游真实发布的两份：`tests/fixtures/keybox-tricky-aosp.xml`（Tricky 装机时自己刷的那份 AOSP 软件密钥箱）与 `keybox-omk-template.xml`（OMK 覆盖用的模板）。**正对照必须由真文件担任**：OMK 那份模板写着 `NumberOfKeyboxes=2` 却只有一个 `<Keybox>` —— 判据若去查这个数，就会把上游自己装的东西判成不合格，这是"不许严于上游"的具体形状。
  * `tests/keybox-shape.sh` 26 条，重心是**差异对照**：同一份内容在两家必须得出不同结论（去掉根元素 → TEESim 收 / Tricky 拒；证书数声明 3 实际 2 → Tricky 与 TEESim 照收、OMK 拒），共用一套判据的话这几条必红。另有"整份压成一行"两条，钉住计数按出现次数而不是按行。本地 gawk 与**设备 toybox awk** 输出逐字节相同（把两份完整输出拉回来 diff 过）。
  * 界面那条"看起来不是 keybox XML"的猜测式前端校验删了：它按根元素名拦，会误拒 TEESim 合法的文件。改成只拦三家都必定不收的形状（连 `<Key` 都没有），其余交给命令层，理由用 toast 原样报出来。OMK 那条说明写明了**解析不过会被自带模板覆盖回去**（本模块覆盖前留 `keybox.xml.bak`）。

* **补丁值的大小写规则也按后端分叉**：`valid_patch`（TEESim）与 `valid_tricky_patch`（Tricky）改成关键字一律不分大小写（两家上游都是 `ignoreCase` 比较），但**日期模板令牌一边认小写一边不认**：TEESim 只替换大写 `YYYY/MM/DD`（`DeviceProps.kt:156` 用 `v.contains("YYYY")`），Tricky 三个 `replace` 全带 `ignoreCase = true`（`AndroidUtils.kt:167-171`）。裸令牌（单独一个 `YYYY`/`MM`/`DD`）两家都判死：替换完剩下的数字过不了上游自己的日期式子，等于静默不报，收下来就是骗用户"设好了"。
  * `tests/patch-keywords.sh` 41 条（本地 + 设备 toybox 各跑一遍，41 ok / 0 失败），最后单列一组差异对照：`yyyy-mm-dd` 必须 TEESim 拒、Tricky 收；`today` 只有 TEESim 认；`prop`/`device_default` 只有 Tricky 认。
  * 两处报错文案以前只报字段名（TEESim 那句连被拒的值都不给），现在都点名 `$k = $v` 并把可写的式子列全。
  * 界面 `PATCH_HINT` 两家各一条：同一个 `no` 在 TEESim 是"报告 0"（标签还在，值是 0），在 Tricky 是"整个组件标签不报"（`CertificateHack.kt:55`）—— 这句话以前两边都没有，用户按另一家的意思填就得到相反的现场。

* **部署 WebUI 收成一条带闸门的命令**：`sh tools/deploy-webui.sh`。起因是这次推完顺手 `ls -l` 才发现 `adb push` 把 `/data/adb/modules/ts-auto-add/webroot/index.html` 落成了 **0666** —— 这个文件由管理器以 root 加载、里面的命令以 root 执行，世界可写等于任何应用都能改写一个 root 界面。模块里其它文件都是 644/755，只有我推的那一个是洞。
  * 闸门四道，任何一道不对就退非 0 并说清原因：工作区有未提交改动就拒推（否则设备上跑的版本对不上仓库，回头说不清是哪版）；`adb get-state` 不通；`adb shell id -u` 不是 0；远端目录不存在。推完 `chmod 644` + `chown root:root`，再**逐文件比本地与远端的 sha256**，最后核模式（不是 644/444 就红）。
  * 四条闸门各造了一次"真的该响"的场景验过：改脏工作区、把 `REMOTE` 指到不存在的目录、把脚本里的 `chmod 644` 改成 666、推完再往设备文件尾部追加一个字节 —— 每次都退非 0 且点名对应那条，跑完逐字节还原，并再真部署一次把设备留在好的那一版（收尾核到 `644 root:root 386671`）。
  * 中途踩到 `UID` 在 shell 里是只读的，脚本第一版在 `UID=$(...)` 那行直接炸；改名 `AS_UID`。

* **部署脚本会吃掉自己的清单：25 个文件只推了 1 个**：`tools/deploy-webui.sh` 扩到命令层（`--shell` / `--all`）后第一次跑就报"组=shell 文件数=25"却只推成 `webui.sh` 一个 —— `while read` 的循环体里 `adb shell` 会读 stdin，把喂给循环的整份 heredoc 清单吃掉了。剩下的 24 个文件留在设备上是旧版，而脚本原本会**报成功**。
  * 修法分两层：① 清单走 **fd 3**（`read <&3` + `done 3<<EOF`），stdin 空出来谁也别想抢 —— 先给单条 `adb` 加 `</dev/null` 是不够的，命令替换里那两处照样吃；② 加数量断言 `n = want_n`，"清单 25 推成 1"这种直接失败退出。原来那句 `[ "$n" -gt 0 ]` 挡不住它，1 也大于 0。
  * 这道新闸门是**被真 bug 撞响的**，不是造的变异：修 fd 之前它退非 0 并打印"只推成 1 个"，修完 25/25、`--all` 26/26 全过。
  * 顺带把命令层纳入同一条闸门：`webui.sh` + `lib/*.sh` + `backends/*` 共 25 个文件，逐个对 sha256 与模式（`.sh`/`.awk` 收 755，界面 644）。今天前面那几次手工 `adb push` 命令层就是没这条闸门，全靠人记得 chmod。

* **命令层补四条后端能力（契约号不动，仍是 api=4）**：`teesim-profiles` / `tee-status` / `tricky-patches` / `omk-restart`，命令数 31 → 35。
  * 为什么需要：上游文档里 TEESim 的 `profiles` 是一张「名字→配置」的表（每个 profile 自带 keybox、模式、三档补丁级别、设备身份、apps、自动纳入），而写回路径以前只认 `profiles.default` —— 多 profile 这层概念在界面上根本不存在；Tricky 的 `security_patch.txt` 支持 `[包名]` 按包块覆盖全局值，也支持 `device_default` / `prop` 两种取值，以前既不读也不列；Tricky 自己写的 `tee_status`（`AVAILABLE/FAILED/UNAVAILABLE`、`teeBroken`、`serviceErrorCode`）正是"这台机器为什么只能走 leaf hack"的答案，从来没被露出来。
  * **只加不改，所以号不涨**：这四条都是新命令，没动任何既有命令的输出形状 —— 涨号会让手机上正在跑的旧界面（`EXPECT_API=4`）当场判契约不符并停写。界面按 `hasCmd()` 逐条揭示，命令层与界面不同版时最坏是少一块内容。
  * 两个新 awk：`backends/teesim_profiles.awk`（`tests/teesim-profiles.sh` 9 条，含"default 排在文件里第二行也要输出在第一行"、apps 计数、没有 profiles 时退 1 不瞎输出；本地 gawk 与**设备 toybox awk** 输出逐字节相同）、`backends/tricky_patches.awk`。踩到的坑：`close` 是 awk 内建函数名，当局部变量用会语法错 —— 是测试先撞出来的，不是看图发现的。
  * `omk-restart <keymint|injector|all>` 不复用现成的 `omk_restart()`：那个在目录不存在时静默 `return 0`，而这是用户主动点的写命令，必须如实报成败。

* **界面验收台架进仓库**：`node tools/ui-cdp-check.mjs` —— 417 / 360 / 320 × 浅 / 深 × 八页，每页断四件事（视口确实钉住、横向溢出 0 并点名越界元素、只有一个可见面板且 id 对得上、顶栏标题等于**外部**期望值），最后跑主页「最近动态」的三条退路。
  * 起因是量具自己错：`--headless --screenshot --window-size=417,975` 起出来的布局视口是 **491**，截图仍旧 834 宽 —— 看着像 417，实际是在一台宽 18% 的假手机上验收。台架第一步是 `Emulation.setDeviceMetricsOverride` 之后**回读 `clientWidth` 并断言它等于要的宽度**。
  * **标题判据不能从页面里读**：第一版拿页面自己的 `TAB_LABEL` 当期望值，而顶栏标题就是它设的 —— 把 `系统属性伪装` 改成 `属性伪装`，台架一声不响。改成台架里另存一份 `EXPECT_TITLE` 才会响（这就是"两份实现对得上若共享同一个会坏的原语，信心恰好是零"）。
  * 台架自己也被变异验过四种破坏：改标题 / 给 `.console` 塞 `min-width:900px` / 让 `applyPage` 不再藏面板 / 删能力闸门 —— 每次退码非 0 且点名对应那条，还原后回全绿。其中先试的"删 markup 里的 `hidden`"**不是台架瞎**：`applyPage` 每次切页都重设 `hidden`，那个变异本身是惰性的，换成改 `applyPage` 才真的破。
  * 只在本地跑（要 Chrome），CI 不跑；`tests/` 那 12 个静态套仍归 CI。

* **视觉层照 `material-web 2.5.0` 重做**（「完全重构，结构你自己先定」）：
  * **字阶换成包里的 `md-sys-typescale`**（`tokens/versions/latest`，34.0.21）：11 / 12 / 14 / 16 / 22 / 24 / 36 / 45。原先那套 11/12/**13**/14/16/22/**38** 里 13 与 38 根本不在表上 —— 同一屏里 12 与 13 并排，看不出区别、只觉得"没对齐"。字重上限从 700 收到 **600**：页名 24/600、英雄数字 45/600、板块标题 14/600、列表行按 M3 的 headline/supporting 分成 16/500 + 12/400。
  * **卡片改回 M3 的"三选一"**：原先描边 + 投影 + 浅底三样同时上，现在只留 1px 发丝线（outlined 那一档），投影去掉。
  * **行的按压改成 state layer**：`on-surface` 8% 悬停 / 12% 按压叠在内容上，不再整块换底色、也不再缩放 —— 深色主题里"亮起来"会被读成选中态。底栏按压从 0.92 收到 0.94（M3E 的 press 量级）。
  * 主页那张卡里只有一个「运行」板块，去掉"盒中盒"的底色；日志台去掉逐行分隔线（300 行就是一屏栅栏）。
  * **删死规则 65 行**：`.btn` 家族、`.fab`、`.icon-add`、`.app-row`、`.card-quiet`、`.hint-warn`、`.sheet`/`.dialog`，以及那套假 ripple —— 注释还写着"圆由 JS 在 pointerdown 时插入（见 wire 里的 rippleAt）"，而 `rippleAt` 早就不存在了，组件自己的 ripple 在 bundle 里。**删前删后八页逐像素 0 差异**，这是"只删了死代码"的证明。
  * 形状档核对过：卡 20 = `corner.large-increased`、英雄 28 = `extra-large`、板块 11 = 20 − 1px 边框 − 8px 间距（同心）、底栏胶囊 22 = 28 − 6（同心）。
  * 417 实测（浅色，八页）：横向溢出全 0；导航台架 14 步（四格底栏 + 四个二级页开/关 + 二级页直接切一级页）全部对上；12 个测试套全绿。

* **功能菜单拆细成四项，二级页接上系统返回**：「后端与名单」这一项太胖、菜单又只有两行太空，现在拆成 **应用名单 / 后端配置 / 系统属性伪装 / Verified Boot 哈希**。名单与配置回到各自一页（上一版合过，合起来在 OMK 126 条名单下把配置推到 7000px 之外）；Verified Boot 从属性页里那块 `.grp` 独立成页（它不受「开机重置属性」开关影响，本来就是另一件事），菜单行受命令能力门控（`boot-hash` / `props-boot-hash` 不在就不显示）。
  * **系统返回回菜单**：进二级页时 `pushState` 一条（`drillDepth`），系统返回或顶栏箭头都退这一层，落点是功能菜单；一级页上没有可退条目，返回仍是一次退出管理器。从二级页点底栏切到别的一级页时，先把这层历史退掉再落到目标页（`pendingTab`），否则一级页上会凭空多出一条可退记录。
  * `PAGES` 8 项（4 一级 + 4 二级）、`SUB_OF` 四条；`ensure('apps')` → lists、`ensure('boot')` → props（同一个命令）、`renderAll` 各画各的；`renderFunc()` 只做一件：按能力显隐 Verified Boot 那一行。`.menu-row` 自己设了 `display:flex`，补 `.menu-row[hidden]{display:none}` 才能真的关掉。
  * 417 实测：`boot / 功能 / 打开四项各一次 / 每次返回 / 二级页直接切日志 / 关于 / 主页` 全部对上（hash、标题、底栏高亮、返回箭头、唯一面板、英雄卡），横向溢出 0；进二级页 `history.length` 1 → 2，返回后菜单里四项都在。
  * `tests/ui-shape.js` 58 条；新断言做变异验证：去掉 `pushState`、删掉 `.menu-row[hidden]` 都会红。

* **底栏收成四格，功能做成二级菜单**：一级只留 `主页 / 功能 / 日志 / 关于`，后端与属性收进「功能」这张菜单（先两行，随后拆成四项，见上一条）。点进二级页后**底栏不改**、仍高亮「功能」，出口是顶栏左上的返回箭头（`#/backend`、`#/props` 各有自己的 hash，`SUB_OF` 把二者挂到 `func` 下）。
  * 药丸 **300 → 250**（四枚图标 + 一个展开的名字）；二级页隐藏英雄卡、顶栏钉住并显示返回箭头，主页仍旧随内容滚。
  * `PAGES` 变成 6 项（4 个一级 + 2 个二级），`applyPage` 用 `barTabOf(name)` 决定高亮哪个一级；`goBack()` 回到 `SUB_OF[S.tab]` 并同步 hash；`ensure('func')` 直接返回（静态菜单，不取数），`renderAll` 对它不做任何事。
  * 菜单卡 `padding:0`、行自己留 sp6，文字左缘仍旧对齐到那条 41；新增 `.menu-txt small` 一行说明（12/on-variant）。
  * 417 实测：`boot / 功能 / 后端与名单 / 返回 / 系统属性 / 日志 / 关于 / 主页` 八步全部对得上（hash、标题、底栏高亮、返回箭头可见性、面板唯一、英雄卡只在主页），横向溢出 0，药丸 250×58 落在 83…333。
  * `tests/ui-shape.js` 的导航断言按新结构重写（tab = 一级页、二级页都挂在存在的父级、功能页恰好两个菜单行、返回钮只给二级页、`goBack` 回父级），共 **54 条**；变异验证过的两条：把菜单行目标改掉、把 `barTabOf` 去掉都会红。

* **底栏回来了：六格悬浮药丸，替代「概览 → 四个二级页」的下钻**。下钻那一版把五个页藏在概览的一张入口列表后面，概览只剩「门」而没有内容；现在六个目的地并列在底栏上，每一页都能直接到。
  * **底栏形态**：`surface-high` 药丸 + 1px `card-line` 描边 + 8px 投影，离底 20 + 安全区；**非选中只留图标，选中那格展开成「图标 + 名字」的胶囊**（`max-width` + opacity 过渡，340ms 过冲曲线），按压缩到 0.92。六个图标 + 一个展开的名字在 417 CSS px 下放得下：实测药丸 350 ≤ 401，三后端 × 六页横向溢出都是 0。
  * **顶栏撤掉返回箭头与下钻语义**：六页平级，没有上一级；`applyPage` 只管页名、英雄卡显隐、底栏选中态（`is-active` + `aria-current`）和二级页的 sticky 标题。概览的滚动位置仍在切走前记下、切回时还原。
  * **切页只改 `#/` hash，并且走 `replaceState`**：不往历史里堆条目，`webView.canGoBack()` 保持原样 —— 系统返回（手势/返回键）一次就退回管理器，而不是逐页后退。`popstate` 只接真正的前进/后退与深链（`#/props`）。面板入场方向跟底栏的左右排布一致（往右切从右滑入），仍是 24px / 200ms 的 WAAPI 位移，不碰高度、不盖遮罩。
  * **浮层让位重新量过**：`.wrap` 的 `padding-bottom` 改成 104px + 安全区（药丸离底 20 + 高 58 + 气口），提示条抬到 `bottom: 88px + 安全区`（实测与药丸上沿留 10px）；多选时底栏整条 `display:none` 让给批量条（两者占同一条底边，叠在一起没法点）。
  * `tests/ui-shape.js` 增加「底栏导航」一组断言（PAGES 六项、tab 与 PAGES 一一对应、每个 tab 图标都在 ICON 表里、`.tabs` 钉底、选中用 `secondary-container`、`.wrap` 让位 ≥96、提示条 ≥72、`applyPage` 同步选中态、`goTab` 自己完成切页、多选让位、`replaceState`、入口列表与返回钮无残骸、滑动期间裁切），共 **50 条**全绿。
  * CDP 实测（417×900）：六页 `hash / 标题 / 英雄卡 / 选中态 / 面板` 一一对应，`history.length` 点完六页仍为 1；药丸 350×58 落在视口内，选中项标签宽 28.2、其余 0；提示条 757–812 对药丸 822（间隙 10）；滚到底时内容最后一行与药丸上沿的最小间隙 26px。

* **「应用列表」并进「后端与格式」，底栏六格 → 五格**：名单本来就长在后端的文件里（Tricky 的 `?`/`!`、TEESim 的 `@用户`、OMK 的 `scoop` 各说各的语法），把它拆成单独一页反而让「这个后端怎么记条目」分散在两处。现在后端页上半是**名单**（分段视图、搜索、选择、列表、批量条原样搬过去），下半是**配置**（条目语法说明 + 按后端渲染的可编辑字段 + keybox），两个 `.grp-t` 标题分开。
  * 底栏这一步先变成 `概览 / 后端 / 日志 / 属性 / 关于`（药丸 350 → 300），随后按下一版再收成四格；`#/apps` 深链移除，`?tab=apps` 不再可用。
  * 取数链：后端页要**同时**拿名单与配置，`ensure()` 拆成 `ensure('backend')` = 两路并发 + `ensureNeed(need)` 各自去重；`withBase` 那条基础链固定取 lists（英雄卡要用），「关于」页跳过。顺手补了 `S.apps` 的默认 `[]` —— 之前它只在取完数才建，深链直接进后端页时 `renderApps` 会抛 `Cannot read properties of undefined`。
  * 多选仍只属于名单区：离开后端页自动收起（`body.is-selecting` 时底栏整条让位给批量条）。
  * 417 实测（三后端 × 五页）：横向溢出全 0、每页只显示一个面板、英雄卡只在概览出现、药丸 300×58 落在 58…358；后端页名单 12 行、配置 2 组（TEESim），滚到底能看到「配置」分隔；多选时 `tabs display:none`、批量条 top 832。
  * `tests/ui-shape.js` 加一条「名单区与配置区同在后端页」（同时断言 `#p-apps` 已不存在），共 **51 条**；变异验证（把「名单」标题改掉）会红。

* **界面整合：同一件事只留一处**。概览的「运行 / 目标 / 日志与属性」三组合成一组（日志字节数归日志页、属性开关归属性页，目标文件与上次写入并进「运行」）；「关于」的界面自检与外观合成「界面」，设备并入「设备与路径」，删掉重复的「后端模块」格；「后端与格式」的配置表单改成**一个文件一组**（TEE Simulator 一组、Tricky 一组、OMK injector/config 各一组），目标格式与路径摘要压成两行提示，设备身份用组内小标题分隔。417 宽下三后端 × 六页横向溢出仍为 0。

* **按三个后端分别适配上可视化界面（api 4）**：名单不再把目标文件当成清一色的裸包名，而是按各上游自己的语法解析、展示与写回。
  * **Tricky Store OSS**：`target.txt` 的行内 `#` 注释、`pkg?`（强制叶证书破解）与 `pkg!`（强制证书生成）都被识别；同一个包名出现多次时按上游语义取最后一个模式。名单行尾新增 `自动 / 叶证书 / 证书生成` 模式按钮，点开即写，只改这一行的后缀并保留注释与缩进。新增命令 `set-mode <包名> <auto|leaf|generate>`（写命令，走 `webui_lock`）。
  * **TEE Simulator**：`apps` 里的 `pkg@用户` 与 `uid:数字` 原样保留；界面把前者显示成「用户 N」标签、后者显示成 `UID N` 行；按用户条目移出时只删对应 token，卸载一个包时连同它的 `@用户` 变体一起移除，`uid:` 因无法反查包名而保留。
  * **OhMyKeymint**：`scoop` 仍只接受包名；后端页展示 injector 的 filter / intercept 与 config.toml 的 trust 摘要。
  * **新增「后端与格式」二级页（可编辑）**：按当前后端分别渲染目标语法/条目分布与**可手动配置**的表单 —— TEE Simulator 的 default profile（mode、keybox、patchLevel、osVersion、autoInclude、设备身份）、Tricky 的全局补丁表、OMK 的 injector（main/filter/deny/intercept）与 config.toml（main/trust/device）；三家共用 keybox 粘贴替换。只提交改动过的字段，未知键/非法枚举/日期/包名在写盘前拒绝，写前备份；TEE Simulator/Tricky 由各自 watcher 重载，OMK 写后请求 `restart.injector` / `restart.keymint`。
  * **命令层**：新增 `target-meta`（token + 基础包名 + 类型 + 细节）、`set-mode`、`backend-info`；`targets` 对 Tricky 返回有效 token 而不是带注释的原始行。配置写回新增 `teesim-save` / `omk-save-injector` / `omk-save-config` / `tricky-save-patch` / `keybox-save`，全部走白名单+类型校验+写前备份+原子替换。契约号 2 → 4。
  * **写回实现**：`teesim_set.awk` 只改 default profile 的标量/嵌套 patchLevel，其它 profile 与 apps 原样；`omk_set.awk` 按段改 TOML 标量、把多行 deny_packages 收成单行、缺段则新建；`tricky_patch_set.awk` 只改全局段并把裸值转成 `all = …`。三个 writer 重复写返回 same 且文件逐字节不变；OMK 有改动才请求重启 injector/keymint。
  * **同步按基础包名**：`build_app_list` 的卸载判定与新装判重都用基础包名，`pkg?` / `pkg@10` 不会被当成另一个应用；`.ts_ever` 与 `excluded` 也只记基础包名。修复了带后缀/用户变体的条目在卸载后残留、新装时重复追加的问题。
  * `tests/target-tokens.sh`（接进 CI，**55 条断言**）：三个后端的解析、增删、模式改写、快照差分、ever/excluded、三个 `backend-info` 解析器与 `is_target_entry`；`tests/config-write.sh`（**39 条断言**）：三个 writer 的替换/插入/嵌套/多行数组/新段/带注释段头/幂等。`ui-shape` 48 条；`contract-pair`（api=4）全绿。
  * 桌面 417 宽（CDP `Emulation.setDeviceMetricsOverride`）实测：三后端 × 六页横向溢出均为 0；Tricky 模式按钮与对话框、TEESim 用户/UID 标签、批量选择把 token 原样带进确认框；三后端表单可编辑并保存（演示状态回读）、keybox 粘贴对话框可用；演示数据新增 `?backend=tricky|teesim|omk`。设备上用一份临时模块副本跑通五条写命令：TEESim 模式/身份、Tricky 全局补丁与 keybox、OMK injector/config，含备份、重载请求、非法值拒绝与重复保存不落盘。

* **字体改为 `system-ui`（学习机上其它 WebUI）**：本机 WebView 156 下 system-ui 就按系统字体（Google Sans Flex）渲染。删掉整套字体探测/复制/hash 文件/`@font-face`/`fetch` 镜像：`env` 不再输出 `sys_font*`，不再往 `webroot/fonts` 或 `webroot/icons` 写 4MB 字体文件；关于页只写「跟随系统（system-ui）」。Material Web 的 `--md-ref-typeface-plain` 仍映射到 `var(--font)`。`tests/ui-font.js` 改为 **9 条断言**，专门防止再引入 `@font-face`/字体文件管线；8 个 shell 测试与 `ui-shape` 19 条全绿。

* **全量重构 WebUI：接入 `@material/web` 2.5.0（labs/gb Expressive）**：界面控件不再自己仿 Material，直接用组件；仍是单文件、不联网。
  * 组件：`md-gb-button` / `md-gb-icon-button` / `md-gb-list` / `md-gb-list-item` / `md-gb-switch`、`md-outlined-segmented-button-set`、`md-outlined-text-field`、`md-dialog`。原生按钮、分段、开关、输入框、确认框、首页入口和应用列表全部换掉；卡片、分组、日志台、提示条保留模块自己的布局。
  * 构建：`@material/web` 2.5.0 + Lit 3.3.3 经 esbuild 打成 **190KB minified / 40KB gzip 的 IIFE**，内联进 `index.html`；`m3.css` 用 adoptedStyleSheets 注入，颜色/字体/圆角通过未分层的 `--md-sys-color-*`、`--md-ref-typeface-*`、`--md-sys-shape-*` 别名映射到现有 token。**要求 Chromium 111+ WebView**（本机 156）；更旧的 WebView 会在顶部提示升级，而不是空白。
  * 应用列表用 `static` 列表项（行内还要放 + 按钮，避免嵌套 `<button>`），选中/悬停用 `::part(list-item)` + 自定义 selbox；行高 56、头像 40，选中 `secondary-container`。列表项的 Material Symbols 勾选被构建脚本关掉（界面不装图标字体）。首页入口改为 `md-gb-list`；搜索框、批量条、属性开关/输入框、确认框、日志分段全部组件化。
  * 顺手修掉英雄卡「立即同步 / 重新读取」两个按钮一直没有 click 监听的问题（现在接到 `doSync()` / `refresh()`）。
  * 维护：`tools/mwc-build/`（npm + esbuild，构建时用，不进刷机包）；`THIRD_PARTY_NOTICES.md` 记录 Apache-2.0 / BSD-3-Clause / 0BSD。`build.mjs` 用替换函数内联，避免 bundle 里的 `$1` 被 `String.replace` 当捕获组。
  * `tests/ui-shape.js` 扩到 **19 条断言**：解析内联 bundle 与 app 两段脚本，并检查 `md-gb-button` / `md-gb-list-item` / text field / dialog 的注册；8 个 shell 测试全绿。桌面 417 宽实测：应用/日志/属性/概览/关于五页横向溢出 0；应用行 56×335、头像 40、加号 32、标签不重叠；分段/搜索/批量条/对话框/开关/加入/移出/撤销均跑通。真机只读检查 WebView 156，未做真机界面截图。

* **按 Material Web 2.5.0 的 Expressive 模板调整交互形状**：只取 `labs/gb` 的令牌与组件解剖，不把 Lit/组件库打进单文件界面（官方 All 组件包约 455KB minified，且 MWC 已进入维护模式）。
  * 按钮按下时圆角从胶囊收成 8px，350ms 使用官方 `cubic-bezier(.42, 1.67, .21, .9)` 过冲曲线，松开弹回；FAB 保留自己的 50% 形状。
  * 分段选中与列表选中改用 `secondary-container / on-secondary-container`；列表选中头像用 `primary-container`。
  * 应用列表行最小 56px、头像 40px 圆形（官方 list-item 尺寸）；入口行最小 56px。
  * 417 宽复测：横向溢出 0；行高 56、头像 40、分段/列表选中颜色取到 `secondary-container`；`.btn:active` 解析为 `border-radius: var(--r-xs)`，过渡含 350ms 官方曲线。全部静态测试与 JS 语法通过。

* **目标名单可以减了（`remove-apps`）**：应用页「名单」视图点「选择」进入多选，底部条变成红色的「移出名单」（加入模式仍是主色「加入名单」），确认后**一次写入**；全选时会拒绝并提示「至少保留一个应用」。确认框会列出前三个包名。新命令 `remove-apps <包名,...>`（能力门；`api` 仍为 2，旧命令层没有它时名单页不出现「选择」）。
  * 只删请求里的包名：Tricky 保留注释、空行与其余行顺序；TEESim/OMK 只替换数组并保留其它字段。移出前把当前名单并入 `.ts_ever`，所以手工加进文件、还没同步过的包也会在移出后显示「已排除」，下次同步不会自动加回（卸载重装仍按原规则回来）。
  * 名单不允许清空：`remove_target_apps` 在结果为空时返回 3，界面提示先取消一个；读取目标文件失败/定位不到数组返回 2，不会伪装成「本来就不在」。
  * **移出后可撤销**：命令层返回实际被移出的 `removed_list`（不是界面勾选快照），提示条在 6 秒内提供「撤销」，走 `restore-apps` 精确恢复；列表刷新过、勾选里夹着已不在文件里的包时也不会多加。
  * `tests/remove-app.sh`（接进 CI，**43 条断言**）：三个后端、一次移出多条、`removed_list` 精确记录、本来不在、会清空、目标损坏、`ever` 与 `excluded`；三处变异（去掉空名单保护 / 不检测读取失败 / 不并入 ever）都验过会红。
* **命令层返回值的形状检查**：界面每次调用后校验自己真正会读的关键键（status / env / contract / boot-hash / sync / restore / remove / props 等）；缺键时横幅「命令层返回格式不认识」并停写，不再把字段名变化静默画成空值。`tests/ui-shape.js`（接进 CI，**19 条断言**）从 `index.html` 原样抽出 `KV_REQUIRED` / `parseKV` / `kvMissing` 执行，缺键、未知命令、`call()` 接线、超时标记、两段内联脚本语法与组件注册都覆盖；两处变异（少一个必需键、`call()` 不接 `kvMissing`）都验过会红。
* **应用页刷新图标与超时文案**：应用页工具栏加了一个图标刷新（选择模式下隐藏，避免把选中状态刷掉；靠右对齐），60 秒超时从「命令超时」改成「结果未知；已重新读取当前状态」，写操作本来就统一走 `reloadAll()`。
  * 验证：417 宽下应用页横向溢出 0；刷新图标右缘与卡片内容右缘对齐；批量条四件（已选 / 全选 / 移出名单 / 取消）落在卡内；桌面演示跑通移出→已排除→撤销、加入、刷新、缺键横幅与超时文案；全部静态测试与 JS 语法通过。

* **继续简化界面**：应用页把「只看未纳入」并进分段，改成 **名单 / 已安装 / 未纳入** 三个视图，少一个按钮；日志页把「分段 + 刷新」和「清空 + 自动刷新」拆成两行有意的控制条，不再由换行决定布局；关于去掉「安全区留白」和「上次命令」两行调试细节（`call()` 不再维护没有出口的耗时记录）。
  * 验证：417 宽下三个视图分别 10/9/2 行，未纳入选中态正确；日志两条工具栏、刷新文字「刷新」；关于 4 组、界面自检 5 块、路径 5 行；横向溢出 0。

* **全站留白与减字**：每个页面的文字之间都松了一档，同时删掉只解释不提供数据的句子。
  * 间距：板块内边距 12 → 16、板块间 20 → 24；网格行距 12 → 16；键值标签下距 3 → 5、注释行距 1.55；入口行 12 → 16；应用行 5 → 7；属性行 5 → 9（行高 1.5，实测行高 37）；日志行高 1.5 → 1.7 + 3px 行距；路径行距 2 → 6；工具栏间距 8 → 12；属性行与应用行的水平内边距归零，让所有内容左缘都落在 41（入口标题、状态标签、属性键、应用头像实测同为 41）。
  * 概览：去掉顶栏下方的设备注脚（设备信息移入「关于」）、入口的副标题与从未渲染出来的图标/箭头空位、状态卡里的路径与工具注脚（数据/目标路径改列在「关于」）；英雄卡不再重复守护进程数。
  * 属性：正常项不再逐行显示「一致」（17 行重复同一个词），只在不符/未定义时显示状态与期望值；开关与 Boot hash 的提示各缩成一句，输入框占位缩短。
  * 关于：删掉契约、取色、字体、深浅、生效值下方的长解释和页脚说明，只留标签/值；拆成「界面自检 / 设备与后端 / 外观 / 路径」四块，新增设备与数据/目标路径；日志页统计去掉 64KB 规则说明，并补上一直空着的「刷新」按钮标签。
  * 分组：概览的状态明细拆成「运行 / 目标 / 日志与属性」三块；属性按「构建 / 调试与安全 / 启动与验证 / 保修位」四组排（每组一块底，组标题 + 行）；关于四块含独立的「路径」组。
  * 层次：组标题升到 13/700 on-surface 并加主色竖条；入口标题 16 + ›；键标签降为 12/500（值仍是 16/600），组底色从 surface-high 抬到 surface-highest——页面、卡、组现在是三档底色，标题、值、标签也拉开三档。
  * 验证：417 宽下五个页面横向溢出均为 0；`.grp` 块 25…392 落在卡片内；入口标题/状态标签/属性键/应用头像左缘 41；属性正常项 10 条、ok pill 0；概览/属性/关于的组数分别为 3/5/4；日志刷新文字为「刷新」。

* **支持 OhMyKeymint（第三个后端）**：模块现在识别 `/data/adb/modules/oh_my_keymint`，维护 `/data/misc/keystore/omk/injector.toml` 里的 `scoop` 数组。只替换这个数组：注释、`version`、`[main]` / `[filter]` / `[intercept]` 与每个包的 `[scoop.<包名>]` 段逐字节保留；`config.toml` 完全不碰。写入前备份到 `/data/adb/omk/injector.toml.bak`，保留原文件的 owner / mode / SELinux 上下文，成功后写 `/data/adb/omk/restart.injector` 让 OMK 自己重载 injector。
  * **首次接入沿用现有名单**：`scoop` 已有内容时只把当前已装记成基线，不把已装应用批量灌入；之后新装自动加入、卸载自动移除、手删不回。`scoop` 为空时才按其它后端一样加入全部已装 + 三件套。
  * 三方冲突：`backends_conflict` 现在统计 TEE Simulator / Tricky Store / OhMyKeymint，多于一个启用就停止模块；描述统一写「多个密钥库后端同时启用」。
  * 状态文件**寄生在 OMK 自己的 `/data/adb/omk/`**（`.ts_*` 前缀，不往 keystore 目录里塞 dotfile，也不新开顶层目录）；`targets` 命令改走 `current_target_apps`（修掉旧代码会把整份 TOML 当名单吐出来的问题）；「关于」页的后端格改用 `backend` / `backend_name`，不再只认 TEE/Tricky。
  * `tests/omk.sh`（接进 CI，**42 条断言**）：scoop 多行/单行/空/缺失读取、定点替换、其它段与 per-package 段保留、内容一致不落盘、备份与重载请求、恢复单条（含 ever 更新）、批量加入、三方冲突矩阵，以及「首次沿用整条同步不改文件、有新装时写入」。三处变异（去掉沿用、冲突阈值、整份重写）都验过会红。

* **同步模型换成快照差分，墓碑文件整个拿掉**：加入的来源从「已装但文件里没有」改成「上一轮之后新装的」（`inst − was`），删除只删「上一轮之后卸载的」（`was − inst`），文件里其余条目原样保留。手动删掉的包仍然装着、但不在"新装"里，所以**结构上就不可能被回填** —— 不再需要 `.ts_removed` 与那份"上次写了什么"的 `.ts_written_last`；差分状态只剩 `.ts_installed_last` 一份基线，另加一份 `.ts_ever`（历次纳入的并集，只用于「已排除」判定）。
  * `excluded` 改成按 `.ts_ever` 现算（`已装 ∩ 曾经纳入 ∩ ¬目标文件`）。用已装基线会在 OhMyKeymint 首次沿用现有 scoop 时把 100 多个从未纳入的应用误标成「已排除」；升级后第一次成功同步会顺手清掉旧的墓碑文件（失败不删，便于回退）。
  * **空列表保护**：已装列表读空、但基线非空时（更像一次 `pm` 读取失败，而不是真把应用全卸了），自动同步放弃本次写入（`build_app_list` 返回 1，描述标失败）；界面「立即同步」与管理器「操作」按钮会显式设 `TAA_EMPTY_OK=1` 强制按当前已装处理。首次运行（没有基线）不受影响。
  * `tests/sync-guard.sh`（接进 CI，**9 条断言**）：两个后端真实的 `sync_*` 在空列表下返回 2、目标文件逐字节不变、基线不推进；`TAA_EMPTY_OK=1` 时按当前已装写入。两处变异（去掉保护 / 忽略强制标记）都验过会红。
  * `tests/sync-incremental.sh` 按新模型重写：**16 个场景 / 38 条断言**（首次种子、目标非空不种、新装进/卸载出、手加保留、手删不回、卸载后重装回来、手加回、已装为空、清空不回填、种子只种一次、状态只写已装、旧状态清理、首次运行不误报排除、空列表保护与手动强制、OhMyKeymint 首次沿用）。本机 mksh + toybox awk 跑同一份全绿。
  * 真机端到端（本机 config.json）：换算法后跑 `sync`，内容一致（125 条），文件 sha 与测试前**逐位相同**。

* **「已排除」可以一键加回**：应用页的「已安装第三方」视图里，已排除的行尾多一个 **+** —— 点它把包名写回目标文件（TEESim / OhMyKeymint 走各自的定点 awk；Tricky 逐行追加，原文件没有结尾换行时先补一个）。命令层新增 `restore-app <包名>`（能力门，`api` 仍为 2）：包名按 Android 规则二次校验，写之前持 `webui_lock`，本来就在名单里就返回 `restored=0` 且不落盘。统计行新增「已排除 N」；恢复成功后顺便按目标文件的实际条数刷新模块描述，不用等下一轮同步。OhMyKeymint 沿用现有 scoop 后，**「未纳入」的行尾也有同一个 +**（加入名单），加入时同步并入 `.ts_ever`，以后手动删掉仍会被认作「已排除」。顺手修了一个闭包洞：以前 + 只有一行时看不出来，多行都有 + 时所有按钮都会用循环最后那个包名（实测点 A 加的是 B），现在按行传参固定。
  * **批量选择**：应用页点「选择」进入多选 —— 只列「可加入」的应用（已在名单的直接隐藏），行尾圆点选中；底部固定条显示「已选 N / 全选 / 加入名单 / 取消」。加入走新命令 `restore-apps <包名,...>`（能力门，逗号分隔，全部校验通过后**只写一次**目标文件，OMK 只重载一次），旧命令层没有它时批量按钮不出现。列表/搜索/筛选变化时选中态保留，离开应用页自动退出。
  * **列表减噪**：整屏 100 多个「未纳入」不再挂红色标签（那只会变成红字墙），「未纳入」只用行尾的 + 表达；只有你手动删过的「已排除」保留中性标签。行尾 + 去掉了底色与边框（命中区仍是 48），批量模式的行也只有头像/名称/圆点。进一步只留必要数据：每行**只显示应用名**（包名在 title 里，搜索仍匹配包名；没有显示名时才显示包名），搜索框去掉独立标签只留占位，分段缩短为「名单 / 已安装」，统计只在搜索时补「显示 N」。
  * `tests/omk.sh` 增加批量写入与 ever 断言（**42 条**）。`restore-app.sh` 仍测单条包装（25 条）；`restore-app` 变薄包装后，cur 为空时用 `NR==FNR` 会吞掉第一条新包名，测试当场抓到，已改成按 `FILENAME` 区分。
  * `tests/restore-app.sh`（接进 CI，**25 条断言**）：两个后端的写回、已存在不落盘且文件逐字节不变、原文件无结尾换行不粘连、TEESim 的 `mode` / 其它 profile / 顶层字段保留、数组定位失败时放弃且不改文件。两处变异（不落盘、不补换行）都验过会红。

* **属性页新增 Verified Boot 哈希**：粘贴 `verifiedBootHash`（64 位 = sha256 / 128 位 = sha512）后写进 `ro.boot.vbmeta.digest`，只补空的 `ro.boot.vbmeta.hash_alg`。写后读回校验，不一致会如实报失败而不是"已应用"。它和伪装开关互相独立 —— 保存了就应用；只用 `resetprop -n`，重启回系统原值；配置文件 `/data/adb/ts_auto.boot_hash`（`600`）。
  * 命令层新增 `boot-hash`（读配置 / 当前 digest / 状态）与 `props-boot-hash <值|->`（保存 / 清除并立即应用）。只加命令、不改既有输出形状，`api` 仍为 2；界面按 `commands` 能力门显示，旧命令层上整块隐藏。
  * `tests/props-boot-hash.sh`（接进 CI）：格式校验、去空白转小写、原子写、非法值不覆盖、只在不同时写 digest、`hash_alg` 只补空、读回不一致报失败、无 `resetprop` 明确失败。**33 条断言**（Windows 本机跳过权限位那一条，其余 32 条通过；Linux CI 全跑）。
  * 界面：哈希块放在属性页应用按钮下方（当前 / 已保存 / 输入 / 保存并应用 / 清除），长哈希自动换行；保存与清除都走 `confirm`/提示，非法输入在本地先挡一次。

* **开机完成后第二遍复核属性**：`service.sh` 等到 `sys.boot_completed` 后把属性表再幂等跑一遍（已符合的不重复写）。有些机型在 post-fs-data 之后才落锁状态 / AVB 元数据，早段写入会被覆盖；这一遍兜住它，digest 同样按配置复核。

* **修：属性页的「立即应用」按钮一直是个空胶囊**：`btnPropsApply` 从未设置过标签，实测 24×36 的空白按钮。现在补上 `tune` 图标 + 「立即应用」。

* **命令参数统一做 shell 转义**：`run()` 以前把参数原样拼进命令串；boot hash 是用户输入，现在一律走单引号转义（值本身另有 64/128 位十六进制校验）。

* **CI 增加五项静态自检**：`tests/contract-pair.sh`（对账 `TAA_API`/`EXPECT_API`、写命令清单、界面调用的命令名与能力门）、`tests/props-boot-hash.sh`、`tests/restore-app.sh`、`tests/sync-guard.sh` 与 `tests/omk.sh`。契约对账来自上一轮真机横幅事故（界面停在 api=1、命令层已是 2），两种单边改动都验过会红。

* **没有启动器入口的应用也有图标与显示名了**：桌面缓存（`app_icons.db`）只有**有启动器入口**的应用，GMS / GSF / WebView / AR Core / SafetyCore / 开发者身份验证工具 这类后台组件在里面一行都没有，界面只能退成首字块（实测本机 122 个第三方应用里 12 个属于这一类）。它们的图标在 APK 里，而 Google 的包资源名被混淆过（WebView 的 `base.apk` 是 260MB、图标在 `res/j_` 这种名字下），按文件名抠图不可行、解析 `resources.arsc` 又不划算。
  * 做法：带一个 **3.6KB 的 dex**（源与编译命令在 `tools/icondump/`，源码只调公开 API、隐藏 API 走反射），在 `app_process` 里调 `PackageManager.loadIcon / loadLabel` —— 自适应图标由系统渲染好，顺带拿到中文显示名。
  * 踩到并修掉的两个坑：① 这台机器的 `app_process` 跑内置 `com.android.commands.pm.Pm` 会 SIGABRT —— tombstone 里写的是 `ClassNotFoundException`，也就是说 app_process 本身没问题，只是那个类在 API 37 上没了；② `ActivityThread.systemMain()` 报 `Can't create handler ... that has not called Looper.prepare()`，补一次反射的 `Looper.prepareMainLooper()` 才通。
  * 缓存：冷路 122 个包 **2379ms**（sqlite 重写全部 PNG 约 0.4s + app_process 的 ART 启动约 1.5s），界面每次打开都会重新问图标，所以落一份 `webroot/icons/index.tsv`（`包名<TAB>显示名<TAB>相对路径`，没有图标的记空路径）并用 `app_icons.db` 的 mtime 当失效判据；快路 **321ms**。新装应用的包名不在缓存里 → 自动退回冷路。
  * 实测（真机，122 个第三方应用）：返回行数 **110 → 122**，以前没图标的那 12 个拿到真图标 + 中文名（"Android System SafetyCore"、"Android 开发者身份验证工具"、"Android System WebView"、"Google Play Services for AR"…），文件 0644。冷/快两路输出**内容一致**，只差行序（页面按包名取用，不影响）。
  * 代价与边界：dex 只补"桌面缓存里没有的"、一次最多 60 个；`app_process` 需要 root（本模块本来就在 root 下跑）。若某台机器上 `app_process` 不可用，这一段整体跳过，退回首字块 —— 不会让 `icons` 命令失败。

* **「关于 → 应用图标」自己报数**：`appAvatar` 给每张 `<img>` 记 `ok / fail / none / pending` 四态，关于页那一格显示 `加载 N · 失败 M · 无缓存 K（· 待加载 P）`。分开这三层才有意义 —— **ok**=真解码出来了；**fail**=PNG 请求到了但管理器读不出来（相对路径没被宿主的资源处理器解析，`/data/adb` 是 0700、管理器是 uid 10222，只能走它的 root 路径处理器）；**none**=桌面缓存里本来就没有这个应用（后台组件，正常）；**pending**=`loading=lazy` 还没进视口（不算失败）。
  * 自检（桩传输层 + 122 条假应用 + 故意指向不存在的 PNG）：分桶实测 `{fail:61, pending:61}`，关于页那一格显示 `加载 0 · 失败 61 · 无缓存 0 · 待加载 61` 并带说明 —— 也就是**以后"没图标"会自己说是哪一层坏**，不用再猜。
  * 已知代价：`loading=lazy` 让视口外的图保持 pending，滚动才补齐；刷新（`重新读取`）会重开 `iconAsked`、再跑一趟 ~414ms。

* **WebUI 控制台（Material 3 Expressive）**：模块自带 `webroot/index.html`，在支持 WebUI 的管理器里点「打开界面」即可使用。分五页——概览（后端 / 目标文件 / 可写性 / 上次写入 / 监听方式 / 守护进程 / 日志缓冲 / 伪装状态 + 界面自身的桥接信息）、常驻列表（在线编辑 `rules.txt`，实时统计有效包名与注释）、应用（生效列表与已安装第三方对照、搜索、只看未纳入、一键加入常驻）、日志（末尾 30~300 行按级别着色、清空缓冲、可选 5 秒自动刷新）、属性（当前值 / 期望值 / 是否一致）。界面为**单文件、不联网、不引外部库或字体**；配色支持跟随系统 / 浅色 / 深色，并可拖动色相滑杆实时改整套颜色。
* **命令层契约 `contract`**：新增一条命令，回两行 `api=1` 与 `commands=<清单>`。界面开机问一次，拿自己期望的号（`EXPECT_API`）比对：**对不上就横幅明说「界面与命令层不是同一版」，并在传输层拒绝一切写命令**（`save-rules` / `sync` / `props-apply` / `props-on` / `props-off` / `clear-log`），读命令仍然放行 —— 出问题时最需要的恰恰是还能看到现场。
  * 为什么需要：两个文件虽然打在同一个模块包里，但迭代时**可以只推其中一个**（推 `webroot/index.html` 不用重装）。以前这种不同版只在界面上表现为"某个值怪怪的"，没有任何一处会明说自己读错了格式。改任何命令的输出形状都要把号 +1（两侧同时改）。
  * 演示台留了 `?badapi=99` 当正控制：横幅、写被拒、读放行三件事都能离线验，不用把设备搞成不同版。实测 `?badapi=99` 下 `call('sync')` 报「命令层契约不匹配（界面要 api=1，命令层是 99），已拒绝写入」，而 `call('status')` 照常返回。
  * 「关于与自检」新增一格「命令层契约」，把两边的号照实写出来（不匹配时标「不匹配，已停写」）。

* **WebUI 命令层 `webui.sh`**：`status` / `env` / `rules` / `targets` / `apps` / `icons` / `log` / `clear-log` / `props` / `props-apply` / `props-on` / `props-off` / `save-rules` / `sync`，输出机器可读文本（`key=value` 或 TAB 分隔），复用 `lib/` 的探测与同步逻辑，界面不自行判定任何状态。文本内容一律以 base64 传入并先校验字符集，命令名与参数只参与比较、不拼进 shell。
* **开机属性伪装开关**：`/data/adb/ts_auto.props_off` 存在即表示关闭，`post-fs-data.sh` 据此跳过 `apply_resetprop`；只影响下一次开机，应用列表维护不受影响。覆盖安装模块不丢失，卸载时随其它文件一并清理。
* **只读提取脚本 `backends/teesim_list.awk`**：从 `config.json` 中取出 `profiles.default.apps` 供界面展示，定位方式与 `teesim.awk` 一致（逐级定位失败即不输出）。
* `lib/tools.sh` 新增 `find_base64()`：与 `find_awk` 同样以「实际执行一次解码」来判定可用性，避免只有 busybox 本体、没编译 applet 时被误判为可用。

* **取色跟随系统（Material You 种子色）**：界面色相与彩度由系统强调色推导。种子按 SystemUI 运行时 overlay（`/data/resource-cache/com.android.systemui-accent-*.frro`）→ `settings get secure theme_custom_color` → 壁纸提取色（`dumpsys wallpaper` 的 `colorValue0`）→ 平台默认 `system_accent1` 四级回退，取到哪一级在概览页「关于 → 取色 / 生效值」里照实写出（含换算后的 `#RRGGBB`、生效色相与彩度倍率）。深浅以系统实际算出的结果为准（`dumpsys uimode` 的 `mComputedNightMode`，退回 `mCurUiMode` 的夜间位，最后才是 WebView 媒体查询）。种子写法兼容 `#RRGGBB` / `#AARRGGBB` / `0x…` / 裸十六进制 / 十进制 ARGB——纯数字串按位数区分十六进制颜色与十进制整数，否则 `808080` 会被读成 `0x0C5490` 那种深蓝。近中性的种子只跟彩度、不跟色相（色相在此时没有意义）。**跟的是色相与彩度，各角色明度仍用界面内置档位**——模块侧拿不到系统算好的 12 组色调表，只能拿到 overlay 文件里那些 ARGB。

* **字体也跟随系统（从设备上读族名，不再写死）**：原先的栈是 `system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Microsoft YaHei",sans-serif` —— 里面那几个**具体名字会抢在系统字体之前匹配上**。而 Chromium / WebView 在 Android 上有自己的一套字体映射（`sans-serif` 默认就是 Roboto），**根本不读框架的 `config_bodyFontFamily`**，所以 ROM 换了系统字体时界面会悄悄退回 Roboto。本机正是这一种：启用了 `org.lineageos.overlay.font.googlesansflex`（`cmd overlay dump` 里 `STATE_ENABLED`，目标包 `android`），系统各处都是 Google Sans Flex，只有这个 WebUI 是 Roboto。
  * 做法：`env` 新增 `sys_font` —— 找启用的字体 overlay → `pm path` 拿到它的 apk → 从 `resources.arsc` 里取出族名 → 用字体注册表（`/product/etc/fonts_customization.xml` 与 `/system/etc/fonts.xml` 的 `name="..."`）当白名单校验 → 界面把这个名字插到字体栈最前面。名字从设备上读，不写死，换 ROM 自动跟着变。
  * 三个坑都是实测踩到的：① `resources.arsc` 的字符串池是 UTF-16，不先 `tr -d '\000'` 就会吐出 `amily` / `edium` 这类碎片，看着"有输出"其实全废；② 逐个族名去 `grep` 验证要 160 次 fork，改成把注册表拼成一个白名单正则、一次 `grep -o -E "(...)"` 同时完成「取候选 + 验注册」；③ 「取最长」会挑到 `google-sans-flex-medium`（overlay 里 `config_bodyFontFamily` 与 `...FamilyMedium` 都在，medium 更长），那是 500 字重不是正文 —— 必须排掉 `-medium/-bold/-clock/-italic` 这类字重与用途别名。
  * 界面侧 `applyFont()` 只接受 `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`（族名会进 CSS），实测 `x"; background: red` 被拒并退回 `system-ui, sans-serif`。默认栈也去掉了那几个写死的名字。
  * 代价：`env` 从 727ms 涨到 1045~1135ms（多 4 次外部命令：`cmd overlay list` 45ms、`pm path` 56ms、注册表与 arsc 各一条管道）。`env` 只在打开界面与点「重新读取」时问一次，不在任何轮询路径上。
  * 概览页「关于 → 外观」新增「字体」与「生效值」两格，直接写明用的是哪个族名、来自哪个 overlay 包；读不到时那格会照实写"WebView 默认"。
* **颜色与深浅一律强制跟随系统**：删掉顶栏的色相滑杆与深浅切换按钮，也删掉 `localStorage` 里那两份偏好。理由是这两处都在让人不小心把界面调成和系统不一样的东西 —— 而他连着几轮的抱怨正是"不像系统的一套颜色"。少两个按钮也让顶栏干净下来。
* **系统强调色新增第一优先来源：SystemUI 的运行时 overlay（`/data/resource-cache/*.frro`）**。原先的两级种子（`theme_custom_color` → 壁纸提取色）在本机**都是空的**：`settings get secure|global theme_custom_color` 均为 `null`，`dumpsys wallpaper` 是 `isColorExtracted=false`（壁纸是 SystemUI 自带的渐变），`cmd overlay list` 里也没有色彩类 overlay —— 于是界面一直落在兜底色上，而系统其实有一套在用的颜色，只是没人去读它。
  * 那份文件是 SystemUI 的 ColorService 生成的 Material You 调色板，**用户手选颜色时它同样会被重新生成**，所以它比任何 setting 都权威。实测本机解出来 `system_accent1` 是一条青蓝阶梯：`400_light #6898a4`、`600_light #356570`，色相 212–216、彩度 C≈.054。
  * 格式是 `FRRO` 魔数 + 28 字节头 + 定长条目，条目形态逐字节确认为 `12 08 08 1c 10 <varint ARGB>` 紧跟 `12 <len> 0a <len2> <资源名>`（值在前、名字在后成对交替，`08 1c` 是 `TYPE_INT_COLOR_ARGB8888`）。shell 里没有能读它的东西，所以 `env` 只做「取文件 + base64」（4KB），解析在界面里做。
  * **自检用的是明度单调性**：一条 tonal 阶梯从 0 到 1000 明度必须不回升，不单调或不足 8 档就整份丢掉、退回下一级来源。这条判据当场抓出我第一版按 mtime 取文件取错了 —— `-dynamic-` 那份比 `-accent-` 新，但它里面**根本没有 accent1 阶梯**（是派生出来的语义色），"解析出 94 条"看着挺多却一条都用不上。改成先要 `-accent-`、没有才退 `-dynamic-`。
  * 界面里 `--primary` 是 `oklch(49% .19*sat hue)`，而系统 `accent1_600` 是 L .48 C .055 —— 明度同档，所以 `sat = C/0.19` 就能对上。原先的映射 `0.35 + C/0.13*0.65` 会把本机 C=.054 算成 .62（实际彩度 .118，又是系统值的 2.2 倍），这正是"色相明明差不多、看着却不像一套"的来源，已改成直接比值。实测最终 `--primary = oklch(49% .0545 215)`。
* **应用图标与显示名**：`webui.sh icons <包名,...>` 从桌面自己的图标缓存（Launcher3 系的 `app_icons.db`，实测本机 775 行 / 130 个包 / 平均 25KB）导出 PNG 与显示名，界面在「应用」页显示**图标 + 应用名 + 包名**而不是光一串包名。设备上既没有 aapt 也没有 ImageMagick，从 APK 里抠资源这条路走不通，而这份缓存存的正是屏幕上那张图。取不到（快捷方式、系统组件、非 Launcher3 系桌面）时退成首字块，行仍然完整可读。
  * 一个包在缓存里往往有多行（每个 activity、每个快捷方式、每个微件各一张）。**只按组件名最短挑会选中快捷方式**——实测 `com.termux` 拿到的是 New session、`com.MobileTicket` 拿到的是本人车票。排序键改成三级：类名以包名开头 → 类名带点（也是真 activity）→ 都不是（快捷方式/微件，如 `new_session`、`VIEW_MY_DOWNLOADS`、`/1`），同级再按长度。改完实测拿到 Termux / 铁路12306 / Google Play 商店。
  * 内层子查询**不能先 `group by`**：那样 rank 还没参与选择就被折叠成任意一行，第一次改完仍是 New session，去掉才对上。
  * 走文件不走 base64：平均一张 25KB、base64 后 35KB，几十张就是几 MB 要从 root shell 里穿过一次 `exec`。PNG 落 `webroot/icons/` 由界面按相对路径引用，实测 10 个包 219ms、6 个 209ms（一次 sqlite3 调用整批处理；逐个查实测 44ms/次，120 个包要 5 秒以上）。
  * 包名逐个校验（只留 Android 包名字符集，并挡掉 `.`、`..`、`/`）后才进 SQL——它们同时也会被拼进 `writefile` 的路径参数。实测传 `bogus/../etc` 不会在模块目录下建出任何东西。
  * 先画行、后补图标：图标这一步慢或失败不该让整页应用列表等着。搜索同时匹配应用名与包名（列表上显示的是应用名，只搜包名会让人搜不到眼前看到的东西）。
* **常驻列表页把条目摊开**：编辑器里只有裸包名，看不出"这一条到底进没进目标列表"。编辑框下面新增一份「当前常驻项」清单，复用同一批图标与显示名，并把**没出现在目标列表里的**标成「未生效」（多半是还没同步，或该后端跳过了不可见应用）。实测演示数据 3 条全部生效故无标签；往基线里塞一条 `com.example.notinstalled` 后标签正确出现、计数从 3 变 4。
* **不像包名的行会当场报出来**：`rules.txt` 里一行写错（多个空格、结尾少个点、开头是点）不会报错，只会**静默地永远匹配不上任何应用**，而统计却把它算进「有效包名 N 条」。现在按 Android 包名形态（`.` 分段、每段以字母开头）校验，把可疑行的行号与内容列成一条警告。实测：干净文件时警告隐藏；塞入 `com.foo bar` / `not-a-package-` / `..leading` 后正确报「有 3 行不像包名」并逐条给出行号。

* **没有底栏：导航改成概览页上的四行入口（二级页下钻）**：底栏整条删掉，概览页 = 英雄卡 + 入口卡 + 同步链路/配置明细；入口卡的四行是 常驻列表 / 应用列表 / 运行日志 / 系统属性伪装，每行 图标 + 标题 + 实时副标题（常驻 N 条、生效 N · 第三方 M、缓冲 N 行、开机写入 开/关）+ 右侧箭头。点一行进入二级页，顶栏左侧出现返回箭头，内容区只有那一页的卡片。
  * 二级页的顶栏用 `position:sticky` 钉住 —— 返回箭头是那一屏唯一的出口，长列表滚到一半不能让它滚走；概览不钉，内容照常滚出去。二级页隐藏英雄卡，一屏只有标题 + 内容，卡片离顶栏补 8px。
  * 导航状态写在 hash 上（`#/over`、`#/rules`…），顶栏箭头、系统返回键、点入口三条路合成一条 `popstate`；为什么不能用 `pushState` 见下面「系统返回键在二级页什么都不做」那条。概览的滚动位置在下钻前记下、返回时还原；`history.scrollRestoration = 'manual'` 必须设 —— 浏览器默认的自动恢复会在 `popstate` 之后把还原抹成 0（实测 52 → 0）。
  * 过渡沿用上一版：下钻从右侧滑入、返回从左侧滑入（24px、200ms、opacity 0.9→1，WAAPI 在合成器上跑）；返回时英雄卡一起滑。整页滑动、遮罩、高度同步一概没有。
  * 实测（626×1000）：首页 1052px、可见面板恒为 1 个；下钻后 `hero` 隐藏、返回箭头出现、`history.state.page` 正确；返回还原滚动位置 52；从「应用」点 + 跳到常驻列表后返回落到应用列表（Back 语义）；连点两次同一入口不增加历史条数；五页溢出 0 项（对照能报 2 项）；文本对比度浅色最差 5.37、深色 5.73，0 项不达标；连点 8 次（90ms 间隔）逐帧 71 帧「0/2 个面板可见、遮罩出现」为 0。

* **概览页不再塞两张卡：把「关于」挪到版本号后面**〔这条做出的浮层后来并成了第五个二级页，见下面「「关于」从浮层并成第五个二级页」〕。量了一下才看清挤的根子不是间距，是一页塞了两张卡 —— 626×1463 下：英雄卡 114 + 运行状态 535 + **关于 437** + 页脚 34。「关于」一个人占了整屏 **30%**，而它全是桥接 / 身份 / 工具 / 取色 / 字体这类诊断信息。现在点英雄卡里的版本号打开它（浮层，`max-height:86vh` 可滚，点遮罩 / 点「关闭」/ 按 Esc 都能关），内容在打开前重画一次所以在哪一页点开都是最新的。
  * 腾出来的空间用来把剩下的卡放松，而不是留成空白：格子内边距 12→16、格子间距 12→16、组间距 16→20、卡片内边距 20→26。卡高 535 → **591**，占整屏 40%。
  * 放松后网格又掉成一列（2×250+16 正好卡在 516 的边界上），格子最小宽度 250→240 拉回两列，实测 249+249。
* **跟手拖拽切页，并顺手治了「底栏上下跳」**：原来是指尖抬起才翻页。现在五个页面横排成一条轨道，拖动时整条轨道跟着手指走，松手按位移（>30% 屏宽）或速度（>40px 且 <300ms）决定翻页还是弹回；到头了给 0.32 的阻尼。起点在输入框 / 可横向滚动容器 / 底栏里时不接管，竖向仍由浏览器自己滚（轨道上 `touch-action:pan-y`）。
  * 至于「底栏上下跳动」：量了五页，底栏的 `top` 一直是 1385、高 58，真正变的是**宽度**（296 ↔ 322，标签字数不同）。真正在跳的是**整页滚动** —— 切页时文档高度变了，滚动位置被夹回去，看起来像底栏在动。
  * 所以顺手把滚动模型换了：`body` 不再整页滚（`height:100dvh; overflow:hidden`），改成**每页自己滚**（`.panel{max-height:100%; overflow-y:auto}`）。这样切页不会再有滚动位置被夹回去，文档高度恒定，也给轨道提供了固定的裁切框。
  * 结构上踩了两个坑，都记在代码里：① 裁切和位移必须是**两个元素** —— 写成同一个时 `overflow:hidden` 会把自己的第 2~5 页一起裁掉，第 1 页看着正常、切过去一片空白；② 裁切也不能放在 `.wrap` 上，它有 16px 横向内边距，相邻页会从那 16px 里露出边。现在是 `.pager` 负责裁、`#track` 负责动。
  * 面板不再用 `hidden` 切显隐（那样没法跟手），非当前页只标 `aria-hidden`。实测：拖到 -100 / -250px 时轨道跟到位；松手落在 -568（第 2 页）；五页都落在 left≈29、宽 568；文档不产生滚动。
* **恢复整页滚动；横滑两页之间留 16px 间隙**：上一版把滚动改成"每页自己滚"是过头了 —— 英雄卡变成固定 chrome、页面不再整页滚，手感不对。现在 body 照常滚（英雄卡该滚走就滚走），面板不再内部滚动；轨道高度由 JS 同步成**当前页的高度**（不取最高那页，否则每页底下都拖一段空白），内容变化时用 `ResizeObserver` 跟上。横滑时相邻两页原来严丝合缝，现在轨道加 16px `gap`，位移按「页宽 + 间隙」算，拖动和吸附都用同一个步长。实测：切页后轨道高度分别等于各页高度（591 / 531 / 725 / 333 / 777）；松手吸附落在 −584（568 + 16）；五页都落在 left≈29；620px 高视口下文档高度随页变化（817~1063）且能滚。
* **卡顿：按手机上必然贵的三个原语下手**（桌面这边复现不出来：252→366 个节点、切页无长任务、滚动两帧 12ms，所以只能针对机制改）：① `.track` 上的 **`will-change:transform` 撤成按需** —— 常驻的话浏览器会把"五个全高页面"合成成一个巨大的图层，手机上滚动必掉帧；现在只在拖拽期间加，松手即撤。② 轨道高度**不再参与过渡** —— 原来 `transition:height` 每帧都要重排一次，比高度突变更伤。③ 给 `.panel` 加 `contain:layout paint`，改一页不会让其它四页跟着重排。另外 `syncTrackHeight()` 里读 `offsetHeight` 是强制重排，`ResizeObserver` 一次渲染可能连触发多次，所以合并到 rAF、并且高度没变就不写 style。
  * 顺带定了上一轮悬着的取舍：**切页统一滚回顶部**。整页滚动 + 每页高度不同，不回顶就会从长页切到短页时把滚动位置夹回去（那个"底栏跳一下"）。实测滚到 257 时切页 → 归 0。
* **卡顿（第二轮）：把三条路径都量了一遍，再压手机侧独有的开销**。滚动 / 横滑 / 切页逐项测：帧间隔 p50 **17ms**、p95 18ms（就是 vsync），横滑处理函数 **0ms**、切页同步耗时 **1ms** —— 桌面浏览器上三项都跑满帧，复现不出来，所以只能针对"手机独有"的那几类下手。
  * ① **底栏去掉投影**：固定定位 + 大范围 `box-shadow` 盖在滚动内容上，是安卓滚动掉帧的经典来源；它本来就有 1px 描边钉住边界，珠子不靠阴影分界。
  * ② **不再在拖拽里来回切 `will-change`**：一个"五个全高页面"的图层反复申请/释放，比不做更卡。位移本身就会触发合成层提升。
  * ③ **图标提取不再抢首帧**：切到应用页先把列表画出来，再在 `requestIdleCallback` 里跑那个 root 任务（sqlite 查询 + 写若干 PNG，手机上一两百毫秒起，抢在首帧里就是"卡一下"）。每批 120 → 40，单次停顿更短。
  * 复测：三项仍是 17ms / 0ms / 1ms，图标照常加载（6 张解码完成）。
* **卡片边界不清晰：给卡片单独一档边线**。量出来的原因在**浅色**这边 —— 原来的 `--outline-variant` 是 L85%，而页底是 L98.5%，两者对比只有约 **1.35:1**，亮屏上那根 1px 线几乎看不见（深色那边是 L42% 对 L19%，反倒清楚）。新增 `--card-line` 令牌（浅色 L79%、深色 L47%，两套 hex 回退同步补上），卡片与悬浮底栏都改用它。实测：浅色边线对页底 **1.86:1**、对卡面 1.75:1；深色 **2.71:1** / 2.53:1。
  * 量这件事本身也踩了一下：`getComputedStyle` 读回来仍是 `oklch(...)` 字符串，用正则抓数字当 RGB 会得到 157.85 这种荒唐比值 —— 改成往 canvas 画一个像素再 `getImageData` 取真值。
* **概览卡片去掉「运行状态」小标题**：下面「同步链路 / 配置与写入」已经是同级小标题，叠两层同样式的标签只是多一行、多一层没有信息的层级。卡高 591 → **561**。
* **左右切页卡顿：把合成层还回来**。上一轮我为了"别让图层太大"撤掉了 `.track` 的 `will-change:transform` —— 那是个误判：没有它，拖拽时每帧都要在**主线程**重绘整片（五个页面），手机上就是"左右切页卡"。轨道高度等于当前页高度（约 568×800 ≈ 1.8MB），常驻一层并不贵；**要点是常驻**，在拖拽里来回申请/释放图层反而更卡。
  * 同时把拖拽本身的三处浪费去掉：① 位移基准与步长在「锁定横向」的那一帧算一次，不再每帧读 `clientWidth`（布局查询）；② `touchmove` 可能比刷新还密，位移合并到 `requestAnimationFrame`，每帧只写一次 `transform`；③ 用 `translate3d` 明示走合成。实测逐帧位移 −40/−80/…/−240 连续跟手，松手吸附到 −584；边缘阻尼 200px → 64px、短拖 30px 都正常弹回。
* **左右切页卡：不再用 JS 写 transform，改成原生横向滚动 + scroll-snap**。前两轮我在这条路上试了「撤掉 will-change」「再加回 will-change」「translate3d」「touchmove 合并到 rAF」—— 都没救回来，因为**逐帧在主线程写 transform 这件事本身**在手机 WebView 上就慢。现在把 `.pager` 直接做成横向滚动容器（`overflow-x:auto` + `scroll-snap-type:x mandatory`，面板 `scroll-snap-align:start`），跟手、惯性、吸附全交给浏览器自己的合成路径，主线程一帧都不用干活；整块触摸处理代码（约 60 行）随之删掉，只留一个 `scroll` 监听把底栏和状态跟过去。
  * 结构上顺带简化：中间那层 `#track` 去掉了（它存在的唯一理由是给 JS 位移当载体）。实测 `scrollWidth` 2904 = 5×568 + 4×16；切页后 `scrollLeft` 1168 / 2336 正好对上；直接改 `scrollLeft` 模拟用户滑到第 5 页，底栏与 `S.tab` 都跟到了 `props`。
* **页面滑动与底栏动效有时差**：两处叠加 —— ① 底栏要等滚动停 90ms 才更新；② 更新后那一格的变色（220ms）与展开（340ms）还在路上，于是「页面已经到了、底栏还在半路」。现在滚动监听**跨过中点就立刻切状态**（实测滚动后 30ms 内底栏已跟上），底栏仍等停下再取数、再同步容器高度（中途改高度会让纵向位置抖）；并且用户自己滚的时候给底栏加 `is-tracking`、把过渡关掉 —— 点底栏切换不走这条路，动画照旧。
* **补上 Compose 自带的三样东西**：差距不在布局，在**它每一块可点的 Surface 都自带的东西**我这边一样没有：
  * **按压反馈**：Compose 的 `Surface` 自带 ripple，网页这边点下去一直是"死"的。现在给 `.btn` / `.tab` / `.seg button` / `.icon-add` 加状态层（`::after` + `currentColor`）：按下**瞬间**出现、松开淡出，颜色自动跟着所在容器走；开关的 `::after` 是滑块本身，排除。
  * **弹簧动效**：Compose 走 `MotionScheme` 的弹簧，CSS 贝塞尔永远差一口气（起步与收尾没有过冲）。用 `linear()` 写了一条真正的阻尼振荡曲线（26 个采样点，峰值 1.06），Chrome 113+ 才支持 —— 不支持时整条声明作废、退回默认 ease，只是没那么弹，不会坏（已确认计算值里确实拿到 `linear(...)`）。
  * **形状档位对齐它的 `Shapes`**：8 / 12 / 16 / 20 / 28（原来是 8 / 10 / 14 / 18 / 20 / 24）。
* **抹掉最后三处「网页感」**：① `touch-action:manipulation` —— 不写的话浏览器每个点击都要等约 **300ms** 看是不是双击缩放，点哪儿都慢半拍（Compose 没这回事，这是"不如原生"最实的一刀）；② `user-select:none` —— 横滑时手指会把文字选中、冒出选择柄，是网页最明显的破绽（输入框、编辑框、日志台例外）；③ `overscroll-behavior:none` —— 划到头的回弹与发光也不要。
  * 顺带把「原生」这条路走到底试了一次：写了 Kotlin + Compose 的伴随 App（五页 + 悬浮药丸底栏，`dynamicLight/DarkColorScheme`、`PackageManager` 取图标、`HorizontalPager`），本机构建、装机、启动都验过（`Displayed +2s563ms`，无崩溃）—— 但**模块的「打开界面」按钮只能加载 `webroot/index.html`**，原生 UI 没有挂载点，所以它只能是另一个 App。既然要求"只能是模块"，这条路已撤回（提交 `2521c23` 是 revert），手机上的包也卸了。
* **按压反馈换成真 ripple**：上一版是"整块变亮"，没有起点，一眼能看出不是原生的。现在 `pointerdown` 时在**手指落点**插一个圆，直径取到最远角的两倍、扩满整块后淡出 —— 就是 Compose `Surface` 的那个效果。实测：在按钮 (20,12) 处按下，圆直径 183（按钮 111×38，最远角 91）、圆心正好落在按下的那一点，动画结束后节点自动移除。
* **底栏抽搐：选中项展开文字会让整条药丸在滑动中反复变宽变窄**。实测选中「常驻列表」时药丸 296→322，而它是 `left:50%` 居中的 —— 两边一起弹，看上去就是抽搐。改成**定宽图标 + 一个滑动的指示胶囊**：每格 52px，药丸永远 294 宽（五页实测都是 294）；胶囊的位置由**滚动进度连续插值**（位置 = scrollLeft / 页宽 × 格距），和页面同速，不是到点才跳。当前在哪一页改由顶栏大标题说（`概览 / 常驻列表 / 应用列表 / 运行日志 / 系统属性伪装`），小字那行仍是 `TS-AUTO-ADD · 设备 · Android 版本`。
  * 顺带修掉一处把我自己绊倒的错：`applyTab` 里写成了 `moveIndicator(i * TAB_PITCH)`，而 `i` 是 `showTab` 的局部变量 —— 整个 `showTab` 直接抛 ReferenceError，点底栏一下都切不了。另外 `applyTab` 会把指示胶囊拽回整格，滚动中的连续插值必须绕过它（`IN_SCROLL` 标记）。
* **底栏改成 M3 `NavigationBar` 的格子**：上一版为了消抽搐做成了纯图标，看着不像原生 —— 安卓原生底栏是**图标在上、文字在下、文字始终可见**，选中只多一圈图标后面的胶囊。现在照这个来：图标 24px、文字 11.5px 常驻、胶囊 52×32 正压在图标上（实测胶囊与图标盒的 y/高完全重合：15/32 对 15/32）；整条仍是定宽 324，滑动时不变胖瘦。窄屏 320 走媒体查询收一档（格子 52、胶囊 46），**步长改成按实际格子宽度算**（`tabPitch()`）—— 写死常数会在窄屏失配。
  * 顺带：当前页名仍在顶栏大标题里（`概览 / 常驻列表 / 应用列表 / 运行日志 / 系统属性伪装`），小字是 `TS-AUTO-ADD · 设备 · Android 版本`。
#### 优化

* **主页补一块「最近动态」，那 412 CSS px 的空白有了去处**：主页原先是英雄卡 + 一张「运行」（四格），最后一张卡下面空 **412 CSS px = 视口 975 的 42%**（逐行扫截图像素量的）。上一轮加的"短页居中"只把空白从下面挪到上下各一半，主页仍旧空 —— 因为这一屏缺的不是对齐，是内容。
  * 第三张卡给**最近 6 条日志**。它不另发命令：`ensure('over')` 一并把 `log` 拉回来，这一趟本来就是日志页要付的那一趟（`S.loaded` 认 need 不认 tab，之后进日志页不重复请求）。日志那一腿单独 `.catch()`：它只是主页的一块预览，不该让名单跟着画不出来。
  * **与日志页共用同一个 `logRow()`** —— 两处各写一遍行 DOM，时间列宽和级别图标就得各修一次。
  * 三条退路是在真页面里改状态再重画验的，不是看图猜：命令层没有 `log` → 整块 `hidden`、子节点 0、主页面板退回 208 高（不留空壳）；日志为空 → 「还没有日志 —— 模块只在开机与文件变化时写。」；读取失败 → 换成「日志读取失败，详见日志页」。有日志时 6 行 / 6 个图标、正文与 `S.log` 尾巴逐条一致。
  * `.home-recent .console{min-height:186px}`：日志只有两三行时这块会塌成一条，空白又跑回来。
  * 结果：主页空白 **412 → 56 CSS px**（417 宽，浅深两联横向溢出仍 0）。`tests/ui-shape.js` 加 7 条共 **79 条**；七条变异各红自己那条、还原后全绿。

* **板块分组从"一块底"改成 1px 描边**：后端页那张卡里两个板块（`config.json · default profile` 与 `keybox`）原本是 `--surface-highest` 的一块底，压在卡面上 —— 里面的 `md-outlined-text-field` 描边跟灰底糊在一起，11 个输入框连成一整块"看着像禁用态"的灰板。现在 `.grp` 无底色 + 1px `--outline-variant`，卡线仍旧用更深的 `--card-line`（一深一浅才不会读成双线）。`--block` 这个令牌同时下线：全文件只有 `.grp` 读它，留着就是死声明。
  * **加边框必须从内边距里扣掉那 1px**：`padding:var(--sp4)` → `calc(var(--sp4) - 1px)`，否则整块文字右移 1px、全站那条 41 的对齐线断掉。用 CDP 逐页量：后端页与属性页的板块标题左缘 **41.00**、正文左缘 **41.00**、偏移 **0px**，浅深两联一致。
  * 主页那张卡里只有一个板块，`.home-card .grp` 现在撤的是边框（原先撤底色）—— "一层卡里再套一个面就是盒中盒"这条判据没变。
  * `tests/ui-shape.js` 加 2 条（板块不吃底色、内边距扣 1px）。三条变异：`--block` 复活、内边距不扣 各红自己那条；把 `.grp` 改回底色**同时点亮两条** —— 它确实同时违反两条，不是断言重叠。
  * 417 / 360 / 320 × 浅 / 深，八页横向溢出仍全 0。

* **日志行归一：emoji 前缀换成四个统一图标，每行拆成三列对齐**：脚本在日志与状态描述里写 emoji 当级别前缀（扫 `module/**.{sh,awk}` 得到 **23 种**：⚠️🧩❌✅⛔ℹ️🚀🔄📝🧹🛠🔌📜🔍👀🎯🕒💡📁🔧📦🔁🔑）。界面照抄就等于在 Material 图标之外再养一套图形语言 —— 一个日志台里同时有 👀 和别的页的内联 SVG。
  * **只能在渲染侧做**：缓冲里已有的行早就带着 emoji 落盘了，改脚本只影响新行。`logParts()` 把一行拆成「时间 / 级别 / 正文」，`EMOJI_RE` 用 `\p{Extended_Pictographic}` 连变体选择符与 ZWJ 一起吃掉；级别仍走原来的关键词判据（`失败/超时/错误` → err，`警告/未能/不存在/未找到` → warn，`完成/就绪` → ok），带 emoji 但没命中关键词的算 info。提示条那侧加 `stripEmoji()`：`description` 是脚本写的 `✅ [...]`，而提示条自带 warn 图标。
  * **三列网格**：`.log-line{grid-template-columns:auto 16px minmax(0,1fr)}` —— 图标列恒占宽，没有级别的行也把正文对齐到同一条竖线；时间列 auto 由最长那条定宽。折行的正文不再顶到时间下面。`ok` 的图标从裸勾换成带圈的（`checkc`）：info/err 都是圆底，裸勾比它们轻一档。
  * 工具条从三行散着并成两行（分段器一行；自动刷新 + 刷新 + 清空一行），`刷新` 不再靠 `#btnLogRefresh{margin-left:auto}` 单独挂在上行右端。
  * **量具换成 CDP 钉死视口**：临时用 `--window-size=417,975 --force-device-scale-factor=2` 截的那张，布局视口其实是 **491**（截图仍旧 834 宽，所以右侧看着被切一刀）—— 一次性截图不能当验收。改用 `Emulation.setDeviceMetricsOverride` 钉到 417 后产出的主页，与之前的台架截图**逐字节相同**（md5 `713720d8…`）：说明原先那批"八页 0 溢出"本来就是在 417 上量的，结论没被推翻。这次多拿到的是「点名哪个元素越界」，以及 360/320 与深浅两联：**8 页 × {417, 360, 320} × {浅, 深} = 48 组，横向溢出全 0、越界元素 0 个**。
  * 26 条样本行（含真机 `webui.sh log 12` 的原样输出）喂进抽出来的 `logParts`：残留 emoji **0 行**，级别判定逐条对过。`tests/ui-shape.js` 加 7 条，共 **70 条**；六条新断言各做一次变异，每次都恰好只打断自己那一条、还原后全绿。

* **短页垂直居中 + 圆角同心**：功能菜单、Verified Boot、日志这类内容比一屏短的页，以前贴着顶栏、下面空一大片。现在除主页外的页在内容区里垂直居中（`.wrap.center{justify-content:safe center}`，内容超出时 safe 自动退回从顶部开始，不会被推到屏幕外）；主页保持顶部对齐 —— 英雄卡是这一屏的锚点，居中反而不像仪表盘。
  * **圆角同心**：板块色块 `.grp` 的圆角 16 → **11**。同心公式是「外卡 20（边框外沿）− 1px 边框 − 8px 间距（卡内边距 24 − 色块外扩 16）= 11」，16 会让两个圆角各转各的。逐页扫过其余嵌套（底栏 28 + 胶囊 6 间距 = 22 ✓、分段 20 + 满圆 ✓、头像/开关是圆形不适用），没有别的不同心。
  * 417 实测：功能页卡片 top 297 / bottom 621（上 245、到药丸上沿 201）；boot 页 329…602；日志 174…744；属性页内容 976 > 900，`safe` 让它仍旧从 60 开始；主页不动。横向溢出全 0。
  * `tests/ui-shape.js` 加 2 条（居中类只在非主页出现、`.grp` 圆角 = 11），共 **60 条**。

* **切页动效换成 `MotionScheme` 弹簧**：原来写死的 200ms `cubic-bezier(.2,0,0,1)` 比它快一档。现在时长与曲线取 `--d3` / `--e-spring`，弹簧参数不是凭手感编的 —— 从 自家 依赖的 `material3 1.5.0-alpha28` 字节码里读出 `MotionScheme.expressive`：spatial = `spring(ζ0.8, k380)`、effects = `spring(ζ1.0, k1600)`。`--e-spring` 换成前者前 340ms 的 `linear()` 采样（峰值 1.007 = 1.5% 过冲），切页的 WAAPI 直接吃这个令牌；老 WebView 用 `CSS.supports` 探一下，不认 `linear()` 就退回贝塞尔，不会因为曲线解析失败把切页弄坏。桌面 417 实测：`duration 340`、easing 是 `linear()`、药丸 top 26 帧恒 822、裁切类覆盖 22 帧后摘除。

* **移除「常驻列表」：名单只有目标文件本身**。起因是上一版的结论 —— 增量同步已经接管了"新装自动进、卸载自动出、你手工改的不动"，常驻那一层只剩两件事，而两件都可以用目标文件本身表达。现在：
  * **名单 = 目标文件**（`config.json` 的 `profiles.default.apps` / `target.txt`）。界面上的「常驻列表」页、应用页的「+」加号、「常驻 N 条」、`webui.sh` 的 `rules` / `save-rules` 两条命令全部删掉；`rules.txt` 这个文件不再创建、不再读取、不再监听。
  * **首次安装种一次种子**：目标文件还没有内容、且没有任何基线时，第一次同步把谷歌三件套（`com.android.vending` / `com.google.android.gms` / `com.google.android.gsf`）写进去。它们是**系统应用**，`pm list packages -3` 看不到，不种就永远进不了名单。种完这一次之后，你从名单里删掉它们也不会再被加回来。
  * **契约号升到 `api=2`**：命令清单少了 `rules` / `save-rules``、`status` 少了 `rules_file` / `rules_exists` 两个字段 —— 这是形状变化，按规矩升号，界面与命令层版本不匹配时仍会横幅 + 停写。
  * 仍然保留的语义：手动删掉的（墓碑）不加回来；卸载后重装算新装；手工加进目标文件的条目保留，但那个应用"装了又卸"之后会被当正常卸载删掉（以前是常驻替它兜底 —— 现在要跨装卸周期保留，就靠"卸载后再装一次会重新加入"这条）。
  * 自检 `tests/sync-incremental.sh` 按新算法重写：**12 个场景 / 27 条断言**（首次安装种种子、目标非空不种、新装进/卸载出、手工条目保留、手动删除不回来、卸载后重装回来、手动加回撤墓碑、已装为空、清空文件、种子只种一次、状态记输入）。
  * 真机：目标 125 条在部署后**没有变化**（`config.json` sha `7e694b1e1855` 前后逐位相同）；`contract` 回 `api=2`、`targets` 仍 125；守护进程重启后只有一个监视进程。
  * 过程中我自己把界面文件切坏过一次：删函数用的是"找行首 `}`"的启发式，遇到 `countRules(){ ... }` 这种**单行函数**会一路吃到后面。已恢复后改用括号深度扫描（跳过字符串与注释），并在**写盘前**把脚本塞进 `vm.Script` 过一遍语法、再断言旧标识符清零 —— 壳层那次同类事故（`sh -n` 通过、但留下两行 `c` 碎片）是**真机冒烟**（`webui.sh contract`）才抓到的，说明 `sh -n` 挡不住"多了一条命令"这种坏法。


* **界面把「你手动排除的」和「没生效的」分开了**：墓碑功能带出来一个界面谎言 —— 一个被手动从名单里删掉的常驻条目，在常驻列表页上显示的是「未生效」，读起来像故障，其实是你的决定。现在命令层新增 `excluded`（一行一个被排除的包名），界面把这类行标成 **「已排除」** 并写明恢复办法（删掉后端的 `.ts_removed`，或把它从常驻删掉再加回）；真正的「未生效」仍是原来的含义。常驻页的统计行在有排除项时多一段「已排除 N 条」。
  * 新命令**不需要升契约号**：界面先从契约的 `commands` 清单里看有没有 `excluded`，没有就整段不问、退化成只显示「未生效」—— 这正是当初留 `commands` 的用途（加能力不用改号，缺能力不会崩）。实测：契约里去掉 `excluded` 时一次都不发这条命令，加上时发 1 次。
  * 自检（桩状态 + 三条常驻项分别"在名单里 / 被排除 / 未生效"）：三行标签实测为 `(无) / 已排除 / 未生效`；把排除集合清空后第二行变回「未生效」。真机 `webui.sh excluded` 写入两条后回两行、清掉回 0 行。
  * 顺带补一个漏：`cmd_excluded` 一开始没先 `detect_backend`，导致 `$ST_REMOVED` 是空的、命令恒回空 —— 真机一测就露馅（写入两条仍回空），补上探测后正常。
  * 也顺手把 CHANGELOG 里被反复插入撞出来的**三个 `#### 优化` 头并回一个**（同一节里不该有同名小节）。


* **同步改成增量：只加新装的、只删卸掉的，手动删掉的绝不再加回来**：以前每次同步都是「常驻 ∪ 已装第三方」**整份重写**目标文件 —— 手工作任何修改都会被抹掉，而且从名单里删掉一个已装的包，下一次同步又给你加回来。现在在**当前目标文件的基础上**做集合运算：
  * **加入**当前已装的全部、当前常驻的全部
  * **删除**「上次装了、这次没了」且不在常驻里的，以及「上次在常驻、这次撤出」且没装的；删除是对集合做 `delete`，**文件里本来没有就是空操作**
  * **手动删除 = 排除**：我们上次写进去、这次文件里没有了的条目记进**墓碑**（`.ts_removed`），**下次不再加回来**。墓碑在两种情况下自动撤销：① 它又出现在文件里（你把它加回去了）② 那个应用**被卸载过**（所以"卸载后重装"会当作新安装重新加入，正是要的行为）
  * 首次运行 / 刚升级（没有上次状态）时只做并集、不删也不记墓碑 —— 那时分不清"已卸载"和"你删的"，宁可贵一点
  * 状态撑在四个文件里：`.ts_installed_last` / `.ts_rules_last`（上次的已装与常驻）、`.ts_written_last`（上次写进去的完整列表，用来识别"是你删的"）、`.ts_removed`（墓碑）。`build_app_list` 先写 `*.new`，`sync_*` **写入成功后**才提交：失败不推进，否则那次卸载事件会被当成"已处理"而永远漏掉。卸载时一并清理
  * 自检 `tests/sync-incremental.sh`（CI 里一步）：十条语义 / 21 条断言 —— 首次运行并集、新装加入、卸载删除、卸载但在常驻里保留、人工新增保留且下一轮仍在、撤出常驻且未安装则删除、**手动删除不回来**、**卸载后重装会回来**、**手动加回撤销墓碑**、以及"状态文件记的是输入与写入清单而不是最终列表"。**四处变异都验过会红**（不记手动删除 → 4 条红；卸载不清墓碑 → 2 条红；加回不撤墓碑 → 2 条红；不保留文件现有条目 → 4 条红），并在**设备上（mksh + toybox awk）跑同一份**全绿
  * 真机端到端（本机 config.json，测完已恢复到与备份**逐位相同**的 sha `7e694b1e1855`）：先跑一趟立基线（`.ts_written_last` 125 条 = 目标 125 条）→ 手动从名单删掉 `ai.x.grok` → 目标 124**且两趟 sync 都不再加回来**、墓碑里出现它 → 把备份放回去再 sync → 目标回 125、**墓碑自动清空**、sha 与测试前逐位相同
  * 代价说明：这条改的是**语义**不是省 CPU（那趟仍要 `cmd package` 重算，靠指纹门拦重复；实测白跑只占 2.6%，所以没动开销那条路）

* **开机那趟"没变化"也要记一行**：`do_sync` 在指纹一致时是直接 `return 0` 的，什么都不记 —— 于是日志里 `🚀 开机完成（等了 12 秒），执行首次同步` 后面一片空白，读的人分不清是卡住了、没跑、还是跑了但没变化。**本机 10-28 10:37 重启后正是这一种**（现算指纹与 `.ts_fingerprint` 相同）。现在记 `ℹ️ 源数据与上次一致（指纹 N），跳过同步`。
  * 测的是设备上那份函数（`sed` 抽出 `get_source_fingerprint` + `do_sync` 原样 eval，桩掉 `log_info`/`run_sync`）：一致 → 只记跳过、不碰写盘；不一致 → 记开始、调 `run_sync`、把新指纹存回。第一版测试作废过一次：只抽了 `do_sync`，`get_source_fingerprint` 找不到，两种情形都掉进"开始同步"，看着像通过其实什么都没测。

* **守护进程的运行时文件不再人人可写**：框架调 `service.sh` 时不带 umask，实测本机 `.ts_daemon_pids.list` 与 `.ts_fingerprint` 落成 **0666** —— 前者是"下次开机要 kill 哪些 PID"的名单。现在 `service.sh` 开头 `umask 077`（`customize.sh:50` 安装时本来就是 077，同一模块不该两套文件两种权限），设备上已存在的那两个也当场收成 0600；验证：`umask 077` 下新建文件实测 `-rw-------`。
  * **`webui.sh` 故意没加**：它导出的 `webroot/icons/*.png` 现在是 0644，而管理器到底怎么读到它们的（打开时把 webroot 复制出去，还是就地读）没有实测过 —— 没验过之前把 022 收紧成 077 有可能直接把图标弄黑。这条留在"待验"。

* **同步"什么都没写"这种情况以前在日志里是隐形的**：`do_sync` 的 `case` 只记 `rc=0`（落盘完成）和 `rc=2`（失败），`rc=1`（内容一致、未落盘）**一行都不记**。界面上倒是分得清（`webui.sh sync` 回 `rc=`，前端会显示"内容一致，无需写入"），所以只有守护进程的日志缺这一格 —— 想知道"有多少趟同步是白跑的"只能靠减法：本机 45 天日志里 `开始=266 / 落盘=258 / 失败=1`，推出白跑 **7 趟（2.6%）**。现在直接记 `ℹ️ 列表内容一致，本次未落盘`，这个问题下次能直接读，不用算。
  * **这条测量顺带否掉了一个"优化"**：本来打算把变更指纹从"全部包名"收窄到"只有第三方"，因为 `packages.list` 里系统包一变就整趟重跑（约 16–20 次 fork + 一次 `cmd package` binder 调用）。实测本机 45 天：白跑只占 2.6%，而一次同步整趟 <1 秒（日志里"开始"与"完成"同一秒），266 趟 ÷ 45 天 ≈ 6 趟/天。**收益 2.6%、代价是"漏同步"的风险**（`-3 -u` 的口径与按 uid 过滤 packages.list 不完全等价），所以不做。同理，批量安装下的 trailing-edge 合并也不做：每趟列表确实变了，合并只是少写几次中间态。
  * 生效时机：`service.sh` 由框架在开机时执行，**下一次开机才用新代码**（本次只把文件放到位，没有在现场重启守护，避免半路换监）。

* **监听挂了要能自己说（重启留痕 + 指数退避）**：`service.sh` 的监听循环以前是无声的 `sleep 3` 死循环 —— 监视起不来（watch 数超限、目录被卸载、参数不被接受）时日志里一个字都不会多，表现就是"装了应用但列表不动"，而排查的人只看到最后一行"守护进程就绪"。现在记连续退出次数，第 2 次起 `log_warn` 一条写明"这段时间的安装/卸载不会自动进列表"，退避 **3→6→12→24→48→60 秒封顶**；活过 `WATCH_ALIVE`（10 秒）算正常一轮、计数清零。
  * 公式抽成 `lib/watch.sh` 里的纯函数 `next_backoff`，`tests/watch-backoff.sh` 直接 source 这一份逐档断言，并加了两条 grep 断言防止有人把公式内联回 `service.sh`（"一处来源 + 一条比对判据"）；CI 新增一步 `Watcher Backoff Self-Test`。
  * **第一版公式写错，是被这条自检当场抓出的**：`3 << (fails-2)` 配一条 `>=5 直接 60` 的特例，实测序列是 `3 3 6 12 60` —— 注释里写的 24/48 两档根本不存在。改完再跑才对上 `3 6 12 24 48 60`。
  * 自检本身也验过会红：把 `<<` 的位数改一档 → 退出码 1；把公式内联回 `service.sh` → 退出码 1；还原 → 0。（中途差点被自己骗了：`sh tests/... | tail` 之后取 `$?` 拿到的是 `tail` 的退码，显示 0 —— 去掉管道才是真的 1。）

* **安全区优先取宿主给的数**：KernelSU 把安全区做成一张 CSS 让页面去取（`/internal/insets.css`，实测本机管理器 v3.3.1 的 dex 里有这个路径，内容是 `--safe-area-inset-top/bottom/left/right` 与派生的 `--window-inset-*`）。界面在认出桥是 ksu 时请求它，`--inset-top` / `--inset-bottom` 改成 `var(--window-inset-top, env(safe-area-inset-top))` —— 宿主给了就用宿主的，没给（别的宿主、或该文件取不到）退 `env()`。「关于与自检」新增一格「安全区留白」，写出当前上下留白像素与**来源**（宿主 insets.css / env()）。正控制：注入 `--window-inset-top:24px` 后 `--inset-top` 解析为 24px，撤掉后回落到 env()。

* **「关于」从浮层并成第五个二级页**：入口卡里五行看着一样、点下去不一样 —— 四行走 `goTab` + hash + 返回箭头，「关于」开的是 `.dialog` 浮层（没有返回箭头、不进 hash、Escape 是"关掉"而不是"返回"，而且它已经改了 `location.hash` 那套导航，浮层是那一套之外的例外）。现在 `#/about` 就是第五个二级页：`PAGES` / `TAB_LABEL`（标题「关于与自检」）/ hash 正则 / `renderAll` 各加一格，入口行从 `data-open` 改回 `data-go`，`openAbout` 与浮层那三条接线（关闭按钮 / 点遮罩 / Escape）整块删掉，残留计数 `aboutDlg`/`openAbout`/`aboutClose`/`aboutTitle`/`data-open` 全部 0。
  * 内容装进 `.card.panel`（和其它页同一张卡的待遇），所以板块底色回到默认的"卡面抬一档"（1.143 深 / 1.116 浅），`.sheet` 里那条 `--block` 覆盖随之删掉 —— 浮层内不再有 `.grp`，留着就是死规则。
  * `ensure('about')` 显式不取数：那一页全是界面自检（status / env / 取色 / 桥接），基础链已经取过。**不写这一条会被原来那条三元当成 `props` 去读属性表** —— 页面表从 5 变 6 之后，"其它都走 props"这个隐含假设就不成立了。
  * 概览也不再顺手重画「关于」（以前浮层要随时可开，所以画概览就得连它一起画）。
  * 实测（走真实那条路，点入口行而不是改 hash）：`data-go=about` → hash `#/about`、概览面板隐藏、标题「关于与自检」、返回箭头出现、英雄卡与设备行隐藏、顶栏 `sticky`、两块各 2 列、文字左缘 41；点返回 → `#/over`、箭头消失、标题回「概览」。
  * 复扫：**4 个宽度 × 6 页溢出全 0**（320/360/417/626）；触控六页 self<48 只在日志页那 2 个相邻分段（47，邻居接住）、cov<48 全 0；「关于」页 1 个可点控件（返回）48 见方。
  * 顺带修掉旧标记里 `.dialog` 没闭合就撞上 `</main>` 的问题（以前靠浏览器隐式补闭合）。

* **板块各一块底（他点的这一条，收回"去掉填充面"里板块那一层）**：分列之后一个板块里挤着 8 个键值，只靠 12/20 的间距分组，读不出哪儿是一组。给 `.grp` 一块底色：卡面上用 `--surface-high`（与卡面比 **1.143** 深色 / **1.116** 浅色），浮层本身已经是 `surface-high`，所以里面改用 `--surface-highest`（1.143 / 1.092）—— 两处与"页底 vs 卡面"那档 1.118/1.11 同量级，也就是他验收过的那一步。
  * 底色定义在 `:root` 而不是 `.grp` 上：写在 `.grp` 上会**盖掉**浮层那条覆盖（自定义属性也是元素自己的声明赢过继承），实测色块和浮层同色、等于没加 —— 这条是靠"量色块 vs 它所在面"的读数 1.000 抓到并当场改掉的。
  * **文字左缘不许因为加底色而挪位**：色块用负外边距往外铺 12、内边距补回 12，所以块从 x=29 起、文字仍然精确落在 41（全站那一条内容左缘）。板块之间外距 20 > 块内 12，符合"外距不小于内距"。
  * 射程就到这里：格子内部、图标、入口行仍然不着色（概览填充面 7 → 9，多的就是这两块；「当前常驻项」不是 `.grp`，不受影响）。
  * 文字对比度复核：块上 46 个文本节点最差 **5.733（深）/ 5.368（浅）**，全页最低仍是英雄卡那个数字 5.54（浅色），未被这次改动拉低。
  * 扫描器跟着修了一条：负外边距的"故意出血"以前被 PARENT 规则报成溢出。现在按算术放行 —— **只能渗到它画在哪张面上的那层内边距为止**（从父往上累加 padding，遇到有底色的祖先就停）。第一版我漏了"停在有底色那层"，结果 `bust=5`（把色块钉成右边出血 40px，而卡内边距只有 24）也不报，是条没牙的规则；补上后它报 `超出=40 可出血=24`。320/360/417/626 × 5 页现在全 0。

* **英雄卡的操作行不再靠"随机换行"**：`.hero-actions` 原来是挂在数字那行尾巴上的 `margin-left:auto`，装得下就同排、装不下就换行。本机 417 装不下（数字块 + 两个按钮要 386，内容宽 335），换行后两键右对齐，**左边空出 98px** —— 那一行看着像没排完。现在写死成"操作行自己一行、两键等宽"：417 下每键 164、左缘 41 与其它内容同一条线；宽屏用 `max-width:340` 收到右侧，所以两种宽度下按钮的物理尺寸几乎一样，布局也不再取决于会不会换行。
  * 代价（写明）：**宽屏（平板 / 横屏，≥470 一类）英雄卡高 115 → 165**。本机不受影响（本来就换行，165 不变）。选确定性而不是给宽屏留一条同排路径，理由是同排的临界点会随文案长度移动（真机副标题「常驻 3 · 第三方 122 · 守护进程 1 个」比演示数据长），一条按像素定的断点迟早会翻脸。
  * 复扫：417 / 626 概览溢出 0 项；触控 self<48 仍是 2、48 带内死点仍是 0；字号 6 档 / 字重 4 档 / 左缘三处仍是 41 / 填充面 7，全部未动。

* **每个板块分两列（`--cell` 从来没被设过）**：`.grid` 写的是 `minmax(min(var(--cell,240px),100%),1fr)`，而 `--cell` 全站没有一处赋值 —— 于是永远走 240 的兜底，本机内容宽只有 335，**四个板块（同步链路 / 配置与写入 / 界面自检 / 外观）全部排成一列**。设成 150 之后每板块两列（列宽 158，对话框里 167）。
  * 宽度是按**真机 dump 回来的字符串**量的，不是按演示数据：值最宽的是「上次写入」那行时间 142，放得进 158；被挤的是注释行（日志缓冲 180、目标文件 169、关于页的说明 204~298）。
  * 注释行原来是 `white-space:nowrap` + `text-overflow:ellipsis`，一列变两列就把路径切成 `/data/adb/teesim/conf…`。改成换行，并且**在每个 `/` 后面插一个零宽断行机会**（`title` 仍给原文）—— 只靠 `overflow-wrap:anywhere` 会从单词中间劈开，实测断成 `config.js` + `on`。改完 `/data/adb/teesim/` + `config.json` 两行，文件名整块不断。
  * 断言：每条注释「去掉零宽字符后 == 自己的 title」，5/5 通过；417 下 5 页 CLIP 0 项。  * 顺带修了扫描器自己的一条假阳性：CLIP 那条原先只看元素盒与文字宽度，日志台里 `360 下 2px` 被报成"字被裁"，而容器 `scrollWidth == clientWidth`（压根没有横向滚动条，那 2px 是 emoji 前进取整）。现在 CLIP 与 VIEWPORT 用同一条规则：**滚动容器里的内容不算溢出**（那是设计，能滚）。合成正控制仍然报 `textW=224 cw=60`，所以这条不是把阈值放宽。


  * 高度收益（417 实测）：状态明细卡 **641 → 429**（−212），「关于」浮层 **753 → 576**（−177）；入口卡 337 不变（它是列表不是网格）。
  * **「当前常驻项」不跟着分**：那一格是图标 38 + 间距 12 + 包名，真机最长的 `com.google.android.gsf` 在 12px 等宽下要 158 → 一格 208，两列要 436，而可用宽度 335 —— 分不开，硬分只会把包名劈成两行。这条按算术留着（`#rulesResolved .grid{--cell:240px}`）。

* **字号七档收进令牌，并删掉一条永不触发的断点**：`:root` 新增 `--fs11/--fs12/--fs13/--fs14/--fs16/--fs22/--fs38`，44 处 `font-size:NNpx` 字面量全部改走令牌；改完文件里 `font-size:` 后面只剩 `var(--fsNN)`（脚本当场打印残留字面量 = 0）。以前 `:root` 里只有 `--sp*`，「写进 :root，下一轮就不会自创 12.5」那一步其实一直没做。
  * 顺手清掉两处自创档位：`@media (max-width:390px)` 把 38→30、22→18 —— 本机 417，这条**永远不触发**，而它自创的两档也不在七档里，整条删掉；对话框标题 `.sheet h3` 的 18px 是第八档，落到 16（标题行高 24 → 22，这是本轮唯一一处肉眼可见的改动）。
  * 复扫：417 下概览实际渲染 6 档（12/13/14/16/22/38）、字重 400/500/600/700 四档，与声明一致。

* **溢出扫描的 CLIP 规则改用 Range 量文字**：原先写的是 `scrollWidth > clientWidth`，而可点区那种伪元素不是 `children`，却会把 `scrollWidth` 撑大 —— 于是 `.switch` 被报成「字被裁」（sw=45 cw=42），那是假阳性。现在量文字自身的排版宽度（`Range.getBoundingClientRect()`），并配一条**合成**正控制：造一个 60px 宽、装 224px 文本的叶子节点，规则必须报它。上一版正控制借的是界面里的 `.path-v`，而它在演示数据下 0×0（压根没排版），对照等于没跑。

* **图标阶位与线宽统一，聚焦不再抖一下**：
  * 图标原来自 16/17/18/20/22/24 六种宽度里随手取。现在定成一阶：**导航与列表 24、chevron 20、行内按钮 18、小件 16** —— 入口图标 22 → 24、按钮内图标 17 → 18（chevron 20、返回 24、banner 18、加号 16 本来就在阶上）。
  * 线宽：卡片/入口行/加号/描边按钮原先是 1px 与 1.5px 混用，统一 **1px**；开关 2px 与 spinner 2.5px 保留（那是部件自身的比例，不是容器边线）。
  * **输入框聚焦不再改 `border-width`**：原来 1.5 → 2.5，控件会瞬间长高 **2px**、下面的内容整体下移 2px（点一下搜索框整页抖一下）。现在 border 恒 1px，聚焦加一圈同色 `box-shadow: 0 0 0 1px`（视觉 2px，布局零位移）。实测：聚焦前后 `rulesBox` 高度都是 180，**位移 0px**。
  * 复扫：626 与 320 溢出 0 项；浅色文本对比度最低 5.54、0 项不达标。

* **卡与卡之间不小于卡内边距**：原来卡片间距 16、卡内边距 24 —— 外距比内距还小，两张卡看起来比它们自己的内容还"亲"，版面就显得局促。间距统一到 **24**（`wrap` 的 gap 与概览里两张卡的间距），复量 hero→入口卡、入口卡→状态卡都是 **24**，与卡内边距同值；626 内容 987px 仍不滚，320 溢出 0 项。

* **字号收到七档、字重去掉 800**：全页原来有 **15 个不同字号**（10.5 / 11.5 / 12 / 12.5 / 13 / 13.5 / 14 / 14.5 / 15 / 16 / 17 / 18 / 22 / 30 / 38）和 5 档字重。同一屏里 12 与 12.5 并排，肉眼分不出来，只会觉得"没对齐"。收成 **11 / 12 / 13 / 14 / 16 / 22 / 38**（断点里另有 18 与 30 两个显示档），字重只留 400 / 500 / 600 / 700 —— 大数字从 800 降到 700，页面安静一档。阶位写进 `:root` 的注释，下一轮别再随手加 12.5。
  * 实测：hero 114 → 115、入口卡 312 → 337（副标题 11.5 → 12 让每行长 0.5px，五行累计 +25）、概览仍 1000px 不滚；626 溢出 0 项。

* **颜色层次：卡面与页底拉开一档**。以前卡面/页底只有 **1.07（深）/ 1.06（浅）**，卡几乎不像卡，全靠发丝线钉边界。改法是把页底压深、卡面保持：深色 `--surface` 19% → **16.5%**（实测 sRGB `#0d0e11`），浅色 98.5% → **99.2%**（`#fbfcff`），浅色卡面 96.5% → **95.6%**（`#eff0f4`）。复量：**1.12（深）/ 1.11（浅）**，进到 M3 常见的 1.1~1.2 区间。
  * 连带把浅色发丝线从 79% 收到 **77.5%**：卡面变深后 `lineVsCard` 从 1.75 掉到 1.71，收一档拉回 **1.79**（`lineVsPage` 1.98）。
  * 三套 hex 回退（`@supports not oklch`）同步改写，免得老引擎上还是旧的两档。
  * 复扫：626 与 320 溢出 0 项；文本对比度浅色最低 **5.54**、深色 **7.31**（属性页那处），0 项不达标 —— 页底变深让"页面上"的字更清楚，卡面上的字掉了 0.15，仍远高于 AA。

* **把三张卡收到同一条网格上**：精致感最先崩在"缩进线不止一条"。量出来以前是三条 —— 英雄卡内容在 **46**、入口行的图标在 **50**、状态卡的标签/组标题在 **56**，右边箭头停在 556 而卡片内容右缘是 570。改法：入口行改成通栏（行自己左右留 `sp6`，`overflow:hidden` 把悬停底色裁进卡片圆角）、英雄卡左右内边距从 `sp4` 提到 `sp6`。复量：**四条线全部落到 54**（徽章 / 数字 / 状态标签 / 入口图标），箭头右缘与卡片内容右缘对齐在 572。
  * 间距刻度里唯一的非 4 倍数 `--sp6: 26px` 收到 **24**（卡片内边距随之 26 → 24，页面高度不变）。
  * 分组标题从 `11.5px/700 + 0.7px 字距 + uppercase` 改成 `12px/600 + 0.1px` —— 中文不吃 `uppercase`，`.7px` 字距只会显得松。
  * 复扫：626 溢出 0 项、hero 不换行（114px）、浅色对比度 0 项不达标。

* **二级页不再重复设备行、概览不再以说明收尾**：
  * 二级页原来顶栏是「设备行 + 标题」两层，而进到某一页之后那一行只是重复概览的身份 —— 现在只留大标题，顶栏高度 **52**（改前是设备行 + 标题两层）。`.kicker` 自带 `display:block` 会盖掉 `hidden` 属性，所以补了一条显式规则（跟 `.back` 同一个坑）。
  * 概览底部那句「模块只在开机与文件变化时同步…」是解释不是数据，留在卡片末尾只会拖着两条小字收尾；搬到「关于」的最底部。概览的状态卡 **469 → 403**。
  * 复扫：626 溢出 0 项（概览与属性页）、浅色对比度 0 项不达标（最差仍是那处按钮文字 5.69）。

* **状态栏那条缝：查清了来源，这次改成让页面自己画**。先确认它到底是谁画的 —— `Theme.KernelSU.WebUI` 继承 `Theme.KernelSU`，两者的资源表里**都没有** `statusBarColor`、也**没有** `windowBackground`（`aapt2 dump resources` 逐条看），所以那条缝不是任何"颜色属性"，而是宿主窗口自己的底色：管理器的调色板。而页面底色是从系统强调色推出来的（`--surface` = L19% × 强调色彩的色相/彩度）—— 两个来源，永远差一档，改 CSS 是改不到的。唯一能让它们同色的是让页面画到状态栏**下面**：调宿主暴露的 `BRIDGE.enableEdgeToEdge(true)`，把它的让位 padding 归零，背景就由页面画（`body` 的 `--surface`），那条缝于是和页面同色。内容位置不变 —— `appbar` 的 `padding-top` 与 `.wrap` 的 `padding-bottom` 都吃 `env(safe-area-inset-*)`，而 viewport 早就是 `viewport-fit=cover`。**真机实测（2026-10-27）三样都过**：状态栏那条与页面同色；顶栏没有被状态栏压住（`env(safe-area-inset-top)` 在 edge-to-edge 下确实有值）；底部没有再出现手势把手 —— 上次担心的那根白色短横条这次没有。

* **再去掉三处"面"与噪音**：
  * **入口图标不再垫底盘**：五个 36px 的填色方块（`surface-high`）一屏排开，是入口卡里最后的"面"。去掉之后就是 M3 列表项的样子 —— 24px 格子里放 22px 图标、颜色 `on-variant`，层级靠标题拉。填充面 **5 → 0**；入口行距不变（58.8px —— 24px 图标仍小于两行文字块的高度），所以这一刀只减噪、不省高度。
  * **版本号从胶囊降成单调文字**：「关于」已经有单独一行入口，英雄卡里再挂一个 32px 的可点胶囊只是多一个"面"和一个容易误触的小目标。改成 `<span class="ver mono">`、不再可点，hero 高度 **122 → 114**，`.chip` 那三条 CSS 与 `verChip` 的点击监听一并删掉（全站只剩这一处用 chip）。
  * **kicker 不再全大写 + 字距**：`text-transform:uppercase` + `.5px` 字距 + 600 字重 → 混合大小写、`.1px`、500。那一行是全屏最吵的东西，而它只是设备注脚；安静下来之后大标题才是唯一重心。
  * 复扫：626 与 320 溢出 0 项，对比度 0 项不达标（浅色最差仍是 5.69 那处按钮文字）；hero 在 626 下不再被判为换行（`wrapped:false`）。

* **拿掉状态卡的 8 个填充格**：概览一屏原来有 3 个面板 + 8 个灰底格子（后端 / 事件监听 / 守护进程 / 日志缓冲 / 常驻 / 目标文件 / 上次写入 / 属性伪装）+ 5 个图标方块，卡片面积占整页 71% —— 卡片里再套盒子，看着碎。填充格改成无底色两列（列间 `sp5`）：填充面 **8 → 0**，概览页高 **1116 → 1000**（一屏放得下）、状态卡 **469 → 425**。
  * 先试过给每格加一条发丝线做分隔，看截图发现两列的格子高度天然不同（「日志缓冲」比「守护进程」多一行小字），线是**参差**的 —— 反而更乱，所以线也不要，分层只靠组标题（同步链路 / 配置与写入）与行距。
  * 两列而不是整行 label/value：整行会在 626 画布中间拉出几百 px 空洞，那是上一轮「像被拉宽的收据」的老问题。
  * 复扫：626 与 320 溢出 0 项、对比度 0 项不达标（文字从 `surface-high` 落回卡面，对比度反而更高）；「关于」浮层里的 `.card-quiet` 同步去掉分隔线，截图核过。

* **「关于与自检」多一条入口行**：它原来只有一个入口 —— 英雄卡里那个版本号胶囊（改触控高度之前只有 27px 高，而且看着像个标签不像个按钮）。概览的入口卡因此加第五行「关于与自检 · 桥接 / 取色 / 字体 / 设备信息」，两处开同一个浮层。实测：入口 5 行、点第五行浮层打开且页面仍停在概览；概览页高 1057 → 1116，626 与 320 溢出均 0 项。

* **属性表改成一行一项**：以前键与值各占一行（那是为了治「键值粘连成 `device_statelocked一致`」而改的），代价是 12 项要 47.3px 一行、卡高 753。现在同排显示（键 · 值 · 状态，列间 `sp3`），长值走省略号 + `title` 看全文；**不符**那一行让值单独占第二行，因为期望值是这一行存在的理由，不能被省略号吃掉。实测：行距 47.3 → 29、卡高 753 → 553、演示数据 12 项里被截断的值 0 个（把值列给到 1.3fr 之后）。320 视口退回两行（键本身就要 194px），溢出 0 项；属性页文本节点 43 个，最低对比度 5.69，0 项不达标。踩到的一处：`is-diff` 那行只靠网格自动放置，那颗 `不符` 胶囊会被塞进跨两列的一行、被拉成整条 514px 宽的红条 —— 落位必须写死（键 r1c1、胶囊 r1c2 且 `justify-self:end`、值 r2 跨行）。

* **小控件的触控高度补到能按得着**：量了一遍五页上所有可点的东西 —— 工具条按钮（`btn-sm`）只有 **30px**、分段按钮 **28px**、英雄卡里的版本号胶囊 **27.3px**，都低于 Material 3 组件的 40dp 基准（安卓无障碍建议 48dp）。改成 `btn-sm` 36、`seg button` 32（整条分段 38）、`button.chip` 32；字号与圆角不动，层级仍然靠基础按钮的 38px 压住。复量：五页最小可点高度 32（原来 27.3），概览页高 1052 → 1057，五页溢出仍 0 项。

* **概览不再三处报同一个数**：入口卡的四行副标题原来是实时计数（常驻 N 条 / 生效 N · 第三方 M / 缓冲 N 行 / 开机写入 已开启），而英雄卡与下面的状态卡已经把这几个数各报了一遍 —— 一屏里「常驻」相关计数出现 3 次、`rules.txt` 3 次、日志行数 2 次。改成入口只说**这一页是干什么的**（每行一个包名 · 保存即同步 / 桌面图标与应用名 · 可加入常驻 / 末尾 30~300 行 · 可自动刷新 / 开机写入的期望值 · 可立即应用一次），数字只留在英雄卡（摘要）与状态卡（明细）。复量：常驻计数 3 → 2 处、`rules.txt` 3 → 2、`1109` 2 → 1；`renderMenu()` 整块（13 行）随之删掉，入口卡不再参与重绘。

* **切页有过渡了（但不再是横滑）**：点底栏时新页面从目标页所在的方向滑进来 —— 位移 24px（窄屏按 5% 收，320 下 16px）、透明度 0.9→1、200ms，用 WAAPI 在合成器上执行、主线程零工作；点当前页与 `prefers-reduced-motion` 下都不播。位移只加在这一张卡片上：不碰容器高度、不盖遮罩 —— 之前「闪」的三条来源（高度跳、全屏遮罩、opacity 0→1 的入场重播）一条都没回来。整页滑过去需要把五页重新横排成轨道（就是刚删掉的那套），这里只做局部位移。
  * 实测（626×1000 与 320×900）：起点 24 / 16px、opacity .9，190~210ms 内回到 0 / 1；动画期间 `scrollWidth` 保持 626 / 320，没有横向溢出；连点 7 次（45ms 间隔）后只剩一个面板可见、`transform:none`、没有残留动画；逐帧采样 70 帧「同时 0 或 2 个面板可见」「遮罩出现」仍为 **0**；`prefers-reduced-motion: reduce` 下动画帧数 0（直接切）。
* **点底栏那一下的主线程开销**：原本一次点击会把当前页**画两遍** —— `showTab` 先用缓存画一次，`runChain` 的收尾又画一次；130 行的应用列表在 4× CPU 节流下每次多花 8.2ms 主线程和一条长任务，手机上就是点下去「顿一下」。现在 `ensure()` 返回「这一趟有没有真的取数」，只有取到数（或整份刷新、或取数失败要落状态）才重画；应用列表再加一道签名（两份名单 + 筛选 + 草稿基线 + 图标数），输入没变就不重建 DOM。实测（626×1000，130 行）：切回已经画过的「应用」从 **8.6ms / renderApps×2** 降到 **0.9ms / 0 次重建**（4× 节流；1× 下 4.4 → 0.2ms）；首次进入仍是完整一次（7~8ms）。
  * 「+」按钮的图标原来是每行 `innerHTML` 解析一遍 SVG，130 行就是 130 次；改成解析一次后逐行 `cloneNode`，首次进入的长任务 **74 → 53ms**（4× 节流）。图标再补 `decoding="async"`，插入与滚动时不在主线程同步解码。
  * 功能复测：搜索、生效/已安装切换、「只看未纳入」、图标到达、整份刷新之后都仍会重建（用节点身份与行数核过）；点「+」能把包写进草稿并跳到常驻页；取数失败也重画一次，否则状态行会永远停在「读取中…」（合成一条 reject 验过：状态行落回统计文案、snackbar 显示错误）。
* **`status` 不再重复算数（945ms → 615ms）**：原先 `status` 内部要跑 awk 提取（约 330ms）与 `pm list`（约 200ms）来给出「生效 / 第三方 / 常驻」三个数字，而界面为了展示列表本来就要取 `targets` / `apps` / `rules` 三份完整清单——同一件事做两遍，既慢又可能出现两份对不上的数字。现在 `status` 只报文件与运行状态，数字一律由列表数出来，英雄卡的大数字随列表（约 330ms）出现，不必等 `status`。
* **界面取数与渲染分层**：`loadX` 只写状态、`renderAll` 统一画一次（原先 status 与 env 各自重画英雄卡与三十来行列表）；三份列表合并为一次并发请求、三页共用；并发刷新共用同一个在途请求且只在成功后才记「已加载」（否则第二条链会拿空列表去画）；迟到的响应不再覆盖新一次的渲染。
* **交互细节**：搜索输入防抖 140ms（原先每敲一个字符重建两百多行）；生效集合建一次用到底；日志自动刷新走静默路径、不弹「读取中」遮罩，且内容没变就不重建节点、用户翻上去看历史时不拽回底部；主行动按钮改用 primary 角色（tertiary 是 hue+130 的对比色，跟随系统取色时可能正好是红色，会把「立即同步」画得像危险操作）。
* **属性期望值表单点维护**：从 `apply_resetprop` 的内联字符串抽成 `props_expect_pairs()` / `props_expect_rules()`，写入端与界面展示端共用同一份，不会再各写一遍后走偏。
* **界面取值方式按实测选定**：本机（XQ-DQ72，每次 fork 约 20~90ms）实测三种读法——逐个 `getprop` 17 项 277ms、一次全量 + `grep -F -f` 过滤 1692ms、一次全量 + 参数展开查表 228487ms；故采用逐个 `getprop`。`status` 与 `env` 拆成两条命令（后者含 busybox / inotify 探测与系统取色，只在打开界面时问一次）。这两步把 `status` 从 2452ms 降到约 950ms，再由上一条「`status` 不再重复算数」降到约 615ms。
* **WebUI 写操作的等锁时间**：界面侧等锁只等 6 秒（守护进程仍为 15 秒），超时提示「守护进程正在写入」——WebView 里的 `exec` 是同步的，等满 15 秒看起来就是界面卡死。
* **界面密度收紧**（412×900 视口实测）：英雄卡 325px → **204px**（−37%），整页 1341 → **976**（−27%），概览首屏可见行 **6 → 11/12**；生效数 60px → 34px，列表行 69 → 55，标签栏 68 → 50，按钮 46 → 38，留白与圆角整体降一档（不对称圆角与弹性动效保留）。收紧后重扫对比度：浅色最差 5.18、深色最差 4.58，114 个文本节点 0 项不达标。图标按钮收在 40px——M3 建议 48dp，这里已经偏低，不再往下。
* **界面按真实画布重做（626 CSS px，不是 412）**〔这条的 626 是错的，本机是 417，见下面「真机画布量错了 1.5 倍」〕：上一条密度收紧是在 412px 视口上调的，而本机 WebView 实际宽度是 **626 CSS px**（1644px ÷ 420dpi×2.625 换算），所以「还是丑」的成因不是松，是每一行都横跨整页——概览 16 行「标签贴左、数值贴右」，中间是 400px 的空洞，整页像一张被拉宽的收据。改动：概览与「关于」改成自适应网格（`auto-fit` + `minmax`，宽屏 2 列、窄屏自动降 1 列，不设断点），一行不再横跨画布；字号分五档（34 / 22 / 15 / 13.5 / 11），数字走大号、文字走正文；正常值不再着色（原先 12 个绿胶囊等于一排红绿灯，现在只有 warn / bad / na 画点或胶囊）；英雄卡与概览的重复项去重（后端、生效数、目标文件、更新时间各出现两处），动作按钮并入数字行；标签栏等分铺满；「关于」降为脚注层级。「生效应用 / 已安装第三方」从概览移除（英雄卡与标签角标已有），属性伪装移入「配置与写入」组。
  * **属性页原本读不出来**：键与值之间没有间隔，`ro.boot.vbmeta.device_state` 与 `locked` 与「一致」连成 `device_statelocked一致`。改成属性名 + 状态一行、当前值一行，不一致时同一行补出「期望 …」。
  * **删掉旧 `.tile` 样式时漏了两个消费方**——属性页与「无法连接」诊断面板都调它，前者退化成粘连、后者会直接抛 `ReferenceError`（正是最需要它说话的那条路）。两处一并改为新网格。
  * **量测改走 CDP 顶层文档**：`chrome --headless --screenshot` 给出过与真实渲染不一致的读数（报「重新读取」按钮被裁掉，实际布局正常），一度据此去做了一处对不存在问题的修复。现在一律用 `Runtime.evaluate` 在顶层文档量，溢出扫描覆盖 5 页 × {320 / 360 / 412 / 626} × 2 配色 = **0 项**；对照用 `flex:0 0 900px` 钉死一个溢出元素，能报出 2 项并点名到元素与上限值。上一轮据此加的 `.count-cap{min-width:max-content}` 经实测对任何宽度都不改变布局，已撤回。
  * 对比度见下一条末尾的复扫结果（本条改动后浅色最差 5.18、深色最差 4.58）。
* **形状与配色收成一套（走「中性表面」这条）**：上一条把版面修好了，但「怪」还在——一屏里同时有三套互不呼应的不对称圆角（英雄卡右下切一角、状态徽章是两对角圆两对角小圆的「叶子形」、主按钮又是另一组不对称），而**最大的色块装着最少的信息**（整块 `primary-container` 薰衣草紫只放了一个数字和两个按钮），再加上「运行中」用的固定绿（色相 155）与紫色毫无关系，两块撞在一起。改法：
  * 静止形状全部对称——按钮一律胶囊（表现力留给按下那一刻的 `pill → 圆` 形变，那是一瞬间的事，不会和别的形状并排打架）、卡片与格子单一圆角档位、对话框与提示条同理；`--r-xl` 18 → 16、`--r-2xl` 22 → 18。
  * 英雄卡改中性表面（`surface-low` + 发丝线），主色只留在生效数字与「立即同步」上；「重新读取」由 `secondary-container` 改中性——次行动不需要看起来和主行动一样重要。
  * 正常状态不再上绿底：`运行中` 徽章改中性底 + 绿点，与概览里「只有 warn / bad / na 着色」的规矩统一。整页剩下的饱和色只有主按钮与「不符」红标。
  * 格子的表面从 `surface-mid` 提到 `surface-high`，卡片与格子的层级差拉开；原先两者只差 1.5% 明度，结构看起来是糊的。
  * 顺手撤掉 `.count-cap` 的 `opacity`：用透明度压层次会让对比度审计量到叠色**之前**的值，报出来的数是好听的但不是画出来的。
  * 这一轮改完的对比度与溢出复扫结果见下面「兜底色改成平台默认强调色」那条的末尾（浅色最差 5.26、深色 5.71，0 项不达标）。
* **状态栏那条缝：成因查清了，但最后选择不动**：先确认责任在谁 —— 从装好的 KernelSU 里把 `base.apk` 拉出来查，`Theme.KernelSU.WebUI` 只在浅色档设了 `windowLightStatusBar` + `windowLightNavigationBar`（夜间档 0 条覆盖），且整个 dex 里 **`theme-color` 出现 0 次**，也就是说宿主根本不读页面那个 `<meta name="theme-color">`，写什么都是白写。真正的原因是宿主默认给 WebView 加了等于系统栏高度的 padding，页面被顶到状态栏**下面**，那一条从头到尾是宿主窗口画的，所以永远接不上。改法是调官方桥的 `enableEdgeToEdge(true)` 把那个 padding 归零、由界面自己按安全区让位。**但开完之后系统的返回手势条从「宿主底栏上」变成「浮在页面背景里」，页面短的时候看着像凭空多出来一根药丸（实测 `navigation_mode=2`，屏幕底部正中那根没字的短横条）。两者是同一个开关，只能选一个 —— 实际用下来选了让状态栏那条缝回来，`enableEdgeToEdge` 不再调用。** 保留这段是因为成因结论仍然有效：那条颜色确实不是页面能决定的，`theme-color` 也确实无效。`--inset-top` / `--inset-bottom` 两个令牌留着（值就是 `env(safe-area-inset-*)`，宿主自己让位时它们本来就是 0），哪天想换回来只改这两行加一处调用。
* **兜底色不再是「我挑的紫」，改成平台默认强调色（实测换算）**：界面上报的取色来源一直是 `sys_seed_src=none` —— 本机 `settings get secure theme_custom_color` 与 `global` 都是 `null`、`dumpsys wallpaper` 是 `isColorExtracted=false`（壁纸是 SystemUI 自带的渐变，没有可提取的调色板）、`cmd overlay list` 里也没有任何色彩类 overlay。也就是说**前两级种子在这台机器上根本不存在**，第三级兜底用什么颜色就等于"这个界面看起来是什么颜色"。原先的兜底是 `hue 275 + sat 1`，即 `--primary = oklch(49% .19 275)`。把 `framework-res.apk` 拉下来实测 `color/system_accent1_600_light = #4b5d8b = oklch(48.4% .078 267.2)`：**色相只差 8°，彩度却是我用了 2.4 倍** —— 所以「没有用系统强调色」的真实成因不是色相挑错，是同一支色被拉得太艳，跟系统其它地方不像一套东西。改成 `hue 267 + sat .41`（.41 = .078/.19，两边明度几乎同档，所以这个比值是推出来的不是拍的），CSS 里 `:root` 的初始 `--hue/--sat` 一并对齐，免得 JS 生效前闪一下旧颜色。深色档也核对过：`--primary` 深色基值 `.13×sat` 得 C .053，AOSP `system_accent1_200_dark = #b8c6ee` 是 C .058。
  * 复扫对比度：浅色最差 **5.26 → 4.99**、深色 **5.71** 不变，5 页各 57~104 个文本节点仍 0 项不达标。降的那一点来自新增的首字块与包名行用了次级文字色，4.99 仍高于 AA 的 4.5。溢出扫描 5 页 × {320 / 360 / 412 / 626} × 浅/深（含强制 `data-e2e` 一轮）仍为 0 项。
* **生效列表标出「常驻」**：以前「生效 10 个」里哪几个是写在 `rules.txt` 里、不管装没装都会进目标的，哪几个只是因为装着才进来 —— 界面上分不出来，而这正是本模块的核心语义。现在带 `rules.txt` 基线的行会挂一个中性「常驻」标签（草稿没保存不算数，所以判据用磁盘基线而不是编辑器内容）。
  * 顺带修掉一处窄屏溢出：网格轨道写的是 `minmax(260px,1fr)`，容器比 260px 还窄时**下限不会退让**，格子会捅出网格右边界（320px 视口实测：网格 254px、格子 260px、右边界超 6px）。改成 `minmax(min(260px,100%),1fr)`，应用列表那条同样改。溢出扫描现在覆盖 {320 / 360 / 412 / 626}，**全部 0 项**。
* **清掉没人用的取色机制**：`--tertiary` 一族四个角色在全文件里 **0 个消费者**（上一轮把主按钮从 tertiary 改成 primary 之后就没人用了），而 `--hue3`（= hue+130 的第三色相）存在的唯一理由就是喂给它 —— 连同浅/深两套 oklch 定义与两套 hex 回退共 8 行一起删。现在整套颜色只有一个来源色相，「跟随系统」这件事在代码里也只有一条路。
  * 等宽栈同理：`--mono` 原先写死 `ui-monospace,"Roboto Mono",SFMono-Regular,Menlo,Consolas,monospace`，后三个在 Android 上永远匹配不到，属于上一轮"别写死具体字体名"的同一类问题，改成 `ui-monospace, monospace`。
  * 删掉深浅按钮后 `palette` 那个图标定义也没了使用者，一并删。
* **给页面底部一个归属（页脚）**：页面内容按 626×1463 实测只到 1275，下面近 200px 是一片空背景 —— 读完就像「没了」，看着像没画完。加了一行页脚（`TS-AUTO-ADD · 只在开机与文件变化时同步 · 界面不联网`）+ 发丝线，并把 `body` 改成竖排、`.wrap` 撑满、页脚 `margin-top:auto`：内容短时页脚贴着视口底部、内容长时跟在内容后面。实测 626×1463：页脚 1385~1419、与屏幕底边之间 44px、页面不产生滚动（pageH == vh）。
* **密度往回放一档（上一轮收得太狠）**：先「太松太大」再「很挤」，说明这两句抱怨的方向是相反的，而我把它们当成了同一个轴在调。这次不再逐条找，把松紧集中成两组令牌 —— 圆角 `--r-*` 与留白 `--sp-*`，改这两行就能整体调档。实测改动：`--sp3` 9→12、`--sp4` 12→16、`--sp6` 18→26；`--r-xl` 16→20、`--r-2xl` 18→24；字号整体上移半档到一档（生效数字 34→38、格内值 15→16、应用名 13.5→14.5、格标签 11.5→12、标题 20→22），应用图标块 34→38px。
  * 复扫：对比度浅色最差 4.99 → **4.85**、深色 5.71 → **5.70**，5 页各 53~100 个文本节点仍 **0 项不达标**（低彩度青蓝让次级文字与背景更接近，但 4.85 仍高于 AA 的 4.5）。溢出扫描 5 页 × {360 / 412 / 626} × 浅/深（含强制 `data-e2e`）**0 项**；320px 那一档有 1 处格子超出网格 6px，低于本模块任何真实目标宽度，记在这里、没有修。
* `.gitattributes` 为 `*.html` / `*.css` / `*.js` 固定 LF。

#### 优化

* **底栏从四格收成三格：自动同步不再是独立目的地**。上一轮做"完整后端控制面板"重构时把它升成了一格，但那样等于把本模块的**附加功能**摆在了主体（后端自己的配置）前面 —— 用户一句话点破："自动更新等功能完全没必要单独做一栏吧"。
  * 现在是 `后端 / 伪装 / 日志` 三格；自动同步收成后端页里的一张卡「自动同步 · 本模块附加」，位置在**该后端配置面之后**（面板的主体先说话），原来那张独立的「自动纳入新应用」卡也吸进这一段说明 —— 只有 TEESim 有这个概念，一段话带过即可。
  * 后端页的取数随之补上 `base`（这张卡要用 status/env：守护进程、事件监听、目标文件、日志）。
  * 台架与断言一起改：`verify.mjs` 的 PAGES 变三页、`replay-check.mjs` 的索引全部重排（日志页 3→2、切走用的页 2→1）；`tests/ui-shape.js` 增加"自动同步不再占一个目的地 + 它是后端页里的一张卡"，防止下一轮又被升回一格。
  * README 的"界面"一节整段重写：原来那几条还在描述**上一版界面**（四格悬浮药丸、二级页返回箭头、`md-gb-*` 组件、`.grp` 描边、hero 卡），现在逐条换成当前实现（三格、卡片顺序、分批挂载、单文件产物、417 画布、两套验收台架）。

* **后端页再压一档：首屏之外的卡片推迟一帧**。keybox / 三家矩阵 / 外观 / 自检在 975px 的视口里全在折叠线以下，晚一帧出现没人看得见；把它们从切页的关键路径上摘掉后，二次进入 **310 → 265ms（同步 98 → 78ms）**，冷启动 222–270ms。把名单分块从 40 改成 24 试过，272ms 反而略差（在噪声内），回退到 40。
  * 台架新增两个用户真正会等的读数：**冷启动**（navigate → #view 有内容，现 222–270ms）与**日志页 300 行**（1218 节点，39ms）——后者证明日志页不是瓶颈，不必虚拟化。
  * 推迟的那批用 `box.isConnected` 守卫：换页或重画后不再往卸掉的树里塞节点。

* **切到后端页从 1010ms 降到 302ms（真机 128 条名单的数据）**。先把三件事量出来：底栏几何恒定（y 911→911、高 64→64，全程 0 变化）、切页都停在页首（scrollTop=0）、**二次进入后端页 1010ms（同步 346ms）/ 448 节点** —— 其余三页只有 24–39ms。用 CDP 采样分析器看那 346ms 花在哪：`getBoundingClientRect` 8%、`contentSize`/`measure`/`_measure` 合计约 11%、`getPropertyValue` 3.8%，**全是 MD3E 组件自己在同步量布局，不是我们的渲染函数** —— 所以优化方向是"少建控件"，不是"改渲染代码"。
  * 名单**分批挂载**：先画 40 条让这一页立刻可交互，其余每帧 40 条补齐，底部小字显示"已显示 N"。换页/重画时令牌 +1，正在跑的循环看到不是自己那批就停手（不会往已经卸掉的列表里 append）。
  * OMK 的两块大表单（injector.toml 十项拦截开关 + config.toml 十几个字段）收进「编辑」折叠，卡片上先给只读摘要（拦截 N/10、日志级别、补丁级别四档）。顺手解决这一页过长的问题。
  * 结果：**1010ms → 302ms（同步 346 → 96ms），采样点节点 448 → 188**。台架里新增四条断言：底栏几何在整个切页过程恒定、每页进入时 scrollTop=0、二次进入 <400ms、分批加载被打断不炸且最终补齐到全部条目。
* **顺手抓到两条"表单读错键"的真 bug**（这次把 KV 对账扩到表单规格才发现）：`跳过生物识别` 与 `淘汰旧 keybox 绑定的密钥` 两个开关的**读键**写成了 `config_force_skip_biometric` / `config_retire_stale_keys`，而命令层输出的是 `cfg_*` —— 于是这两个开关在真机上永远显示为"关"。表单的读取是间接的（`biValue(spec, from)`），原来那道 `S.x.y` 扫描看不见，现在专门解析 `F_*` 表里的 `['提交键','读键',…]` 逐条对账（只认带标签与类型的真字段项，不然 select 的选项对 `['warning','warning']` 会被当字段 —— 第一版就这么报了个假警）。
  * 还有一条**"缺键 ≠ 关"**：真机 `config.toml` 里根本没有 `retire_stale_keybox_bound_keys` 这一行（上游默认 `true`），命令层如实不输出，而界面把空值显示成了"关" —— 又是一次显示错事实。现在显示"未设置（上游默认 true）"，并把这个"缺键状态"写进假数据，让台架能验到这条分支。

#### 修复

* **上机后四处版式是坏的，逐个修掉**（都是"看着能用、上屏才发现"的那一类）：
  * **底栏第三格「伪装」是空的**：PAGES 里写 `icon: ICON.tune`，而 ICON 表里只有 `restart: 'tune'`、没有 `tune` 这个键 —— 取出来是 undefined，组件就把那格画成一个空槽。以前的 icon 闸只认三种字符串写法（icon="x" / icon:'x' / setAttribute），盖不到 `ICON.xxx` 这种表引用；`icon-gate.mjs` 现在逐个校验 `ICON.<键>` 必须存在。
  * **属性页第二行文字漏到卡片外面、压在下一行上**：`renderProps` 往 `md-list` 里 append 了一个裸 `div.prop-cur`（而且它没有任何 CSS）—— 它不在列表的白底表面里。改成把"当前 …"写进 supporting-text：组件是 `white-space:pre-wrap`，换行正常显示、行高自己长。空态那行 `<p>` 同样从列表里挪进卡片。
  * **目标名单的标题被长路径折成三行**：`目标名单 · /data/misc/keystore/omk/injector.toml` 会在词中间断开（`injector.to` / `ml`）。标题只留「目标名单」，完整路径移到下面一行说明。
  * **四个筛选按钮挤成 3+1 两排**：换成 `md-chip variant="filter"`（MD3 里做筛选的标准控件，也窄得多）+ 两列等宽网格。顺带记一笔：md-chip 的 label **属性**和槽文本会**同时**渲染，两样都设就成了"名单 3名单 3"（md-button 只认属性，两者别混着抄）。
  * **应用图标按原图 256px 渲染，把整行撑成一个巨大方块**：图片既没进 `md-list-item` 的 `start` 槽，也没有 `.app-ic` 尺寸样式。补 32px 圆图 + 缺图时退回"首字块"（旧版本来就有这个退路，浏览器破图符不能见人）。
  * 回放台架补两条：**底栏转储**（`DUMP_NAV=1`，直接给 items/selected/渲染项 —— 光看截图分不清"图标没画"和"整项没建"）与**图标像素断言**（只看有没有 `<img>` 不算验过，要看 `naturalWidth`；本地只有两张贴图，缺的不假装通过）。`module/webroot/icons/` 是运行时产物，已加进 .gitignore。

* **改名迁移在真机上静默失效**：`migrate_legacy_paths` 原来用 `for pair in "旧|新"` 再 `${pair%%|*}` / `${pair##*|}` 切分 —— **Android 的 sh 把 `|` 当成"或"**，两个展开都变成空串，于是 `/data/adb/ts_auto.*` 那三个文件一个都不搬。本机 dash/bash 一切正常，**只有把套子推到机上跑才看得出来**。改成 `_mig 旧 新` 两条参数直传，并在 `tests/legacy-migrate.sh` 里加一条静态禁令（判代码不判注释：解释这个坑的注释里就写着这种写法，连注释一起查会自己绊自己 —— 这类假阳性本轮犯了第三次）。
  * 后果本来很实在：`ts_auto.props_off` 存在 = 用户关掉了属性伪装，`ts_auto.boot_hash` 是配置好的启动哈希 —— 不搬就是升级后静默回到默认。
  * 同轮把 20 个 shell 套子全部推到 `/data/local/tmp` 用**设备 toybox sh** 跑了一遍：修前 18 过 2 红，修后 20 全绿。
  * 三个套子的临时目录加了自报护栏：之前有一次 `teesim-overrides-write.sh` 退非 0 却**一条 ✗ 都没打** —— 只看得到"失败了"，看不到"死在哪"。现在建不出临时目录会直接点名。那次单发失败连跑两遍没能复现，记在这儿当作未结的疑点，不当作已修。

* **发布包不能用 PowerShell 打**：`Compress-Archive` 把条目名写成 `backends\teesim.awk` 这种**反斜杠**，而 zip 规范的分隔符是 `/`；busybox/recovery 的 unzip 会把反斜杠当文件名的一部分，整个目录树被摊平成一个个叫 `lib\core.sh` 的文件，`update-binary` 找不到，装机必坏。另外第一版自写的打包器漏写了中央目录的**本地头偏移**（每个条目都指向 0），`unzip -l` 报满屏 `mismatching "local" filename` —— 这种包看着能列、实际解坏。
  * 现在用 `node tools/build-zip.mjs`：正斜杠、made-by=UNIX、`.sh`/`.awk`/`update-binary` 给 0755、其余 0644；`--check` 验"没有反斜杠条目 / 装机必需文件齐 / 脚本有可执行位 / 界面产物在包里且 >400KB"，验完再做**解压回来与 `module/` 逐字节 diff** 的 round-trip。
  * 顺手发现老发布包 `mode=0o0`（没存 unix 权限）却能装 —— 说明管理器自己 chmod；新包把权限存上，只多不少。

* **台架的采集自检**：`tools/replay-check.mjs` 曾把 Git Bash 改写 adb 路径造成的满屏 shell 报错，当成"真包名画到屏上 ✓"判全绿 —— 断言拿那句错误文本当包名去匹配。现在驱动界面之前必须先证明 16 条读命令都拿到该有的键、`targets` 128 条形状正常、采集里没混进 `No such file`/`Permission denied`，否则停住不跑。一台会替错误编造成功判据的仪器，比没有仪器更坏。

* **换版后界面只剩框架（内容一条都不出来）**：桥接的调用形状写错了。KernelSU 主线（`me.weishu.kernelsu`）的 `exec(cmd, optionsJson, **回调函数名字符串**)` 第三个参数要的是**全局函数名**，新版传的是函数对象 —— 管理器找不到那个名字，于是**永远不回调**：所有命令挂到 30 秒超时，屏幕上只剩顶栏和底栏。
  * 证据不是猜的：把**机上一直能用的那一版**（`git show b918440^:module/webroot/index.html`）的 `callExec` 抠出来对照 —— 它注册 `window['tsaa_cb_N']` 再把**名字**传进去，注释还专门写了"第三个参数是回调函数名，不是函数"。这条形状本来就在旧版里，我重构时把它当"可以简化的地方"改掉了。
  * 现在按 `S.bridge.kind` 分叉：`ksu` 走函数名回调，其余仍走 `exec(cmd, callback)` / 同步返回 `{errno, stdout}`；两条路径都保留超时兜底。
  * **为什么台架完全没抓到，以及补的那件仪器**：`verify.mjs` 走 `?demo=1`，`run()` 在 DEMO 分支直接返回假数据，**根本不经过 `window.ksu.exec`** —— 桥接写错在这套台架上是不可见的。新增 `node tools/replay-check.mjs`：① 数据从**真机现读**（只读命令白名单，写命令一条都不碰）；② 注入的假桥接**照真管理器的形状**，形状不对时**像真机一样静默不回调**；③ 断言钉在真数据上（真机名单 128 条 → 屏上列表项 ≥60、画的是真包名、自动更新页有 128、日志页有真机最后一行的时间戳）。
  * 这台仪器自己被变异验过（`node tools/mutate-replay.cjs`）：把 bug 放回去 → 退码 1，并复现出用户看到的原话症状（列表项 0、自检行"api 读不到 / uid ? / Android ?"）；还原后重新构建复跑回绿。**第一版这个台架是假的**：shim 遇到非字符串回调直接 `throw`，等于把"卡死"伪装成"快速失败"，界面照样画出东西、台架照样全绿 —— 变异跑一遍才暴露。
  * 同一轮自查还抓到我自己两处仪器/操作错误：① 我拿命令扫描把 `props-apply / props-on / props-off / props-on` 在用户手机上**真跑了**（日志 02:43 那四行），已恢复成"开"，并把读/写白名单写进 replay 台架；② 扫描报的两条"未知命令"是 adb 输出带 `\r` 造成的假故障，直接重跑正常。

* **Tricky 的 `tee_status` 键名读错，界面把"探测失败原因"画成一个破折号**：命令层输出的是下划线风格（`tee_broken` / `service_error_code`），界面读的却是上游文件里的小驼峰（`teeBroken` / `serviceErrorCode`）—— 而**台架的假数据是照着我错的代码写的**，两边一起错，逐页驱动一路全绿。同场改掉的还有取值：上游写的是 Kotlin 布尔的字面量 `false/true/unknown`（`Config.kt:127-143`），不是 `1/0`，旧文案"1 = TEE 不可用"是把两种语义混成一种。
  * 顺带把 `AUTO` 说明白：它不是一种模式，是**照上次探测现算**（`Config.kt:225-229`）—— `AVAILABLE→叶证书`、`FAILED→证书生成`、`UNAVAILABLE→该条目不匹配、包根本不会被改写`。以前只显示"自动"两个字，等于什么也没说；读不到探测结果时**不许猜**，宁可显示成"未探测"。
  * 那条"自动 → 不匹配"的理由原来挂在按钮的 `title` 上 —— 触屏上没有 tooltip，等于没写，现在进列表项的 supporting 行。
  * 这类"界面读的键名 ≠ 命令层输出的键名"从此由 `tools/kv-shape-check.mjs` 静态对账，三处变异验过它三处都会响。

* **名单"读不到"被界面报成"是空的"**：`loadLists` 把三条读取的失败全吞成空数组，而命令层在目标文件缺失时正是 `return 1`（`cmd_target_meta` 报"目标文件不存在"）。于是文件没了 → 界面说"这一类现在是空的"，还把"移出"按钮照原样摆出来。现在 `S.listErr` 记下失败原因，画在「目标名单」卡的第一行，空态文案让位给"读不到，所以这一类画不出来"。
  * 这条有专门的变异：删掉错误行那一句 → 台架退码 1 并点名"错误行 缺"（`node tools/md3e-build/mutate-verify.mjs`，两处变异都被抓住）。

#### 修复

* **台架的假命令清单漏了一条，于是 overrides 那张卡一直走的是降级分支**：假数据里的 `commands=` 少了 `teesim-overrides` —— `hasCmd()` 在台架上恒为 false，那张卡永远显示"这一版命令层没有 teesim-overrides"，而逐后端驱动只看区块标题，照样报绿。同一条链上还有第二处漂移：`contract-pair.sh` 报"命令 36 条"，而 `case "$CMD"` 实际 33 条 —— 它抽取 `TAA_COMMANDS` 时没去掉续行的反斜杠，3 个 `\` 被 `wc -l` 数成了 3 条命令。
  * 两处都补了静态对账（`tests/ui-next-shape.js`）：**假数据的命令清单 = case 标签**、**`TAA_COMMANDS` 声明 = case 实际实现**，两个方向都查。前者漏一条 = 能力永远不露出；后者多一条 = 界面摆一个点了就报"未知命令"的按钮。
  * 台架的 teesim 那一趟从此要求画出 `attestationSecurityLevel` 与 `synthesized` 两个**值**，只看标题的判据被换掉；这条变异验过（把假数据里那条命令删掉 → 台架退码 1 并点名"没画出来: attestationSecurityLevel、synthesized"）。
  * `kv-shape-check.mjs` 顺手补两件事：① 扫描前先剔注释（它自己写在注释里的例子 `st.xxx` 被当成一次真读取，报了一条假警）；② **自报盲区** —— 算出来的下标 `obj[变量]` 它看不见，现在会把这种站点数打印出来。`backendMatrix` 因此改成先落 `st.tricky_state` 这类字面量再把值发给表，否则那三条读取就脱离了这道闸。

* **保存配置时最后一个字段被静默丢掉（既没写入、也没过校验）**：`parse_payload` 用 `while IFS= read -r line` 逐行解 payload，而 `read` 在**最后一行没有换行符**时会直接结束循环 —— 界面的 payload 是 `payload.join('\n')` 拼的，本来就没有尾换行，所以最后一个字段永远进不去。实测（修前）：两个字段、第二个故意放非法值 → 命令层回 `saved=1 fields=1`、退码 0，也就是"改 N 个存进 N−1 个"，而且被丢那个连校验都没跑。单字段时更幸运：直接报"没有字段"，所以这个洞以前只在多字段保存时出现，从来没被撞到过。
  * 修法是一个字符级的 `|| [ -n "$line" ]`。回归测试 `tests/payload-last-field.sh` 抽的是 webui.sh 里的**真函数**（不抄一份），四条断言分别钉：无尾换行的两字段、无尾换行的单字段、带尾换行不重复计数、含怪字符的第二条要进 pairs 交给上层校验。
  * **绿测试在证明它会红之前什么也没证明**：把修复撤掉重跑 → 3 条变红、退码 1；还原 → 全绿。变异本身也自证落地（锚点恰好命中 1 处 + 文件确实变了）。
  * 踩到的两个仪器坑记在这里：① 测试最初只抽了 `parse_payload` 没抽 `find_base64`，四条全红是**仪器缺件**不是代码有问题；② 用 `node -e` 跑变异时一个全角括号把脚本炸掉，幸好语法错误发生在写文件之前 —— 变异类脚本一律写成 `.cjs` 文件（这条早就记过，又犯了一次）。

* **OhMyKeymint 的 [trust] 字段从"任意文本"收紧到文档格式**：以前 `trust_os_version` / `trust_security_patch` / 三档 patchlevel / `trust_vb_key` / `trust_vb_hash` 全部走 `valid_text 128` —— 把 `auto` 敲成 `aut`、把年份 `2016` 填进本该是 MMmmss 编码值（0–99）的 os_version，都存得进去；而 OMK 读不懂时**静默退回默认值**，界面上完全看不出来"存进去了 ≠ 生效了"。现在按 `docs/CONFIGURATION.md` 各自校验：`auto|latest|YYYY-MM-DD`（boot 额外收十进制 u32）、`auto|random|64hex`、`auto|0..99`；injector 的 log_level 补上它独有的 `warning` 别名，config.toml 那一侧仍然拒绝。
  * `tests/omk-validation.sh` 40 条：既测好值过，更测坏值被拒（`aut`、`2024-13-01`、`2024-1-5`、`2016`、63/65 位哈希），并**单独一段钉接线** —— 只测函数本身的话，忘了在保存路径里换调用照样全绿。接线判据跟着 case 分支走（`a|b|c)` 这种并列要认，第一版只找 `key)` 漏掉了并列在中间的键）。
  * 真机端到端复核（设备后端正是 OhMyKeymint）：非法值现在回 `trust_vb_hash 只能是 auto / random / 64 位十六进制` 且 `config.toml` 的 sha 前后一致；修复前同样的 payload 是静默通过。

* **点底栏切页时底栏上下跳（实测定位到真因）**：切页入场把面板右移 24px，面板右缘到 425，比 417 的视口宽 **8.9px**；WebView 会把布局视口撑高来容纳它 —— 真机逐帧 `innerHeight` 从 **975 → 987**（第一次切页 1083），`visualViewport` 恒为 975.2，`bottom` 定位的底栏就跟着沉 **12px**，200ms 后弹回。修法：滑动这 200ms 给 `.wrap` 加 `.sliding`（`overflow-x:clip`），动画结束按计数摘掉；静止时不裁（常开会把整棵子树退回灰度抗锯齿，静止画面实测 2 万像素与不裁切不同）。`clip` 而不是 `hidden`：hidden 会把另一轴强制成 auto，整页滚动当场消失。
  * 判定方法：不猜机制，直接让页面自测。临时探针页自己切页、逐帧记录药丸 rect 与视口读数写盘，**同一次打开里**做 A/B —— 不裁的 3 次全部跳（897.71 → 909.65，首切 1005.90），开裁的 4 次全部恒定 897.71、`innerHeight` 恒 975。
  * `tests/ui-shape.js` 加 2 条断言（滑动期间 `overflow-x:clip`、结束摘掉类），共 **50 条**；两条都做了变异验证（改成 visible / 删掉 remove 都会红）。

* **首次安装的三件套被写成了同一行**：`SEED_PKGS` 是空格分隔的字符串，而名单是按行读写的 —— 结果三件套落在**一行**里（`"a b c"`），目标文件只多 1 条而不是 3 条。现在种之前先转成一行一个。**自检当时没抓到**：它把结果"按空格连接"后再比，一行三个包名与三行看起来完全一样；补了一条**按行数**的断言（首次安装应当 4 行）。真机沙箱复测：空目标 122 已装 + 3 种子 = **125 行**，非空目标**不种**（122 行）。
* **清掉删常驻留下的残渣**：`is_b64`（只被 `save-rules` 用过）及其注释、界面里三段孤儿注释、`ensure()` 里两处 `tab === 'rules'` 判断、两处注释里的 `#/rules` 示例、`find_base64` 的过时说明（它现在只用于把 SystemUI 的 .frro 传给界面）。
* **「已排除」不再用红色**：那是你自己的决定，不是错误；改成中性底（`--surface-highest`），只有真正的「未纳入」才着警示色。


* **自查增量同步时抓到的两个洞**（都在 `772313a` 之后当场修掉）：
  * **一个常驻条目被手动从目标文件删掉之后，再从常驻加回来也进不去** —— 它被记成了"手动删除"的墓碑，而墓碑没有"常驻里重新声明"这条撤销路径。现在补上：**常驻里新加了它**（上一轮的常驻集合里没有、这一轮有）就撤销墓碑。这条是真机复现过的：手动删 `com.example.rulesonly` → 墓碑里出现它 → 从常驻删掉再加回 → 改前一直为 0，改后回来。
  * **`-u` 把"卸载但保留数据"的应用算作已装** —— 那会让卸载后重装的墓碑永远清不掉（`was − inst` 看不到"卸载"），也违背"移除卸载的包名"。`cmd package list packages -3` 与 `webui.sh` 的应用列表都去掉了 `-u`。实测本机 122/122/122（三种写法条数相同），所以这条是潜在缺陷、不是现行故障。
  * 顺带：`current_target_apps` 读 tricky 的 `target.txt` 时过滤 `#` 开头的行（以前人工写一行注释会被当成包名永久带进列表）。
  * 自检从 10 条扩到 **16 个场景 / 37 条断言**，新增的正是上面这些边界：手动删除后又从文件加回、常驻新加撤销墓碑、"已装且一直在常驻"的包手动删除后手动优先、已装与常驻都为空只剩人工项、目标文件被清空即"全删"、以及清空后新装的应用仍能进。**五处变异都验过会红**（不记手动删除 4 红 / 卸载不清墓碑 2 红 / 加回不撤墓碑 2 红 / 不保留文件现有条目 4 红 / 撤掉"常驻新加"清除 3 红），并在**设备上（mksh + toybox awk）**跑同一份全绿。
  * 另记一条流程教训：真机第一次测"手动删除"时被**正在跑的守护进程**干扰 —— 它监听着 `rules.txt`，我一改就触发它用**旧代码**整份重写，把删掉的又加回来了。测这类东西要先停监视（`pkill` 时还得避开自匹配：模式串写进自己的命令行会让 pkill 杀掉自己）。顺带把守护用 `sh service.sh` 重启到了新代码，所以"事件驱动同步"现在也是新算法了，不用等下次开机。

* **应用页只给前 40 条问图标，其余永远是首字块（这才是"一大堆没图标"的真因）**：`renderApps` 里写的是 `list.slice(0, 40)` —— 列表 122 条时后面 82 条根本不发 `icons` 请求，而 `iconAsked` 又把每帧都传的同一批前 40 个标成"问过"，所以那些行**在整个会话里都不会再有图标**。文件系统里躺着 109 张 PNG 也没用：页面只认本次命令返回的行（`S.icons`）。
  * 现在问**整份可见列表**，分批仍由 `ICON_BATCH` 负责。实测（造 122 条）：批次 `[120,2]`、**122/122 全部请求**；设备上真机一次问 122 个包整趟 **414ms**（SQL 里的 `writefile` 每次重写 PNG），仍放在 `requestIdleCallback` 里跑，不抢首帧。
  * 上一轮修的那个 120 上限是**第二条**同源缺陷（分批丢尾巴），这条是**第一条**（根本只问 40）。两条叠在一起时，前 40 之外的行既没请求、也不会补 —— 只修一条仍会看着"一大堆没图标"，这就是我当时误判成"14 个后台组件 + 2 个丢尾巴"的原因。

* **图标分批时把列表尾巴静默丢了**：`loadIcons` 一次最多问 120 个包（SQL 里是 120 条 or 子句，一次 sqlite 整批处理），问满就跳出循环，剩下的这一趟不管 —— 而 `iconAsked` 已经把前 120 个标成"问过"，尾巴也不会再来。实测本机 125 个目标的列表里，排在 **#124 `sh.ppy.osulazer`、#125 `tv.danmaku.bili`** 的两个：缓存里分别有 1 行和 13 行图标，目录里却没有它们的 PNG；单独跑一次 `webui.sh icons` 就正常导出（osu! / 哔哩哔哩）。列表越长丢得越多。现在改成**分批递归**：一批问完还有没问过的就接着问下一批，`iconAsked` 保证必然收敛。
  * 自检（桩掉传输层，测的就是页面上那个 `loadIcons`）：125 个包 → 调用 `["icons:120","icons:5"]`、**125/125 全部问到**；命令失败时只调 1 次就停（不会死循环）；已问过的再调只补问剩下 5 个。修完设备上 PNG 从 109 张补到 **111 张**（= 缓存里有图的包数）。
  * **不是 bug 的那一类**：另有 **14/125** 在桌面缓存里连一行都没有 —— `com.google.android.gms` / `gsf` / `webview` / `ar.core` / `safetycore` / `verifier` / `contactkeys` / `ambient.streaming` / `as.oss` / `apps.work.clouddpc` / `apps.setupwizard.searchselector` / `breezyweather.geometriciconprovider` / 一个 tachiyomi 扩展等。这些是**没有启动器入口的后台组件**，桌面上本来就没有图标可取，降级成首字块是正确行为。设备上没有 aapt、也没有能读 APK 资源的工具，从 APK 里抠图标这条路之前就验过走不通。
  * 顺带核过、不改：降级块取的是包名**最后一段**的首字母（`monogram`，`gms`→G），不是"整页一片 C" —— 这条早就在做了，别为它再改一遍。

* **收尸的 `pkill` 匹配太宽，会杀掉别的模块的监听**：`uninstall.sh` 原来写的是 `pkill -f "inotifyd.*rules.txt"` —— 任何模块只要监听一个**叫 `rules.txt`** 的文件就会被连带停掉，而本模块的常驻列表与 Tricky Addon 之类的文件正是同名的。匹配串改成带绝对路径（`/data/adb/teesim/rules.txt` 与 `/data/adb/tricky_store/rules.txt` 两个后端目录都列）：卸载是本模块的事，不该顺手停别人的监听。
  * 顺带补一处：`service.sh` 的清理只按 `.ts_daemon_pids.list` 里的 PID 收，而记下的那个 PID 是管道**右边**的 while 子壳，左边的 `inotifyd` 不在名单上 —— 只按 PID 收会留下一个还在往管道里写的孤儿监视。现在清理阶段再按"我们自己的 rules.txt 绝对路径"精确收一次（放在启动新监视**之前**，不会误杀本轮刚起的）。

* **开机首次同步前那个 `until` 是死等的**：`service.sh` 里 `until [ "$(getprop sys.boot_completed)" = "1" ]; do sleep 2; done` 没有上限 —— `boot_completed` 万一不翻，脚本就永远挂在那里，不记日志、不报错，看上去像"模块没反应"。改成有界（60 次 × 2 秒 = 120 秒），到点**照实记一条**再照原样同步：带着已知风险继续比挂着有用，因为文件变化仍会再触发同步，而这一趟结果可不可信日志里写得清楚。成功路径也记等待秒数。同仓库 `lib/lock.sh:15` 本来就是有界写法，这条只是把它自己定的规矩补齐。

* **真机画布量错了 1.5 倍：626 → 417 CSS px**：本轮之前界面里、文档里所有「本机 WebView 是 626 CSS px（1644px @420dpi）」的说法，都是**把两套分辨率各自的密度配错了**——1644 这个像素数属于高分辨率模式，420dpi 属于低分辨率模式。`dumpsys display` 的 `mDensityMapping` 把两套钉死：`squaredDiagonal=17448336`（=1644²+3840²）→ **density 630**（本机当前 mode 4）；`squaredDiagonal=7754816`（=1096²+2560²）→ density 420。所以 app 可见宽度 = 1644 ÷ (630/160) = **417.5dp**；低分辨率模式 1096 ÷ 2.625 也是 417.5 —— **两套模式下 CSS 宽度都是 417，不是 626**。
  * 影响一：**「宽屏 2 列」在这台机器上从来没发生过**。同一份演示数据实测：626 画布下概览两张网格各 2 列（内容宽 518），417 画布下各 **1 列**（内容宽 335）；`--measure:600px` 在本机不生效，只挡平板与横屏。
  * 影响二：上一条「应用列表自己翻成了两列」是在本机不会出现的画布上，修一个本机不会出现的问题。改成 `display:block` 没有副作用，留作窄屏兜底。
  * 影响三：历轮「626 溢出 0 项」量的都不是这台机器。本轮在 417 重扫 5 页 × 浅/深 **0 项**，320 与 360 再各扫一遍同样 **0 项**。
  * 换算：本机 1 CSS px = 1dp。之前按 626 建立的"这个尺寸看着偏大/偏小"的比例感，全部要按 0.66 折回来。

* **可点区不足 48dp：40 个可点控件里 20 个不达标**：M3 / Android 的可点区下限是 48dp，而本机 1 CSS px = 1dp —— 实测按钮 38、小按钮 36、分段 32、加号 32、开关 28、返回 40，全在下限之下。改法照 MDC：**外观一像素不动，可点区补到 48**（按钮与分段上下扩到 48 高，返回与加号补成 48 见方，开关用 `::before` 撑高，滑块仍在 `::after`）。为此涟漪不再由按钮本体裁剪（本体的 `overflow:hidden` 会把伸出去的可点区一起裁掉），改由一层 `.rip` 子元素裁剪，形状跟着 `border-radius:inherit`。
  * 判据不能再用 `getBoundingClientRect`：它量的是盒子，看不见伪元素撑出来的可点区。改成逐点问浏览器 `elementFromPoint` 这一点归谁，分**自己 / 邻居接住 / 死点**三种，三者混在一条里就会把"邻居接住了"当成缺陷。
  * 实测（417，5 页，排除 disabled）：**self<48 由 20 降到 2**，**48 带内死点由 20 降到 0**，「本体被抢」改前改后同为 0（rules 页那 2 处是禁用按钮，本来就不该响应）。剩的 2 个是日志页分段按钮 selfH=47 / covH=49 —— 最后 1px 由相邻分段接住，不丢点。
  * 代价（可一行回退）：按钮多出伪元素层后，文字会在动画期间重栅格化。逐像素核过：同一份包两次采集差 **0** 像素（所以这不是噪声地板），改前 vs 改后静止态差 **30 / 417000** 像素，全是字形边缘 ±1–3 阶的抗锯齿，位置与形状不变；按下动画中隔壁按钮的字形再多 41 个同量级的点。涟漪是否外溢按四个决定性采样点比（涟漪圆外左上、胶囊右缘外 2px、左缘外 4px、圆角缺口内），改前改后一致，**没有外溢**。

* **应用列表自己翻成了两列**：`#appsBody` 一直是 `repeat(auto-fill, minmax(258px, 1fr))` —— 626 画布下内容宽度 514，`2×258+1 = 517` 刚好够不着，所以一直排一列，这个 258 是个"刚好"的魔法数。这一轮把卡片内边距从 26 收到 24（外加 1px 边框），内容宽度变成 518，越过阈值，列表**自己翻成了两列**，每列 258px 里包名全被截断。现在显式写死一列（`display:block`），并把原因留在注释里。实测：10 行同列、行宽 518、溢出 0 项。

* **撤回一条过度推断，并回退它带出的改动**：我把一句「二级页面还是没有」读成了「边缘返回没反应」，于是拿一条 `18:04:52.189 {m=CLOSE …WebUIActivity}` 的 logcat 断言「hash 导航下边缘返回关掉的是整个界面、退不了一级」，并据此把页面之间改成整文档跳转（换 URL 重载 + 一层 sessionStorage 只读缓存 + 草稿/筛选/滚动位跨页持久化）。**他的意思一直是"没有安卓的可预测返回"，回到概览本来就是通的** —— 那条日志只证明有一次关闭发生过，证明不了当时停在二级页，我拿它当因果是用错了仪器。整文档跳转那版已整体回退（`94c5325`），代码回到 hash 路由；顺带留下的一条真结论：页内返回缺的是**预览**，而预览要宿主实现 `OnBackAnimationCallback` 并驱动 `startBackProgress`，全 dex 里 `startBackProgress` / `getBackProgress` 各 **0 次** —— 系统只为跨 Activity 自己截图，页内这一档它没有画面可画，页面也没有接口能喂。宿主那条返回链本身是清楚的：`doUpdateVisitedHistory` 读 `webView.canGoBack()` 写进状态，返回回调执行 `webView.goBack()`。

* **页内返回没有可预测预览，这条不是没做、是做不了**：把装好的 KernelSU v3.3.1 反汇编出来数了一遍 —— `startBackProgress` 与 `getBackProgress` 各 **0 次**，唯一实现 `android/window/OnBackAnimationCallback` 的类是 androidx 的兼容包装（`vl2` 包一个 `ul2`），宿主自己没有任何地方驱动预览进度。也就是说宿主的 WebView 返回走的是普通 `BackHandler`（回调里就一句 `webView.goBack()`），它自己没有实现任何应用内预览。系统那套预览只在**跨 Activity** 时由系统自己截图来画 —— 这就是「退回 KSU 有预览、二级页退回概览没有」的原因。页面这层也补不了：边缘拖动被系统手势接管（页面只会收到 CANCEL），也没有接口能把上一页的画面交给系统。要变只有一条路：宿主把 WebUIActivity 换成 `PredictiveBackHandler` 并给 WebView 历史做动画，那是改管理器本体，不是模块。

* **系统返回键在二级页退不了一级（这条最后定性为「模块改不了」）**：底栏换成下钻之后，在二级页划边缘返回，先报「无」，再报「还是没有」。先把宿主的实现挖开：反汇编装好的 KernelSU v3.3.1（targetSdk 37）看到 `WebViewClient.doUpdateVisitedHistory`（混淆名 `ym4`）里读 `webView.canGoBack()` 并 `MutableState.setValue(...)`，返回回调（`pm4.a()`，Compose 的 Function0 lambda）里就是 `webView.goBack()`。据此判断「`pushState` 不触发 `doUpdateVisitedHistory`，所以宿主的 canGoBack 恒 false」，于是把导航状态改写成 `location.hash`（真历史条目）。**然后用 logcat 量了一次，这个修法不成立**：WebUI 于 `18:04:38.983 Displayed …WebUIActivity +30ms` 打开，在二级页划边缘得到 `18:04:52.105 {m=CHANGE …WebUIActivity|FLAG_BACK_GESTURE_ANIMATED}` + `{m=TO_FRONT …MainActivity|IS_OCCLUDED|…}`，紧接 `18:04:52.189 {m=CLOSE …WebUIActivity}` —— **那一下关掉的是整个 Activity，不是退到概览**。也就是宿主的返回压根没跟着 WebView 的历史走（pushState 与 hash 都没能刷新它的 canGoBack 状态，那条 `goBack()` 回调没为这个 Activity 打开）。顺带这也把他看到的现象解释干净了：「退回 KSU 有预览」= `IS_OCCLUDED` 那张跨 Activity 的系统预览；「二级页回概览没有预览」= 那一下根本不是页内返回。结论写进代码注释与 README：**页内返回一律用顶栏箭头**，hash 只留作「在哪一页写在地址上」的排查用途。

* **首次打开时五个页面竖着全堆在一起**：删掉横向轨道之后页面改成了竖排，而初始状态没有任何地方调用 `applyPage` —— 管理器打开 `index.html`（URL 里没有 `?tab=`）时，概览下面依次跟着常驻 / 应用 / 日志 / 属性，整页 **1953px**。之前量不出来，是因为我的探针每次都带 `?tab=`，而旧版的横向轨道又恰好把后四页推到视口外，把这条路径盖住了。两处修：四块面板在标记里就带 `hidden`（JS 没跑之前也不会闪出来），boot 里再走一次 `applyPage('over')` 把标题 / 英雄卡 / 返回箭头定死。修后 `scrollHeight` **1052**、可见面板 **1** 个。

* **去掉横滑切页，底栏形态重做**。「底栏抽搐」的根因不是某一条 CSS，而是横滑这个前提本身：只要页面是横排轨道，选中项一展开文字（296 ↔ 322）就会在滑动过程中反复变宽变窄，居中的药丸两边一起弹；把它压成定宽图标又。现在横滑整套删掉 —— `.pager` 横向滚动容器、`#nav-ind` 指示胶囊、`scroll` 监听、`syncTrackHeight` 与 `ResizeObserver`、约 60 行触摸处理 —— 面板竖排、用 `hidden` 切换，切页瞬时完成：不滚、不动容器高度、没有相邻页首次绘制那一帧。
  * 底栏按 同类实现的 `NavItem` 逐项对齐：28px 圆角、`surfaceContainerHigh` + 1dp 描边 + 8dp 投影、内边距 6/8、格距 4、选中格内边距 12/10、图标 22、文字左距 8、labelLarge（14/500/.1）。实测宽度 300（概览 / 应用 / 日志 / 属性）/ 328（常驻列表），五页底边距屏都是 20px；切页逐帧采样 70 帧 / 8 次切换，「同时 0 个或 2 个面板可见」「遮罩出现」的帧都是 **0**，`scrollY` 全程 0 且不抖。
  * 顶栏大标题已经在说当前页，面板里那三个重复的 `<h2>`（常驻应用列表 / 应用列表 / 运行日志）一并删掉 —— 否则切到某页时同一个词出现两遍，还白占一行高度。五页各自滚到底，最后一张卡片与药丸顶边分别留 171 / 232 / 37 / 429 / 18px。
  * 复扫：5 页 × 626 溢出 **0 项**（对照 `flex:0 0 900px` 能报 2 项）；可见文本节点（每页 27~51 个，排除 WCAG 例外的禁用态按钮）对比度浅色最差 **5.37**、深色 **5.73**，0 项不达标；选中格文字对胶囊 **10.11 / 6.87**，未选中图标对药丸 **5.86 / 6.56**。
  * 320px 视口兜底：选中项展开文字后药丸要 328，而 320 的屏只剩 304 —— 加一档 `max-width:344px` 把内边距与格距收紧（图标不缩），实测 276 装得下；626 上不触发。

* **切页闪一下：容器高度在一次切换里跳了两次**。逐帧量出来的：点下去那一瞬 `#pager` 高度是 **561**，下一帧 **236**（目标页还没渲染，量到半成品），再下一帧才 **725** —— 561 → 236 → 725，看上去就是闪。原因是 `showTab` 在目标页渲染之前就同步了容器高度。改法：`showTab` 先 `renderAll()` 把目标页画出来（数据没到就画骨架），再滚、再同步高度。同一条链路复测只剩 **561 → 725 一次**变化，且发生在动画的第一帧。

* **点「只看未纳入」后分段高亮在说谎**：它会把列表切到「已安装第三方」，但上面那个分段仍高亮「生效列表」（实测：`seg=targets*,apps` 而 `appsSrc=apps`）。反过来，在筛选生效时切回「生效列表」，按钮还按着不放，可那个筛选对生效列表根本不生效。现在统一走 `setAppsView(src, onlyMissing)`，来源、高亮、按下态、渲染四者永远同步；切回「生效列表」时筛选自动弹起。实测四次切换的组合全部正确。

* **底部内容被悬浮底栏挡住**：给面板写的 `padding-bottom: calc(96px + 安全区)` 被 `.card` 的 `padding: var(--sp6)` 简写按**源码顺序**盖掉了 —— `.panel` 在 155 行、`.card` 在 157 行，同权重下后者赢，实际只剩 **26px**，而底栏要占 78px，正好压住最后一个条目。改成 `.card.panel`（权重更高、与顺序无关）。实测 620px 高视口下五页各自滚到底：最后一项与底栏顶边分别留 19 / 20 / 19 / 50 / 19px。

* **字体仍然不是系统字体：族名这条路走不通，改成直接把字体文件加载进来**。「写族名」实测**不生效** —— Chromium 在 Android 上有自己的字体映射表，不读 ROM 的 `config_bodyFontFamily` / `fonts_customization.xml`，所以 `--font: "google-sans-flex", system-ui` 里的第一个名字匹配不上，静默退到 `system-ui`（也就是 Roboto）。现在改走文件：`webui.sh env` 从字体注册表里找出该族对应的 ttf（本机 `/product/fonts/GoogleSansFlex-Regular.ttf`，3,997,148 B），拷进 `webroot/fonts/sys.ttf`，界面用 `@font-face` 加载并把它排在字体栈第一位。拷贝按大小判重，只在第一次或字体更新时搬那 4MB。
  * 验证：`--font` 变成 `"ts-sys", system-ui, sans-serif`、`@font-face` 规则注入了、`document.fonts.check("16px ts-sys")` 为 true、同一串文字的 canvas 宽度从 497.4 变 506.1（glyph 真的换了）；把文件参数去掉则退回族名那条，说明负对照也成立。可变字体所以声明 `font-weight:100 900`，并加 `font-display:swap` 避免 4MB 加载期间文字不可见。
  * 概览「关于 → 字体」现在显示走的是哪条路：`系统字体文件`（ok）/ `族名 xxx`（warn，实测多半不生效）/ `WebView 默认`（na）。

* **每切一次页整屏闪一下**：真正的原因是 **「读取中」那层全屏遮罩**，不是面板动画。`goTab` 一律走 `runChain`，而它开头就 `busy(true)` —— `.busy{position:fixed;inset:0;background:var(--scrim)}` 是一层 45% 的黑，压上去再收掉，整页自然闪一下。数据其实早就缓存好了，这一趟什么也不取。现在切页一律静默（`runChain(false, true)`），首次进某页真要取数时把「读取中…」写在该页自己的状态行里。实测：连续切五页（含首次进日志/属性），`#busy` 的 `hidden` 属性**一次都没翻过**（改前有 2 次），日志 9 行、属性 12 行照常填上。
  * 顺带删掉 `.card` 的 `animation:fade`（切页时同样会重播，是第二层闪）—— 这一层单独看也是 220ms 从全透明淡回来。

* **每切一次页都会闪一下**：`.card` 上挂着 `animation:fade 220ms`（从 `opacity:0` 起），而切页是把面板从 `display:none` 切回来 —— 动画每次都会整段重播。实测切一次页 opacity 序列是 **0 → 0.028 → 1**，看上去就是闪一下。删掉面板的入场动画（连同 `@keyframes fade`）；入场效果只留给英雄卡的 `rise`，它从不被隐藏，所以只播一次。改后再量：连续切两次页，四次采样的 opacity 全是 **1**，`animationName` 为 `none`。

* **修掉一根「莫名其妙的白色药丸」—— 它是本界面自己的 snackbar**：隐藏状态只靠 `transform:translate(-50%,140%)` 挪走，而没文字时元素高度只有 16px，140% 只有 22px，**根本没挪出屏幕**。于是它在底部正中常驻成一条 32×16、18px 圆角、底色 `oklch(.99)` 的空白胶囊。实测量到的证据：`visibleNow=true`、`textContent=""`、`w=32 h=16`、`background=oklch(0.99 …)`、`data-show` 为 null —— 一条就够定案。现在用 `opacity:0` 兜底，与高度无关；`[data-show="1"]` 时恢复 `opacity:1`。正对照：调用后 opacity 1、在视口内、文字出现；移除属性后回到 0。

* **界面提示（snackbar）一次都没有出现过**：CSS 里写的是 `.snackbar[data-show=1]{transform:translate(-50%,0)}`，而**属性选择器的值不加引号时必须是合法标识符，`1` 不是** —— Chrome 不报错，直接把整条规则丢掉，于是 snackbar 永远停在初始的 `translate(-50%,140%)`，也就是始终在屏幕外。「保存成功」「同步完成」「命令失败」这些提示其实一条都没被看见过。改成 `[data-show="1"]`。实测：改前 `data-show="1"` 时计算出的 transform 仍是移出视口，改后落在视口内（626×1400 下 top 1357 / bottom 1388）。
  * 同一个坑在这条规则被写出来的同时就中招了，但**没有任何闸会响**——截图台只拍静态页面，不触发提示；补了一条自查：`grep -o '\[[a-zA-Z-]*=[0-9]'`，非空即有问题（注释里的那一处要人工排除）。
  * 顺带把「为什么这条能活下来」查清了：`[data-tone=ok]`、`[aria-checked=true]` 这些值本身是合法标识符，所以整套 tone/lvl 着色一直工作正常，只有数值型的两条中招。
* **认不出 KernelSU 主线提供的桥接，界面显示「无法连接」**：主线管理器注入的是 `window.ksu`，且 `exec(cmd, optionsJson, 回调函数名)` 是**异步**的——Java 侧算完再回调 `window[回调名](errno, stdout, stderr)`；界面原先只认 `bridge` / `kernelsu` / `apatch` / `Magisk` 四个名字上的同步 `exec`，一个都不匹配。现在按官方 `kernelsu` npm 库（3.0.2）的协议实现，并保留同步形状的分支以兼容其它管理器。附带三点：桥接对象可能晚于 `DOMContentLoaded` 才注入，故先轮询 4 秒再判失败；模块目录改由 `ksu.moduleInfo()` 推得（模块 id 变了不用改界面）；异步调用加 60 秒上限，回调万一不来不会永久转圈。
* **进「日志」「属性」页时英雄卡一片 `—`**：三个数字原先按当前页懒加载，而英雄卡在每一页都显示。现在列表随基础信息一起取（三份并发，约 350ms），切到任何一页数字都在。
* **改名替换 `rules.txt` 之后不再自动同步**：inotify 的监视点绑的是 inode，而「写临时文件再改名覆盖」正是 `vim`、`sed -i` 与本模块 WebUI 原子保存的写法。替换后旧 inode 已被 unlink，挂在它上面的监视不再上报任何事件；又因为守护进程同时还挂着 `/data/system`，`inotifyd` 的「所有监视目标都失效才退出」条件不成立，也就不会被外层循环重启 —— 表现是改了常驻列表不再同步，且只有重启才恢复。现在监听挂在**目录**上（掩码 `cwmy`），文件级监视保留作就地改写的兜底。`/data/system` 同理，`packages.list` 也是 PackageManager 用临时文件改名重写的。
  * 事件过滤从裸子串改成整字段匹配：`sed -i` 的临时文件叫 `rules.txtXXXXXX`，子串匹配会把它当成一次变更（实测一次 `sed -i` 产生的 8 条命中里 3 条是这种误触发）。
  * 掩码里 `m` 与 `y` 同时给：toybox 的 `--help` 写「m 移入、y 移出」，busybox 恰好相反，而**实测两家在「改名覆盖」时上报的都是 `y`** —— help 文本不可信，两个都带上就不必赌设备上是哪一个。
  * `inotifywait` 分支同样改挂目录并补 `close_write` / `moveto`。本机没有 `inotifywait` 可测（只有 `inotifyd`），因此加了一次 1 秒的实跑探测：参数不被接受就退回旧事件集并写警告，避免"不认识参数 → 监听进程 3 秒一轮空转"。
  * 真机逐场景验证（每次操作经 2 秒防抖后应且只应触发一次同步）：`mv` 改名替换 +1、替换之后就地追加 +1、同目录无关文件 +0、`sed -i` +1、再次 `mv` +1；原始事件每次 2~4 条（`c` / `w` / `y` / `x`），由既有防抖合并。

#### 兼容范围

* **两件事查过上游源码，确认不做**（记在这里是为了下次不再凭"应该有"的直觉去造控件）：
  * **Tricky 没有 RKP 面**：全树 `rkp|RKP|RemoteProvisioning|rkp.json|verifiedBootState` 只有一个假命中（README 里的 `FrameworkPatch`），既无实现也无文档；它也没有任何面板可触发的 canary/自检 —— 最接近的是启动时那次 `AttestUtils.probe()`（`Main.kt:24`），外部无法调用。以前计划里那条"RKP 三属性"是把 `security_patch.txt` 的**三档补丁级别**（os/vendor/boot）记错了名字 —— 那三档界面早就有了。
  * **OMK 没有密钥管理 CLI**：只装两个二进制（`keymint`、`injector`），都不解析 argv，没有 `--help`、没有子命令。密钥管理面是 binder 服务（`IOhMyKsService` / `IOhMyMaintenanceService`），而 `src/main.rs:169-178` 只放行 `uid == KEYSTORE_UID(1017)` 的对端 —— root 也调不动。所谓"KeyAdmin 15 个操作"是**测试工具** `tests/src/bin/keyadmin.rs` 的用法表，不是产品接口。顺带两条事实值得进界面文案：`clear` 与 `deleteAllKeys` 是对**真 TEE/StrongBox** 的不可逆删除；换 keybox 默认就会把它绑定的旧密钥全部作废（`retire_stale_keybox_bound_keys` 默认 true，`keybox.rs:523-532`）—— 这句已写进 keybox 卡的说明。
  * 唯一还能走的路是 `log -p e -t KeyAdmin "<op>"`（守护进程从 logd 环形缓冲里按标签取行），但它要求日志开着（README.md:104 说关了就永久关着），属于"能跑但不可靠"，本轮不做。
* 界面依赖管理器提供的 root shell 桥接（`window.ksu`（KernelSU 主线，异步回调）/ `window.bridge` / `window.kernelsu` / `window.apatch` / `window.Magisk` 任一）；无桥接时界面显示明确提示、列出扫描到的注入对象与方法，并给出等价的 `webui.sh` 命令，模块自身行为完全不变。
* 界面不做后台轮询：数据只在进入页面、点「重新读取」或执行写操作后各取一次。
* 监听目标从「`rules.txt` 文件」改为「其所在目录」：`/data/adb/teesim` 与 `/data/adb/tricky_store` 目录里的其它文件写入会产生少量事件，但都按文件名过滤掉、不触发同步；实测该目录 10 秒内 4 条事件、命中过滤 0 条。

---

### v2.2.19.5-yuzu - 2026-09-14

#### 新增

* **本地日志缓冲**：日志除写入 `logcat`（tag `TS-AUTO`）外，另写 `/data/adb/ts_auto.log`，每行带 `月-日 时:分:秒` 时间戳。文件权限 `600`、位于 `0700` 的 `/data/adb` 下，仅 root 可读；超过 64KB 时自动只保留末尾 200 行（先写临时文件、成功后再覆盖），不会无限增长；缓冲不可写时静默退化为只写 `logcat`，不影响同步流程。

#### 优化

* **日志读取方式**：管理器的“操作”按钮优先展示缓冲内容（缓冲不存在时回退 `logcat`），并给出完整日志路径；安装完成提示与守护进程启动日志中标注日志路径。
* **换行符统一为 LF**：新增 `.gitattributes`，对 `*.sh` / `*.awk` / `*.prop` / `*.json` / `*.md` / `*.yml` 等固定 LF，避免 CRLF 导致 Android 上 shebang 解析失败（`/system/bin/sh^M: not found`）；`LICENSE` 一并由 CRLF 转为 LF。
* **CI 增加语法检查**：构建前对入口脚本、`lib/`、`backends/` 与 `META-INF` 内的脚本执行 `sh -n`，语法不通过的代码不进包。
* **仓库整理**：`.gitignore` 由 111 行精简为 26 行，并修正原先会误忽略 `module/META-INF/` 下新增文件的规则；README 增加 CI / Release / License 徽章与下载入口；GitHub 提交历史由 281 个提交（其中 236 个 merge）压缩为单一提交，各历史版本仍可通过 tag 查看。

#### 修复

* 本版无新增缺陷修复，沿用 `v2.2.19.4-yuzu` 的四项修复（常驻列表末行粘连、写入失败被误报成功、inotify 探测方式错误、`inotifyd` 监听失效）。

#### 兼容范围

* Tricky Store / Tricky Store OSS / TEE Simulator（后两者互斥；同时启用时模块停止运行）。

---

### v2.2.19.4-yuzu - 2026-09-13

#### 修复

* **常驻列表末行无换行导致粘连**：同步前自动补齐 `rules.txt` 末行换行，避免用 `echo 包名 >> rules.txt` 追加时与上一行拼成一行；同时清除文件开头的 UTF-8 BOM（会让首个包名带上不可见前缀）。
* **Tricky Store 写入失败被误报成功**：`target.txt` 替换失败（目录只读、文件被占用等）时如实返回失败，不再显示为正常状态。
* **inotify 探测方式错误**：原先对 busybox 候选执行的是 `busybox --help`（不含 applet 帮助），导致仅有 busybox 的设备被误判为“无 inotify 工具”而直接退出；现改为实际执行 applet 的 `--help`。
* **inotifyd 监听失效**：`inotifyd PROG FILE:mask` 是把 `PROG` 当程序执行，原来传 `-` 不会产生任何输出；现改用 `echo` 把事件打印给管道读取。

#### 新增

* **常驻列表支持注释**：`rules.txt` 支持以 `#` 开头的中文注释与空行，默认内容自带说明注释。
* **状态写入模块描述**：写入失败显示 `⚠️ [… 写入失败 …]`，后端冲突显示 `⛔ [模块已停止 …]`，无需查日志即可在管理器界面看到原因。

#### 优化

* **后端判定改为按模块 id**：`/data/adb/modules/tricky_store`（Tricky Store / OSS）与 `/data/adb/modules/teesim`（TEE Simulator）；带 `disable` 标记的模块不计入。两者同时启用时模块直接停止，不再做优先级选择；残留的 teesim 配置也不再劫持后端选择。
* **日志只写系统日志**：不再落地文件，改为三行 `logger` 调用（tag `TS-AUTO`）；查看 `logcat -d -s TS-AUTO`。
* **界面与日志加 emoji**：安装过程、手动同步、日志与模块描述统一用 ✅ / ⚠️ / ❌ / ⛔ 标记状态，便于快速分辨。

#### 兼容范围

* Tricky Store / Tricky Store OSS / TEE Simulator（后两者互斥；同时启用时模块停止运行）。

---

### v2.1.08.3-yuzu - 2026-09-10

#### 新增

* **TEE Simulator 后端支持**：自动探测 `/data/adb/teesim/config.json`；存在时仅替换 `profiles.default.apps`，其余字段与其它 profile 原样保留（定点替换脚本 `backends/teesim.awk`，无法定位数组时放弃写入）。TEE Simulator 与 Tricky Store 互斥，两者同时存在时优先 TEE Simulator；常驻列表随之位于 `/data/adb/teesim/rules.txt`。

#### 优化

* **模块结构分类**：文件分为「入口脚本（根目录）+ `lib/` 共享库 + `backends/` 后端实现」；后端实现各自独立成文件（`backends/tricky.sh` 写 `target.txt`、`backends/teesim.awk` 改 `config.json`），`lib/common.sh` 只保留通用逻辑。
* **代码规范化**：统一中文注释与函数文档格式（说明 / 用法 / 返回码）；日志上限与锁超时提取为常量；`sync_teesim_config` 收敛为单一出口，减少重复清理语句。
* **兼容范围**：Tricky Store / Tricky Store OSS / TEE Simulator（后两者互斥，TEE Simulator 优先）。

---

### v2.0.97.2-yuzu - 2026-09-08

#### 移除

* **安全补丁功能**：完全移除对 `security_patch.txt` 的读取、生成与修改，以及月份缓存（`.last_month`）与后台联网抓取补丁的逻辑，模块不再触碰安全补丁配置。
* **周期联网任务**：移除后台定时 ping + 拉取补丁的任务，杜绝后台网络轮询，显著降低待机功耗。

#### 修复

* **同步触发过于频繁**：新增源数据指纹（`packages.list` 包名集合 + `rules.txt`）变更检测，仅在真正发生应用安装/卸载或常驻列表变化时才执行同步，避免系统频繁改写 `packages.list` 造成重复同步与日志刷屏。

#### 优化

* **移除系统/用户区分**：`taa_sys.txt` 更名为 `rules.txt`（常驻列表，升级时自动迁移）；`target.txt` 仍为 rules.txt + 已安装第三方应用；描述与日志不再区分“系统应用/用户应用”，只显示总应用数。
* **属性伪装提前到开机早期**：`apply_resetprop` 移至 `post-fs-data.sh`（Zygote 启动前）执行，修复 `ro.build.type`（`userdebug` → `user`）等属性在 Java `Build.TYPE` 静态字段中已固化、后设无效的问题。
* **代码结构精简**：`common.sh` 统一提供日志、锁、常驻列表、应用列表同步、描述更新、inotify 探测与属性伪装函数，`action.sh` / `service.sh` / `customize.sh` / `post-fs-data.sh` 复用。
* **省电与稳定**：应用列表同步增加内容比对，仅在数据变化时落盘；两个 inotify 监听合并为单一进程，减少常驻进程数量。
* **日志路径与权限**：日志由普通应用可读的 `/data/local/tmp/ts_auto.log` 迁移至 root 专属的 `/data/adb/ts_auto.log`，并强制 `600` 权限，降低被检测应用读取的风险。
* **兼容范围收敛**：仅面向 Tricky Store / Tricky Store OSS（纯包名列表式 `target.txt`）。

---

### v1.9.86.1-yuzu - 2026-07-08

#### 新增

* **公共函数库**：新增 `common.sh`，集中管理日志、锁、日期处理、网络检测、inotify 工具探测、补丁更新核心及模块描述更新等通用逻辑，大幅减少重复代码，提高可维护性。
* **双 inotify 模式支持**：自动检测系统可用的 inotify 工具（`inotifywait` 或 `inotifyd`），并优先采用兼容模式，解决了部分精简 ROM 缺少 `inotifyd` 导致监听失效的问题。
* **事件防抖机制**：引入防抖锁（`.ts_debounce`），将短时内多次触发合并为一次同步，避免频繁写入文件，降低系统负载。
* **系统白名单分离**：新增 `taa_sys.txt` 存放需永久保留的包名（默认三个 Google 核心应用），与第三方用户应用分开管理，便于用户自定义维护。
* **本地日志记录**：所有运行日志同时写入 `/data/local/tmp/ts_auto.log`，方便离线排查问题，同时保留系统日志输出。
* **网络连通性检测**：在补丁更新前先检测网络可用性，若不可用则延迟重试，避免无效请求，提升稳定性。
* **进程统一管理**：所有守护子进程的 PID 统一记录至 `.ts_daemon_pids.list`，卸载时能一次性全部终止，不留残留。

#### 修复

* **监控组件兼容性**：解决部分设备因缺乏 `inotifyd` 导致后台监听完全失效的问题，现在若 `inotifywait` 可用则自动切换。
* **并发冲突处理**：完善锁机制（`acquire_lock`）超时逻辑，避免因异常退出造成永久死锁。
* **补丁获取失败回退**：在线获取补丁失败时，能够可靠地回退至系统日期，确保配置始终有效。
* **安装脚本错误处理**：增加对 `common.sh` 加载失败的检测，防止安装进程在不完整状态下继续。

#### 优化

* **代码架构重构**：将核心功能抽离至 `common.sh`，使 `service.sh` 和 `action.sh` 更专注于调度逻辑，代码复用率提高约 60%。
* **补丁获取源调整**：切换至 `source.android.com` 域名，并增加重试机制（最多 2 次），提高网络获取成功率。
* **补丁更新频率优化**：日常检查间隔调整为 6 小时（原 12 小时），网络不通时自动延长至 12 小时，平衡实时性与资源消耗。
* **模块描述增强**：`description` 字段现在区分显示“系统应用数”与“用户应用数”，信息更细致，便于状态评估。
* **属性注入脚本精简**：`taa_resetprop.sh` 移除 MIUI、Realme 等厂商特定属性，仅保留通用核心属性，增强跨设备兼容性，降低副作用风险。
* **应用列表生成性能**：合并文件时采用管道流式处理，减少中间临时文件操作，提升执行效率。
* **日志内容规范化**：所有日志使用统一格式，包含时间戳和级别标识，便于筛选和分析。

#### 移除

* **冗余的厂商属性**：在 `taa_resetprop.sh` 中删除 MIUI、Realme 专用属性（如 `ro.secureboot.lockstate`、`ro.boot.realmebootstate` 等），避免在不支持的设备上引起意外行为。

---

### v1.8.75.9-yuzu - 2026-07-06

#### 优化

* **安全补丁配置统一**：`security_patch.txt` 中的 `system` 字段值由固定 `prop` 改为动态日期 `$FINAL_DATE`，与 `boot`、`vendor` 保持一致，避免配置不匹配。
* **应用列表生成健壮性**：在 `do_sync()` 中增加空行过滤（`sed '/^$/d'`），防止无第三方应用时 `target.txt` 出现空白行，确保行数统计准确。

---

### v1.7.64.8-yuzu - 2026-07-06

#### 新增

* **补丁更新进程 PID 管理**：新增 `.ts_patch.pid` 文件记录安全补丁后台更新进程的 PID，解决升级或重装时旧进程残留问题。
* **`action.sh` 手动工具增强**：
  * 引入互斥锁机制（`LOCK_DIR`），避免与后台守护进程同时操作冲突。
  * 增加 `--force` / `-f` 命令行参数，支持强制清除月份缓存并重新在线获取安全补丁日期。
  * 保留 `.last_month` 月份缓存，仅在月份变更或强制模式下发起网络请求，减少不必要流量。
* **`customize.sh` 安装脚本增强**：
  * 安装前清理新增的 `.ts_patch.pid` 文件。
  * 部署 `taa_resetprop.sh` 前检查文件是否存在，避免因缺失导致报错。

#### 修复

* **Shell 兼容性修复**：将 `taa_resetprop.sh` 中的 Bash 专有语法 `[[ ... = *...* ]]` 改为 POSIX 兼容的 `case` 匹配，确保在 Android 默认 shell（mksh / ash）下正常运行。
* **空值变量引用修复**：为 `check_reset_prop` 函数中的所有变量添加双引号，避免空值导致语法错误。
* **并发锁死锁风险**：为 `acquire_lock` 增加 30 秒超时，超时后强制删除残留锁目录，防止进程意外退出导致永久死锁。
* **网络请求被拒**：为 `fetch_online_date` 中的 curl / wget 添加 `User-Agent` 头，模拟浏览器访问，降低被服务器拒绝的可能。
* **卸载脚本不完整**：`uninstall.sh` 增加对 `.ts_patch.pid` 进程的终止和文件删除，确保完全卸载无残留。

#### 优化

* **安全补丁在线获取**：`update_security_patch` 与 `action.sh` 现支持循环尝试多个备用 URL，提高网络获取成功率。
* **注释客观化**：全面梳理所有脚本注释，使用中性技术描述，移除主观修饰词，提升可读性和维护性。
* **安装日志细化**：`customize.sh` 增加 `taa_resetprop.sh` 部署状态提示，安装过程更透明。

---

### v1.6.53.7-yuzu - 2026-07-06

#### 新增

* **简介动态托管机制**：彻底弃用模块原有的静态简介，改为由 `service.sh` 与 `action.sh` 统一接管，实现运行状态数据的实时全覆盖。
* **状态看板化**：简介行更新为客观运行状态展示：`[应用数: X | 补丁: YYYY-MM-05 | 更新: HH:MM]`。
* **架构一致性**：统一了后台守护服务与手动诊断工具的数据源，确保界面显示在任何触发场景下均保持高度一致。

---

### v1.5.42.6-yuzu - 2026-07-05

#### 新增

* **内置安全属性伪装**：新增 `taa_resetprop.sh`，实现开机 boot 状态锁定与调试标记清除。
* **系统状态擦除**：自动重置 `vbmeta.device_state` 为 `locked`，`verifiedbootstate` 为 `green` 等关键状态。
* **设备指纹隐藏**：强制重置 `ro.debuggable`、`ro.build.type` 及 `tags` 属性。
* **深度清理联动**：卸载时自动移除所有相关运行脚本，确保系统环境零残留。

---

### v1.4.31.5-yuzu - 2026-07-03

#### 新增

* 首个稳定版发布。
* 基于 inotifyd 的后台守护，实时监听 `/data/system/packages.list` 变化。
* 自动维护 `/data/adb/tricky_store/target.txt`，固定保留谷歌核心三件套。
* 兼容 Magisk、KernelSU 及 APatch 环境。

---

**注**：版本号按从新到旧排列，建议所有用户更新至最新版本以获得最佳体验。
