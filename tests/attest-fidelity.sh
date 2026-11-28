#!/bin/sh
# Attestation fidelity helpers: KeyMint version detection and attestation IDs.
# These feed .kl-hal-info / .kl-attest-ids, which the TA reads on every build.

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
C="$REPO/native/automation/common.sh"
T=$(mktemp -d 2>/dev/null) || exit 99
trap 'rm -rf "$T"' 0 1 2 15
pass=0
fail=0

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf 'FAIL %s\n' "$1"; }
is() {
  name=$1
  got=$2
  want=$3
  if [ "$got" = "$want" ]; then ok "$name"; else bad "$name"; printf '     got=%s want=%s\n' "$got" "$want"; fi
}

mkxml() {
  version=$1
  cat >"$T/v$version.xml" <<EOF
<manifest version="1.0" type="device">
    <hal format="aidl">
        <name>android.hardware.security.sharedsecret</name>
        <version>$version</version>
        <fqname>ISharedSecret/default</fqname>
    </hal>
    <hal format="aidl">
        <name>android.hardware.security.keymint</name>
        <version>$version</version>
        <fqname>IKeyMintDevice/default</fqname>
    </hal>
</manifest>
EOF
}

mkxml 1
mkxml 2
mkxml 3
mkxml 4
mkxml 5
cat >"$T/none.xml" <<'EOF'
<manifest version="1.0" type="device">
    <hal format="aidl">
        <name>android.hardware.security.keymint</name>
    </hal>
</manifest>
EOF
cat >"$T/bad.xml" <<'EOF'
<manifest><hal><name>android.hardware.security.keymint</name><version>x</version></hal></manifest>
EOF

# shellcheck disable=SC1090
. "$C"

is "KeyMint v1 maps to attestation 100" "$(kl_attest_version_from "$T/v1.xml")" 100
is "KeyMint v2 maps to attestation 200" "$(kl_attest_version_from "$T/v2.xml")" 200
is "KeyMint v3 maps to attestation 300" "$(kl_attest_version_from "$T/v3.xml")" 300
is "KeyMint v4 maps to attestation 400" "$(kl_attest_version_from "$T/v4.xml")" 400
is "KeyMint v5 maps to attestation 500" "$(kl_attest_version_from "$T/v5.xml")" 500
is "missing manifest falls back to 200" "$(kl_attest_version_from "$T/missing.xml")" 200
is "version without a number falls back to 200" "$(kl_attest_version_from "$T/bad.xml")" 200
is "missing <version> falls back to 200" "$(kl_attest_version_from "$T/none.xml")" 200

cat >"$T/identity" <<'EOF'
FINGERPRINT=google/blazer/blazer:CANARY/ZP11.261016.008/16754936:user/release-keys
MANUFACTURER=Google
MODEL=Pixel 10 Pro
SECURITY_PATCH=2026-11-05
EOF
cat >"$T/bootconfig" <<'EOF'
androidboot.hardware = "qcom"
androidboot.serialno = "QV7709NLJ7"
oembootloader.imei = "35669414072348"
EOF
ids=$(kl_attest_ids_rows "$T/identity" "$T/bootconfig")
is "brand comes from the fingerprint" "$(printf '%s\n' "$ids" | sed -n 's/^brand=//p')" google
is "product comes from the fingerprint" "$(printf '%s\n' "$ids" | sed -n 's/^product=//p')" blazer
is "device comes from the fingerprint" "$(printf '%s\n' "$ids" | sed -n 's/^device=//p')" blazer
is "manufacturer comes from identity" "$(printf '%s\n' "$ids" | sed -n 's/^manufacturer=//p')" Google
is "model comes from identity" "$(printf '%s\n' "$ids" | sed -n 's/^model=//p')" "Pixel 10 Pro"
is "serial comes from bootconfig" "$(printf '%s\n' "$ids" | sed -n 's/^serial=//p')" QV7709NLJ7
is "imei comes from bootconfig" "$(printf '%s\n' "$ids" | sed -n 's/^imei=//p')" 35669414072348
is "no meid row when the device has none" "$(printf '%s\n' "$ids" | grep -c '^meid=')" 0

cat >"$T/override" <<'EOF'
FINGERPRINT=google/blazer/blazer:CANARY/ZP11.261016.008/16754936:user/release-keys
BRAND=custom
PRODUCT=custom-product
DEVICE=custom-device
MANUFACTURER=Google
MODEL=Pixel 10 Pro
EOF
ids2=$(kl_attest_ids_rows "$T/override" "$T/bootconfig")
is "explicit BRAND overrides the fingerprint" "$(printf '%s\n' "$ids2" | sed -n 's/^brand=//p')" custom
is "explicit PRODUCT overrides the fingerprint" "$(printf '%s\n' "$ids2" | sed -n 's/^product=//p')" custom-product
is "explicit DEVICE overrides the fingerprint" "$(printf '%s\n' "$ids2" | sed -n 's/^device=//p')" custom-device

cat >"$T/nofp" <<'EOF'
MANUFACTURER=Google
MODEL=Pixel 10 Pro
EOF
ids3=$(kl_attest_ids_rows "$T/nofp" "$T/bootconfig")
is "missing fingerprint emits no brand row" "$(printf '%s\n' "$ids3" | grep -c '^brand=')" 0
is "missing identity file emits nothing" "$(kl_attest_ids_rows "$T/no-such-file" "$T/bootconfig" | wc -l | tr -d ' ')" 0

# Mutation: flatten the version mapping; the same assertions must fail.
sed 's/echo \$((v \* 100))/echo 200/' "$C" >"$T/mut.sh"
if cmp -s "$T/mut.sh" "$C"; then
  bad "version mutation was not applied"
else
  got=$(sh -c '. "$1"; kl_attest_version_from "$2"' _ "$T/mut.sh" "$T/v4.xml")
  if [ "$got" = 400 ]; then
    bad "version mutation not caught"
  else
    ok "version mutation caught (v4 no longer maps to 400)"
  fi
fi

printf 'checks=%s failures=%s\n' "$((pass + fail))" "$fail"
[ "$fail" -eq 0 ]
