# 发版流程

一条 tag 触发一次发版：`.github/workflows/release.yml`。

## 顺序

1. **改版本**：`module/module.prop` 的 `version`（`vX.Y.Z`）与 `versionCode`（`YYYYMMDDnn`）。
2. **写 CHANGELOG**：`CHANGELOG.md` 顶部加一条 `#### <日期> <版本>`，Release 正文就是这一节。
3. **本机构建**：`sh tools/build.sh` —— 产出 `dist/KeyLens-<版本>.zip`、`dist/sha256sum.txt`、`dist/update.json`（候选）。
4. **提交并打 tag**：`git tag vX.Y.Z && git push --tags`。
5. **CI 验证**：tag 与 `module.prop` 版本一致、CHANGELOG 有条目、schema/WebUI/core 闸门全过，然后建 Release。
6. **上传二进制**：把 `dist/KeyLens-<版本>.zip` 与 `dist/sha256sum.txt` 挂到 Release 上（CI 不构建二进制，原因见下）。
7. **更新通道**：`node tools/make-update-json.mjs --write-root` 写根 `update.json`（指向新 zip 与 sha256），提交到 `main`。

## 为什么 CI 不构建 ZIP

模块里有 `native/out/` 的原生产物（`libkeylens.so`、`keylens-toolbox` 等，约 6.6 MB），
构建它们需要 Android NDK 与设备上拉下来的 `libbinder_ndk.so` / `libcrypto.so`，
这些都不在仓库里。所以 CI 只负责「元数据与静态闸门」，二进制回本机构建。

如果以后要 CI 出包，两条路：
- 把 `native/out/` 提交进仓库（+6.6 MB，但发布完全自动化）；
- 或者在 CI 里装 NDK 并用 stub 库替代设备库（要单独验证，见 `native/out/stub`）。

## 校验工具

- `node tools/check-release.mjs`：通道不能比模块新（未发版时正常）。
- `node tools/check-release.mjs --strict`：发版机上要求通道与模块同版本、sha256 与 zip 一致。
- `node tools/check-release.mjs --tag=vX.Y.Z`：CI 用，校验 tag、CHANGELOG 与 zip 存在性。
- `node tools/release-notes.mjs --tag=vX.Y.Z`：从 CHANGELOG 抠发版说明。