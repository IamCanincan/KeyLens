#!/bin/sh
# 唯一的构建入口：schema 自检 → core（musl 静态）→ WebUI → 组装 → ZIP → 校验 → sha256。
# 在 WSL 里跑（需要 cargo / node / python3）：
#   wsl -d Debian --cd 'D:\Github Repositories\KeyLens' -- sh tools/build.sh
# 产物：dist/module/（解包后的模块树）、dist/KeyLens-vX.Y.Z.zip、dist/update.candidate.json
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
OUT=dist
MOD="$OUT/module"
TARGET=aarch64-unknown-linux-musl

version=$(sed -n 's/^version=//p' module/module.prop | head -n1)
code=$(sed -n 's/^versionCode=//p' module/module.prop | head -n1)
[ -n "$version" ] && [ -n "$code" ] || { echo "build: module/module.prop 缺 version/versionCode" >&2; exit 1; }

# WSL 里通常没有 node，但能通过 interop 调 Windows 的 node.exe（路径同样可用）。
if command -v node >/dev/null 2>&1; then NODE=node
elif command -v node.exe >/dev/null 2>&1; then NODE=node.exe
else echo "build: 需要 node（或在 WSL 里能调 node.exe）" >&2; exit 1
fi
echo "== KeyLens $version ($code)"

echo "== schema 自检"
$NODE tools/gen.mjs --check

echo "== core ($TARGET)"
# musl 静态链接用 Rust 自带的 rust-lld：WSL 的 x86 cc/ld 不认 --fix-cortex-a53-843419。
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_RUSTFLAGS="-C linker=rust-lld -C link-self-contained=yes"
cargo build --release --target "$TARGET" --manifest-path core/Cargo.toml --quiet
CORE="core/target/$TARGET/release/keylens-core"

if [ -z "${KL_SKIP_TESTS:-}" ]; then
    echo "== core 单测（含界面契约对拍）"
    cargo test --manifest-path core/Cargo.toml --quiet
    echo "== sig_spoof 主机单测"
    sh tools/check-sig-spoof.sh || { echo "build: sig_spoof 单测失败" >&2; exit 1; }
fi

echo "== WebUI"
$NODE tools/webui-build.mjs

