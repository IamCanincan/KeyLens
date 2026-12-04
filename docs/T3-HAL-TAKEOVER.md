# T3：接管厂商 KeyMint 工厂

模块用一份 **shim** 覆盖 `/vendor/lib64/libqtikeymint.so`，在厂商 KeyMint HAL 进程内
把 `generateKey` / `importKey` 返回的证词链换成 keybox 链。进程名、SELinux 域、
`/proc/<pid>/maps` 里的路径都不变，不需要注入 keystore2。

实现在 `native/qtikeymint-shim/shim.cpp`，换链逻辑复用 `native/keymint_local/attest_chain.cpp`。

## 机制

1. 厂商壳 `android.hardware.security.keymint-service-qti` 依赖 `/vendor/lib64/libqtikeymint.so`，
   并从它取 `aidl::...::CreateKeyMintDevice(SecurityLevel)`。
2. 覆盖后的 shim 导出同名同签名符号；被调用时：
   - `dlopen("/vendor/lib64/libqtikeymint-orig.so")`（内容 = 厂商原库，由模块一起覆盖）；
   - 用 `dlsym` 找到原厂 `CreateKeyMintDevice` 并调用，拿到真 TEE 后端；
   - 返回一层 `IKeyMintDeviceDelegator`：其余方法原样转发，只在 `generateKey` /
     `importKey` 成功返回后改写 `certificateChain`。
3. 换链：保留 TEE 叶证书的 subject / 公钥 / 扩展（含 Android KeyDescription），
   用 keybox 叶私钥重签，再接上 keybox 证书链（`[新叶, keybox 叶, … root]`）。
   KeyMint 没有 `attestKey()`，证词随 `ATTESTATION_CHALLENGE` 在 `generateKey` /
   `importKey` 的结果里返回，所以换链点在这两个方法。
4. keybox 是懒加载 + 缓存；找不到、解析失败或已过期时**纯透传**（照原样返回 TEE 链），
   每 60 秒最多重试一次，不会因为缺 keybox 把开机搞挂。

## 构建与打包

```sh
# 只编 shim（需要 NDK + 设备库 libcrypto.so / libbinder_ndk.so）
sh tools/build-native.sh --only shim     # 产物 native/out/libqtikeymint.so

# 全量构建：原生阶段会顺带补编 shim，组装阶段按下面的规则放入 vendor/
sh tools/build.sh
```

组装规则（`tools/build.sh`）：

| 输入 | 行为 |
| --- | --- |
| `native/out/libqtikeymint.so` 存在 | 打包为 `vendor/lib64/libqtikeymint.so` |
| `module/vendor/lib64/libqtikeymint-orig.so` 存在 | 优先用它作为厂商原库 |
| 否则 `build/t3/libqtikeymint.so` 存在（本机从设备抓的副本，gitignore） | 用它作为厂商原库 |
| 两者都没有 / shim 缺失 | **跳过整个 vendor/ 覆盖层**，打印提示，包仍可正常刷 |
| keybox：`module/vendor/etc/keylens/keybox.xml` → `module/keybox.xml` → `/data/adb/keylens/keybox.xml` | 第一份存在的打包为 `vendor/etc/keylens/keybox.xml`；都没有则只提示，shim 纯透传 |

厂商原库不随仓库分发，也不在没有副本时「硬编」：缺少它就不打 T3 层，
这是避免 bootloop 的第一道闸。

## 文件布局

模块内（`/data/adb/modules/keylens/`）：

```
vendor/lib64/libqtikeymint.so        shim，0644，u:object_r:vendor_file:s0
vendor/lib64/libqtikeymint-orig.so   厂商原库，0644，u:object_r:vendor_file:s0
vendor/etc/keylens/keybox.xml        keybox，0644（SELinux 见下）
cache/t3-disabled/vendor/            守卫回退时整个 vendor/ 被移到这里
```

`post-fs-data.sh` 顶部的守卫在开机最早期运行：

