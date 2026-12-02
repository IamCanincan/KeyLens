# KeyLens 功能契约（给界面重做用的对照表）

这份文档只写**当前实现**的行为：一条命令干什么、收什么、回什么、写哪些文件、界面该在哪一层用它。
重做前端时不要改命令语义；需要新数据时先在 core 加字段或命令，再改界面。

---

## 1. 调用契约

所有功能都走一个可执行文件，一行一条命令，回一行 JSON：

```sh
keylens-core <command> k=v [k=v ...] [位置参数 ...]
```

```json
{"ok":true,"api":5,"version":"5.0.0","data":{...}}
{"ok":false,"api":5,"version":"5.0.0","error":{"code":"E_USAGE","message":"……"}}
```

- `api` 是契约版本，当前 **5**；界面里 `webui/src/api.js` 的 `API_EXPECTED` 必须等于它。
- `ok:false` 时**必须把 `error.message` 原样展示**（它已经是中文、能看懂）。
- 错误码：`E_USAGE`（参数不对）、`E_UNKNOWN_COMMAND`、`E_NOT_IMPLEMENTED`（登记了没实现）、
  `E_IO`（读写/权限）、`E_NOT_FOUND`（池里没有这份 keybox 等）、`E_BAD_STATE`（状态不允许，例如启用过期箱）。
- 带 `writes` 的命令会先拿模块锁；在无 root 的台架上会回 `E_IO 获取模块锁: Permission denied`，
  这是环境限制，不是功能坏了。
- 命令在设备上都很快：读命令 60–130 ms，`doctor` ≈ 140 ms，`theme` ≈ 350 ms（`dumpsys`），
  `app-meta` 一次约 **1 s**（它要起 `app_process`，与包数无关），`keybox-fetch` / `identity-refresh` /
  `keybox-revoke-check` 走网络，1–45 s，必须给进度提示。

## 2. 命令总表

