#!/bin/sh
# Print the certificate chain inside a keybox XML (uses openssl in WSL).
# Usage: sh tools/keybox-chain.sh path/to/keybox.xml
set -e
xml=${1:?usage: sh tools/keybox-chain.sh <keybox.xml>}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 - "$xml" "$tmp" <<'PY'
import re, sys, base64
xml, out = sys.argv[1], sys.argv[2]
t = open(xml, encoding="utf-8", errors="replace").read()
certs = re.findall(r"<Certificate[^>]*>(.*?)</Certificate>", t, re.S)
for i, body in enumerate(certs):
    b64 = re.sub(r"[^A-Za-z0-9+/=]", "", body)
    b64 += "=" * (-len(b64) % 4)
    try:
        der = base64.b64decode(b64)
    except Exception as e:
        print("cert %d: decode failed (%s), %d chars" % (i, e, len(b64)))
        continue
    open("%s/c%d.der" % (out, i), "wb").write(der)
print("certs:", len(certs))
PY
for f in "$tmp"/c*.der; do
    [ -f "$f" ] || continue
    echo "== $(basename "$f")"
    openssl x509 -inform DER -in "$f" -noout -subject -issuer -dates
done