1. `vendor/` 不存在 → 什么也不做（没装 T3 覆盖）；
2. shim 或 `-orig.so` 缺失 / 为空 → 视为不可用；
3. 设备上有 `readelf` 时再校验两份文件的 ELF 头；
4. 通过 → 日志 `T3：厂商 KeyMint 工厂已接管`；
5. 不通过 → `mv vendor/ cache/t3-disabled/vendor`，日志说明已回退厂商 KeyMint，
   下一次开机 HAL 就只看得到厂商原库。

日志同时写 logcat（tag `keylens`）和 `/data/adb/keylens/keylens.log`。
没有可靠的 dlopen 自检（`keylens-core` 未提供该子命令），所以判定条件是
**非空 + 可选 ELF 头校验**，而不是真正加载。

## keybox 暴露面与缓解

现状：`/vendor/etc/keylens/keybox.xml` 标成 `u:object_r:vendor_file:s0`，
而 `vendor_file` 对所有 vendor 域基本可读。keybox 里含叶证书私钥，任何以 vendor
域运行、能读 `vendor_file` 的进程（相机、指纹、各厂商 HAL、甚至部分可执行文件）
都能读走它 → 可伪造该 keybox 的证词。

缓解（后续项，需真机验证）：

1. 给 keybox 单独定义类型，例如 `vendor_keylens_keybox`；
2. `file_contexts` 增加 `/vendor/etc/keylens(/.*)? u:object_r:vendor_keylens_keybox:s0`；
3. 只给 KeyMint HAL 域读权限，例如：
   ```
   allow hal_keymint vendor_keylens_keybox:file r_file_perms;
   ```
   （具体域以设备为准，QTI 上通常是 `hal_keymint`；不要给 `vendor_file` 的
   通配读权限，也不要 `restorecon` 掉这个标签。）
4. 在标签落地前，部署侧只能靠 `chcon` 手工保持 `vendor_file`；**不要把 keybox
   提交进仓库**，也不要放到 `/data/adb` 之外更宽的位置。
5. `/data/adb/keylens/keybox.xml` 只是解析器的后备路径；HAL 域通常读不到
   `/data/adb`，实际生效的是 `/vendor/etc` 那份。

## 回退

- 自动：上面的守卫在检测到缺文件/坏文件时把 `vendor/` 移到 `cache/t3-disabled/`。
- 手动（比如换错了厂商库）：
  ```sh
  rm -rf /data/adb/modules/keylens/vendor
  reboot
  ```
  覆盖层消失后 HAL 直接用 `/vendor/lib64/libqtikeymint.so` 原库，keybox 不再参与。
- 只想临时停用 T3、保留文件：把目录改名或整体移到 `cache/` 下即可，下次开机生效。
- 卸载模块时 `vendor/` 随模块目录删除；`cache/t3-disabled/` 也一并消失。

## 部署侧还需要手工做的事

模块安装器只负责落文件（普通 0644），**SELinux 标签必须手工 chcon**（否则 vendor
域读不到 shim，覆盖不生效）：

```sh
M=/data/adb/modules/keylens
chmod 0755 "$M/vendor" "$M/vendor/lib64" "$M/vendor/etc" "$M/vendor/etc/keylens"
chmod 0644 "$M/vendor/lib64/libqtikeymint.so" \
           "$M/vendor/lib64/libqtikeymint-orig.so" \
           "$M/vendor/etc/keylens/keybox.xml"
chcon u:object_r:vendor_file:s0 \
      "$M/vendor" "$M/vendor/lib64" "$M/vendor/etc" "$M/vendor/etc/keylens" \
      "$M/vendor/lib64/libqtikeymint.so" \
      "$M/vendor/lib64/libqtikeymint-orig.so" \
      "$M/vendor/etc/keylens/keybox.xml"
```

验证：

```sh
ls -lZ "$M/vendor/lib64" "$M/vendor/etc/keylens"
logcat -s keylens | grep T3          # 应看到「厂商 KeyMint 工厂已接管」
```

若没有 keybox，shim 仍会接管但保持透传；要出 keybox 链，把 keybox 放进
`/vendor/etc/keylens/keybox.xml`（推荐，随模块覆盖）或在部署时补进模块目录后重刷。