| 命令 | 用途 | 参数 | 返回要点 | 写 |
|---|---|---|---|---|
| `contract` | 自描述 | — | `api`、`commands[]`（name/group/summary/args/writes/page） | — |
| `status` | 首页状态 | — | keystore/watchdog/seed/targets/keybox/attest/hook/errors | — |
| `targets` | 名单全量 | `refresh=1` | `count`、`denied`、`root`、`autosync`、`packages[]`、`rows[{pkg,uid,installed,fixed,denied}]` | — |
| `apps` | 已安装应用 | `mode=user/system/all`（缺省 user）、`q=` | `mode`、`count`、`packages[]`、`rows[{pkg,uid}]` | — |
| `restore-apps` | 把包加回名单 | `pkgs=a,b` 或位置参数 | `restored`、`resolve`、`changed[]` | targets、installed_last |
| `remove-apps` | 把包移出名单 | 同上 | `removed`、`resolve`、`changed[]` | targets、installed_last |
| `deny-apps` | 排除名单 | `action=list/add/del`、`pkgs=` | list：`count`、`deny[]`；add/del：`action`、`count`(排除总数)、`changed[]`、`deny[]`、`resolve` | deny、targets |
| `app-meta` | 显示名与图标 | `pkgs=`（≤400） | `count`、`apps[{pkg,label,icon}]`，`icon` 是 WebP 的 base64（可能为空串） | — |
| `identity` | 当前身份 | — | `fingerprint`、`brand/product/device`、`manufacturer`、`model`、`security_patch`、`os_version`、`fields[]`、`refresh_*` | — |
| `identity-save` | 保存身份 | `data=<b64 KEY=VALUE>` 或直接 `FINGERPRINT=… SECURITY_PATCH=…` | `saved`、`fields`（真机 12）、`restarted`（重启过哪些进程） | identity、hal_info、attest_ids |
| `identity-refresh` | 拉指纹源 | `url=`（省略则读 `IDENTITY_REFRESH_URL`，再省略读设备上的 PIF/PIFork 清单）、`force=1`、`dry_run=1` | `source`（net/cache/cache-stale/local）、`path`、`entries`、`fingerprint`、`security_patch`、`changed[]`、`applied`、`stale` | identity、hal_info、attest_ids、identity_cache |
| `profile` | 按应用覆盖 | `pkg=`、`data=<b64>`、`del=1` | 列表 `count/profiles[{pkg,fields[]}]`；单查 `count:0/1,pkg,profiles[]`；写 `saved/fields`；删 `removed` | profiles_dir、uid_patch |
| `import-ts` | 迁移 TrickyStore | `dir=`、`apply=1`、`keybox=0`、`use=1` | `found{targets,keybox}`、`parsed/already/added[]/denied[]`、`keybox{valid,imported,name,selected,note}` | targets、ever、pool_dir |
| `keybox-pool` | 池 | — | `count`、`active_not_after`、`expired`、`spare_ready`、`entries[{name,sha,bytes,not_after,days_left,selected,active,status}]` | — |
| `keybox-save` | 导入一份箱 | `data=`/`path=`/`url=`、`name=`、`activate=1` | `saved`、`activated`、`file`、`bytes`、`not_after`、`certs`、`linked`、`google_root`、`root_cn`、`warnings[]` | pool_dir、keybox、selected |
| `keybox-use` | 切箱 | `name=`、`force=1`、`resign=1` | `name`、`restarted[]`、`resign_pending` | keybox、selected、status |
| `keybox-next` | 换下一份可用 | — | 同上 | 同上 |
| `keybox-delete` | 删池条目 | `name=` | `deleted` | pool_dir、manifest |
| `keybox-bind` | 按应用绑箱 | `uid=`（必填）、`name=`（省略=解除） | `saved`、`uid`、`name`、`bound` | ks/.kl-keybox-map |
| `keybox-bind-list` | 绑定表 | — | `count`、`binds[{uid,name}]` | — |
| `keybox-verify` | 验链 | `name=`（省略=当前生效） | `name`、`bytes`、`sha256`、`certs`、`linked`、`google_root`、`root_cn`、`leaf_cn`、`not_after`、`days_left`、`strong_ready`、`chain[{cn,not_after}]`、`rot_present` | — |
| `keybox-prune` | 过期条目挪进 expired/ | — | `moved`、`rest`、`expired[]` | pool_dir |
| `keybox-fetch` | 从来源拉 | `url=` | `saved`、`rejected[]` | pool_dir |
| `keybox-sources` | 来源清单 | `data=` 写、省略读 | `configured`、`count`、`sources[]`、`path` | keybox_sources |
| `keybox-revoke-check` | 吊销名单 | `force=1` | 拉取与隔离结果 | pool_dir |
| `doctor` | 自检 | — | `checks`、`bad`、`warn`、`skip`、`healthy`、`rows[{name,status,detail}]` | — |
| `auth-token` | 认证绑定策略 | `mode=strict/relaxed` | `mode`、`effect`、`previous`、`file`、`takes_effect`、`note` | ks/.kl-auth-mode |
| `boot-source` | ROT 来源 | `mode=keybox/system/seed` | `mode`、`file`、`takes_effect`、`rot` | ks/.kl-boot-source |
| `pi` | 三绿前置自检 | — | `ready`、`strong_ready`、`root_cn`、`leaf_days_left`、`ta_loaded`、`attest_version`、`pool`、`suggestions[]` | — |
| `keys` | 旧链重签 | `uid=`、`all=1`、`alias=`、`dry_run=1`、`restore=1` | `uid`、`checked`、`skipped_*`、`resigned[]`、`failed[]`；`all=1` 时逐 uid | 目标应用密钥 |
| `log` | 日志尾部 | `lines=`（1–400，缺省 60） | `lines`、`file`、`text[]` | — |
| `clear-log` | 清日志 | — | `cleared` | 日志文件 |
| `autosync` | 自动纳入 | `mode=on/off` | `autosync` | autosync_off |
| `theme` | 动态取色 | — | `dynamic`、`source`、`roles`、`light{...}`、`dark{...}` | — |

## 3. 写命令的语义（界面必须按这个理解）

- **名单三态**：`targets`（要拦）/ `deny`（永不拦，强制真 TEE）/ 都不在（走真 TEE）。
  优先级 **排除 > 固定目标 > 自动同步**。`deny-apps del` 会把包名放回 `targets`（如果它装过）。
- **固定目标**：GMS、Vending、GSF、GMS Supervision、Duck Detector，每轮刷新都会补回；
  排除它们等于放弃三绿（界面要警告）。
- **自动同步**：装上的第三方默认纳入，`autosync mode=off` 后不再自动加。
- **身份**：只接受 `FINGERPRINT` 与 `SECURITY_PATCH`；保存时按指纹去 `webroot/identities.json`
  查同一条目，把 MANUFACTURER/MODEL/OS_*/DEVICE_INITIAL_SDK_INT 一起写进 `identity.prop`。
  界面上只露两项是对的，别把文件里的键全摊出来。
  补丁必须与指纹的构建一致（实测往前往后改都只给 BASIC），所以界面上「安全补丁」是只读的，
  换补丁只能整条换指纹；OS_*/VENDOR/BOOT 一律由 SECURITY_PATCH 重新推导。
