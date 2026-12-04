# 发版流程

一条 tag 触发一次发版：`.github/workflows/release.yml`，CI 会**构建并上传** ZIP。

## 顺序

1. **改版本**：`module/module.prop` 的 `version`（`vX.Y.Z`）与 `versionCode`（`YYYYMMDDnn`）。
2. **写 CHANGELOG**：`CHANGELOG.md` 顶部加一条 `#### <日期> <版本>`，Release 正文就是这一节。
3. **本机构建并验证**：`sh tools/build.sh` —— 产出 `dist/KeyLens-<版本>.zip`、`dist/sha256sum.txt`、`dist/update.json`。
4. **提交并打 tag**：`git tag vX.Y.Z && git push --tags`。
5. **CI**：校验 tag ↔ 版本 ↔ CHANGELOG → `KL_SKIP_NATIVE=1 sh tools/build.sh` → 建 Release 并挂上
   `KeyLens-<版本>.zip`、`sha256sum.txt`、`update.json`。
6. **更新通道**：确认 zip 可用后，`node tools/make-update-json.mjs --write-root` 写根 `update.json`，提交到 `main`。

## 原生产物：prebuilt/

`native/out/` 被 gitignore，构建它需要 Android NDK 与设备上拉下来的 `libbinder_ndk.so` / `libcrypto.so`。
为了让 CI 不用 NDK 也能出包，把发布用的原生文件冻结进 `prebuilt/`（6.4 MB）：

```sh
sh tools/export-prebuilt.sh      # native/out → prebuilt/
```

`tools/build.sh` 在 `native/out/libkeylens.so` 缺失时自动从 `prebuilt/` 恢复，所以
干净检出的机上 `KL_SKIP_NATIVE=1 sh tools/build.sh` 就能出**逐字节一致**的 ZIP
（已验证：prebuilt 与 native/out 打出的 zip 同为 `61453997…`）。

改了 C++ / keymint 相关代码后，必须重新 `sh tools/build-native.sh` 再 `export-prebuilt.sh`，
否则 CI 出的包还是旧原生层。

## 校验工具

- `node tools/check-release.mjs`：通道不能比模块新（未发版时正常）。
- `node tools/check-release.mjs --strict`：发版机上要求通道与模块同版本、sha256 与 zip 一致。
- `node tools/check-release.mjs --tag=vX.Y.Z`：CI 用，校验 tag、CHANGELOG 与 zip 存在性。
- `node tools/release-notes.mjs --tag=vX.Y.Z`：从 CHANGELOG 抠发版说明。