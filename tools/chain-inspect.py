#!/usr/bin/env python3
"""Split a concatenated DER certificate chain and print each subject/issuer.

Used when checking what `keylens-core keys` wrote back: the leaf should keep the
original SPKI while its issuer becomes the keybox leaf.
"""
import subprocess
import sys
import tempfile
import os

path = sys.argv[1] if len(sys.argv) > 1 else "dist/chain.der"
data = open(path, "rb").read()

certs = []
i = 0
while i + 2 <= len(data) and data[i] == 0x30:
    if data[i + 1] < 0x80:
        length = data[i + 1]
        header = 2
    else:
        n = data[i + 1] & 0x7F
        length = int.from_bytes(data[i + 2 : i + 2 + n], "big")
        header = 2 + n
    end = i + header + length
    certs.append(data[i:end])
    i = end

print("certs", len(certs), "consumed", i, "of", len(data))
tmp = tempfile.mkdtemp()
for n, der in enumerate(certs):
    p = os.path.join(tmp, "c%d.der" % n)
    open(p, "wb").write(der)
    r = subprocess.run(
        ["openssl", "x509", "-inform", "DER", "-in", p, "-noout", "-subject", "-issuer"],
        capture_output=True,
        text=True,
    )
    print(n, r.stdout.strip().replace("\n", " | "))