echo "== native"
# CI / 干净检出：native/out 被 gitignore，回落到冻结好的 prebuilt/。
if [ ! -f native/out/libkeylens.so ] && [ -d prebuilt ]; then
    echo "   从 prebuilt/ 恢复原生产物"
    mkdir -p native/out
    cp -f prebuilt/* native/out/
    chmod 755 native/out/keylens-* 2>/dev/null || true
fi
NDK=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
if [ -n "${KL_SKIP_NATIVE:-}" ]; then
    echo "   跳过（KL_SKIP_NATIVE=1），用已有 native/out 产物"
elif [ ! -d "$NDK" ]; then
    echo "   跳过：找不到 NDK（$NDK），用已有 native/out 产物"
elif [ -n "${KL_REBUILD_NATIVE:-}" ] || [ ! -f native/out/libkeylens.so ]; then
    sh tools/build-native.sh || { echo "build: 原生层构建失败（要沿用旧产物请设 KL_SKIP_NATIVE=1）" >&2; exit 1; }
else
    echo "   用已有 native/out 产物（KL_REBUILD_NATIVE=1 强制重建）"
fi

echo "== 组装 $MOD"
rm -rf "$OUT"
mkdir -p "$MOD/bin" "$MOD/lib" "$MOD/webroot"
cp -f module/module.prop module/customize.sh module/post-fs-data.sh module/service.sh \
      module/uninstall.sh module/webui.sh module/identity.prop module/sepolicy.rule \
      module/THIRD_PARTY_NOTICES.md "$MOD/"
cp -rf module/META-INF "$MOD/"
cp -f "$CORE" "$MOD/bin/keylens-core"
# watch / inject / keys 三个小工具合成一个多入口 ELF，省一份静态 libc++（约 1.1 MB）。
# 对外仍保留原文件名：bin/ 下放三个 exec 包装脚本，argv[1] 指明入口。
if [ ! -f native/out/keylens-toolbox ]; then
    echo "build: 缺 native/out/keylens-toolbox（先跑 native/build-toolbox.sh 或 tools/build-native.sh）" >&2
    exit 1
fi
cp -f native/out/keylens-toolbox "$MOD/bin/keylens-toolbox"
if [ ! -f native/out/keylens-km-selftest ]; then
    echo "build: 缺 native/out/keylens-km-selftest（先跑 native/build-*.sh）" >&2
    exit 1
fi
cp -f native/out/keylens-km-selftest "$MOD/bin/keylens-km-selftest"
# 应用显示名 + 图标旁路工具（dex，由 tools/build-klapps.ps1 在 Windows 侧编译，随仓库提交）。
cp -f native/klapps/klapps.dex "$MOD/bin/klapps.dex"
for t in inject watch keys; do
    printf '#!/system/bin/sh\nexec "$(dirname "$0")/keylens-toolbox" %s "$@"\n' "$t" \
        > "$MOD/bin/keylens-$t"
done
for so in libkeylens.so; do
    [ -f "native/out/$so" ] || { echo "build: 缺 native/out/$so" >&2; exit 1; }
    cp -f "native/out/$so" "$MOD/lib/$so"
done
# lib/libkeylens_identity.so 是 zygisk 模块的重复副本：Zygisk 只读 zygisk/，没人读 lib/ 那份。
cp -f build/webroot/index.html "$MOD/webroot/index.html"
# 身份目录：随包发一份，界面先试远端再读本地，离线也能选机型
[ -f identities.json ] && cp -f identities.json "$MOD/webroot/identities.json"
mkdir -p "$MOD/zygisk"
cp -f native/out/libkeylens_identity.so "$MOD/zygisk/arm64-v8a.so"
chmod 0755 "$MOD/bin/"* "$MOD"/*.sh
chmod 0644 "$MOD/lib/"*.so "$MOD/zygisk/arm64-v8a.so" "$MOD/identity.prop" "$MOD/webroot/index.html" "$MOD/bin/klapps.dex"

echo "== 结构校验"
for f in module.prop customize.sh post-fs-data.sh service.sh uninstall.sh webui.sh \
         identity.prop sepolicy.rule bin/keylens-core bin/keylens-inject bin/keylens-watch \
         bin/keylens-keys bin/keylens-toolbox bin/klapps.dex \
         lib/libkeylens.so zygisk/arm64-v8a.so webroot/index.html; do
    [ -f "$MOD/$f" ] || { echo "build: 缺 $f" >&2; exit 1; }
done
[ -x "$MOD/bin/keylens-core" ] || { echo "build: keylens-core 不可执行" >&2; exit 1; }
grep -q '^id=keylens$' "$MOD/module.prop" || { echo "build: module.prop id 不对" >&2; exit 1; }
# 设备上的 sh 不接受 CRLF：脚本里出现 \r 会让模块在开机阶段静默失败。
if grep -lU "$(printf '\r')" "$MOD"/*.sh >/dev/null 2>&1; then
    echo "build: 模块脚本含 CRLF，无法在设备上执行" >&2
    grep -lU "$(printf '\r')" "$MOD"/*.sh >&2
    exit 1
fi
python3 - "$MOD/bin/keylens-core" <<'PY'
import struct, sys
b = open(sys.argv[1], "rb").read(20)
assert b[:4] == b"\x7fELF", "不是 ELF"
machine = struct.unpack_from("<H", b, 18)[0]
assert machine == 183, f"不是 AArch64（e_machine={machine}）"
PY

echo "== 界面自检"
"$NODE" tools/webui-build.mjs --check || { echo "build: WebUI 产物不是最新（跑 node tools/webui-build.mjs）" >&2; exit 1; }
# 类名覆盖：JS 里用到的 kl-* 都得在 style.css 里有规则（重写样式的护栏，纯静态检查）。
"$NODE" tools/ui-style-check.mjs || { echo "build: 界面上有类名没有对应样式" >&2; exit 1; }
if [ -d tests/fixtures/corejson ]; then
    "$NODE" tools/ui-render.mjs || { echo "build: 界面渲染自检失败" >&2; exit 1; }
    # 用随包的那份单文件页面跑一遍：既验「脚本能启动」，也验两种管理器通道形态
    # （KernelSU 是 exec(cmd, opts, (errno, stdout, stderr))，另一种是单个结果对象）。
    "$NODE" tools/webui-boot-check.mjs || { echo "build: 随包页面启动自检失败" >&2; exit 1; }
else
    echo "   跳过渲染自检（没有 tests/fixtures/corejson）"
fi
# 模块目录必须是 755：管理器若以非 root 进程读 webroot，771 会让页面读不到文件。
for d in "$MOD" "$MOD"/bin "$MOD"/lib "$MOD"/webroot "$MOD"/zygisk; do
    chmod 0755 "$d"
done

echo "== 文档路径自检"
"$NODE" tools/doc-check.mjs || { echo "build: README/docs 引用了不存在的文件" >&2; exit 1; }

echo "== 卸载自检"
"$NODE" tools/check-uninstall.mjs || { echo "build: uninstall.sh 漏了 keystore 运行期文件" >&2; exit 1; }

echo "== 吊销名单自检"
HOST_BIN=core/target/release/keylens-core
cargo build --release --manifest-path core/Cargo.toml >/dev/null 2>&1 || true
if command -v openssl >/dev/null 2>&1 && [ -x "$HOST_BIN" ]; then
    sh tools/check-revoke.sh "$HOST_BIN" >/dev/null || { echo "build: 吊销名单自检失败" >&2; sh tools/check-revoke.sh "$HOST_BIN" >&2; exit 1; }
    echo "   通过"
else
    echo "   跳过（没有 openssl 或主机二进制）"
fi

echo "== 健壮性自检"
if [ -x "$HOST_BIN" ]; then
    sh tools/check-robust.sh "$HOST_BIN" >/dev/null || { echo "build: 健壮性自检失败" >&2; sh tools/check-robust.sh "$HOST_BIN" >&2; exit 1; }
    echo "   通过"
else
    echo "   跳过（缺主机二进制）"
fi

echo "== TA 测试编译"
if [ -f native/out/device-libs/libcrypto.so ]; then
    sh tools/check-km-tests.sh >/dev/null || { echo "build: keylens-km 测试编译失败" >&2; sh tools/check-km-tests.sh >&2; exit 1; }
    echo "   通过（交叉编译；真机不可运行）"
else
    echo "   跳过（缺 native/out/device-libs/libcrypto.so，先跑 sh tools/pull-device-libs.sh）"
fi

echo "== 打包"
ZIP="KeyLens-${version}.zip"
rm -f "$OUT/$ZIP"
python3 - "$MOD" "$OUT/$ZIP" <<'PY'
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
# 安装脚本与 bin/ 需要可执行位；其余一律 0644（库、webroot、prop）。
EXEC = {"customize.sh", "post-fs-data.sh", "service.sh", "uninstall.sh", "webui.sh",
        "META-INF/com/google/android/update-binary"}
def mode_for(rel):
    if rel in EXEC or rel.startswith("bin/"):
        return 0o755
    return 0o644
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(src):
        dirs.sort(); files.sort()
        for name in files:
            p = os.path.join(root, name)
            rel = os.path.relpath(p, src)
            info = zipfile.ZipInfo(rel)
            info.external_attr = (mode_for(rel) | 0o100000) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with open(p, "rb") as fh:
                z.writestr(info, fh.read())
print("zip:", dst, os.path.getsize(dst), "bytes")
with zipfile.ZipFile(dst) as z:
    for i in z.infolist():
        got = (i.external_attr >> 16) & 0o777
        want = mode_for(i.filename)
        assert got == want, "权限不对 %s: %o != %o" % (i.filename, got, want)
print("zip 权限校验通过")
PY

echo "== sha256 / dist/update.json"
python3 - "$OUT" "$ZIP" <<'PY'
import hashlib, os, sys
out, name = sys.argv[1], sys.argv[2]
digest = hashlib.sha256(open(os.path.join(out, name), "rb").read()).hexdigest()
with open(os.path.join(out, "sha256sum.txt"), "w") as f:
    f.write(digest + "  " + name + "\n")
print("sha256:", digest)
PY
# 候选 update.json（真正发版时才写根 update.json，见 tools/make-update-json.mjs）
"$NODE" tools/make-update-json.mjs
# 更新通道不能比 module.prop 还新（否则管理器会反复提示一个下不到的版本）
"$NODE" tools/check-release.mjs

echo "== 完成：$OUT/$ZIP"