- **按应用覆盖**：`profile` 写 `profiles/<包名>.prop`，只改该应用进程看到的机型/属性；
  补丁键同时摊进 `.kl-uid-patch`，该应用出证时带自己的补丁级别。证词仍是全局身份。
- **换箱**：`keybox-use` 只切箱 + 重启 GMS/Vending（≈0.5 s），不会同步重签；旧链交给 6 小时管家
  的 `keys all=1` 增量补。要当场重签用 `resign=1`（几十秒）。
- **导入**：池里已有生效箱时，`keybox-save` 只入池不切换（`activated:false` + `warnings[]`）；
  要立刻用加 `activate=1`。同内容不同名字会改名（改名会同时更新 selected 与绑定表引用）。
- **绑定**：`keybox-bind uid=` 记 uid，不解绑就用池里当前生效的那份；`name` 省略即解除。
- **迁移**：`import-ts` 默认只预览（`apply` 缺省 0）；`apply=1` 才写；只拷贝，不软链、不共用路径。

## 4. 状态文件（界面不需要读，但排错要认识）

| 位置 | 内容 |
|---|---|
| `/data/adb/keylens/targets` | 拦截名单，一行一个包名 |
| `/data/adb/keylens/deny` | 排除名单 |
| `/data/adb/keylens/ever` | 曾经进过名单的包（只增） |
| `/data/adb/keylens/identity.prop` | 全局身份（用户两项 + 自动补全的键） |
| `/data/adb/keylens/profiles/<包名>.prop` | 按应用覆盖 |
| `/data/adb/keylens/keyboxes/{manifest.tsv,selected,*.xml}` | keybox 池 |
| `/data/misc/keystore/.kl-*` | 给 keystore 进程读的摊平表（target-uids、uid-patch、keybox、keybox-map、auth-mode、boot-source 等） |

## 5. 现有页面 ↔ 命令

| 页面 / 入口 | 路由 | 用的命令 |
|---|---|---|
| 主页 | `#/home` | `status`（一次）、`pi`（可选） |
| 功能 | `#/features` | — |
| 目标名单 | `#/targets` | `targets`、`apps`、`app-meta`、`restore-apps`、`remove-apps`、`deny-apps`、`autosync` |
| keybox 与出证 | `#/evidence` | `keybox-pool`、`keybox-verify`、`keybox-bind-list`、`apps`、`keys`、`import-ts`、`keybox-save/use/delete/next/prune/fetch/sources/revoke-check`、`import-ts` |
| 绑定应用 | `#/evidence/bind` | `keybox-pool`、`keybox-bind-list`、`keybox-bind`、`apps`、`app-meta` |
| 设备身份 | `#/identity` | `identity`、`identity-save`、`identity-refresh`、`identities.json`（静态目录） |
| 按应用覆盖 | `#/identity/profiles` | `profile`、`apps`、`app-meta` |
| 日志 | `#/logs` | `log`、`clear-log` |
| 设置 | `#/settings` | `theme`、`status`（版本） |

三级页的路由约定：`#/<tab>/<sub>`；返回键先关弹层（`ui.js` 的 `handleBack()`），再按层级退。

## 6. 前端要处理的边界

1. **加载失败要显示原因**：`load()` 超时/抛错时用 `error.message` 渲染一行提示，不要留空白页
   （以前「看完整链」空白就是这个坑）。
2. **`app-meta` 可能失败**（缺 `bin/klapps.dex`、`app_process` 起不来）：失败就用包名和首字母兜底，
   不要把列表卡死；它大约 1 s 才回，先出列表再补图标。
3. **列表可能是 200–400 行**：不要一次性插几百个 `<img>`，分批贴、或用滚动窗口；页签切换不要整页重拉。
4. **空态要分清楚**：「没有覆盖」「池里只有一份」「没有绑定」「日志为空」是四种不同文案。
5. **危险操作要确认**：删池里最后一份、排除 GMS/Vending、`resign=1`、`keys all=1`、
   `keybox-revoke-check`（可能隔离正在用的箱）。
6. **时间单位**：`days_left` 是天，`not_after` 是毫秒时间戳，`keybox-verify.chain[].not_after` 是**秒**。
7. **`pi` 不是判定结果**：它只说明前置条件（链/到期/吊销/TA/名单），实际三绿要在 Play 商店里看。

## 7. 已知限制

- 只有 arm64-v8a；32 位应用不在作用域。
- 证词全局一套，按应用只能覆盖「属性/机型/补丁」，不能覆盖整套证词。
- 不做按方法拦截开关（路由粒度是整条 KeyMint 请求）。
- keybox 依赖外部供应；叶证书到期后 STRONG 会掉，`pi` 与主页会提前报警。
