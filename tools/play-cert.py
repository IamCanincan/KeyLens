#!/usr/bin/env python3
"""Generate native/keylens-identity/play_cert.h from a Play Store APK.

The identity layer rewrites the signature bytes in the IPackageManager replies
so a re-signed Play Store still looks like the official one.  The bytes it
writes have to be the *current* signing certificate of the genuine Play Store,
which is what PackageManagerService prints as `signatures=[98deb0ca]` (the hex
of Java's Arrays.hashCode over the DER, not a SHA-256 prefix).

Usage:
    python3 tools/play-cert.py /path/to/base.apk \
        -o native/keylens-identity/play_cert.h

The APK is only read for its APK Signing Block: the v3 signer cert is the
current one, the v2 signer cert is the rotated-out legacy one (a device that
went through Play Store key rotation keeps it in the signing history).  Both
are emitted so the rewrite never touches a certificate that is already genuine.
"""
import argparse
import hashlib
import struct
import sys

MAGIC = b"APK Sig Block 42"
V2_ID = 0x7109871A
V3_ID = 0xF05368C0


def java_hash(data):
    """java.util.Arrays.hashCode(byte[]), what Signature.hashCode() returns."""
    h = 1
    for b in data:
        h = (31 * h + (b - 256 if b >= 128 else b)) & 0xFFFFFFFF
        if h >= 0x80000000:
            h -= 0x100000000
    return h & 0xFFFFFFFF


def u32(data, pos):
    return struct.unpack_from("<I", data, pos)[0]


def u64(data, pos):
    return struct.unpack_from("<Q", data, pos)[0]


class Reader:
    def __init__(self, data):
        self.d = data
        self.p = 0

    def u32(self):
        v = u32(self.d, self.p)
        self.p += 4
        return v

    def block(self):
        n = self.u32()
        out = self.d[self.p:self.p + n]
        if len(out) != n:
            raise ValueError("truncated length-prefixed block")
        self.p += n
        return out


def signing_block_pairs(data):
    eocd = data.rfind(b"PK\x05\x06")
    if eocd < 0:
        raise SystemExit("no zip EOCD record")
    cd_off = u32(data, eocd + 16)
    if cd_off < 32 or data[cd_off - 16:cd_off] != MAGIC:
        raise SystemExit("no APK signing block (unsigned APK?)")
    size = u64(data, cd_off - 24)
    start = cd_off - size - 8
    if start < 0 or u64(data, start) != size:
        raise SystemExit("APK signing block is malformed")
    pairs = {}
    pos = start + 8
    end = cd_off - 24
    while pos < end:
        # Pair = uint64 length (= 4 + value size) | uint32 id | value.
        ln = u64(data, pos)
        pid = u32(data, pos + 8)
        pairs[pid] = data[pos + 12:pos + 8 + ln]
        pos += 8 + ln
    return pairs


def signer_certs(blob):
    """Certificates of the first signer of a v2/v3 signer sequence."""
    signers = Reader(Reader(blob).block())
    if signers.p >= len(signers.d):
        return []
    signer = Reader(signers.block())
    signed = Reader(signer.block())
    signed.block()                       # digests
    certs = Reader(signed.block())       # certificates (length-prefixed chain)
    out = []
    while certs.p < len(certs.d):
        out.append(certs.block())
    return out


def format_array(name, der):
    lines = []
    for i in range(0, len(der), 12):
        chunk = ", ".join("0x%02x" % b for b in der[i:i + 12])
        lines.append("    " + chunk + ",")
    body = "\n".join(lines)
    return ("inline constexpr std::uint8_t %s[] = {\n%s\n};\n"
            "inline constexpr std::size_t %sLen = sizeof(%s);\n"
            % (name, body, name, name))


def describe(label, der):
    print("%-8s len=%-5d sha256=%s javaHash=%08x"
          % (label, len(der), hashlib.sha256(der).hexdigest(), java_hash(der)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("apk")
    ap.add_argument("-o", "--out", default="native/keylens-identity/play_cert.h")
    args = ap.parse_args()

    data = open(args.apk, "rb").read()
    pairs = signing_block_pairs(data)
    v3 = signer_certs(pairs[V3_ID]) if V3_ID in pairs else []
    v2 = signer_certs(pairs[V2_ID]) if V2_ID in pairs else []
    current = v3[0] if v3 else (v2[0] if v2 else None)
    if current is None:
        raise SystemExit("no v2/v3 signer certificate found")
    legacy = v2[0] if v2 and v2[0] != current else None
    if not v3:
        print("warning: APK has no v3 block, treating v2 as current", file=sys.stderr)

    describe("current", current)
    if legacy:
        describe("legacy", legacy)

    out = []
    out.append("// SPDX-License-Identifier: MIT")
    out.append("//")
    out.append("// Play 商店的官方签名证书（DER）。由 tools/play-cert.py 从真机上的")
    out.append("// com.android.vending 生成，不要手改；Play 商店轮换签名后重新生成：")
    out.append("//   python3 tools/play-cert.py <base.apk>")
    out.append("//")
    out.append("// 当前证书 sha256=%s" % hashlib.sha256(current).hexdigest())
    out.append("//          javaHash=%08x（dumpsys package com.android.vending 的"
               " signatures=[...]）" % java_hash(current))
    if legacy:
        out.append("// 历史证书 sha256=%s" % hashlib.sha256(legacy).hexdigest())
        out.append("//          javaHash=%08x（signingCertificateHistory 里的旧证书）"
                   % java_hash(legacy))
        out.append("// 两张都是「真证书」：改写时保持原样，只替换其它来源的签名。")
    else:
        out.append("// 该 APK 没有轮换历史，只有一张证书。")
    out.append("#ifndef KEYLENS_IDENTITY_PLAY_CERT_H_")
    out.append("#define KEYLENS_IDENTITY_PLAY_CERT_H_")
    out.append("")
    out.append("#include <cstddef>")
    out.append("#include <cstdint>")
    out.append("")
    out.append("namespace keylens {")
    out.append("")
    out.append(format_array("kPlayStoreSigner", current))
    if legacy:
        out.append(format_array("kPlayStoreLegacySigner", legacy))
    else:
        out.append("inline constexpr std::uint8_t kPlayStoreLegacySigner[] = {0};\n"
                   "inline constexpr std::size_t kPlayStoreLegacySignerLen = 0;")
    out.append("}  // namespace keylens")
    out.append("")
    out.append("#endif  // KEYLENS_IDENTITY_PLAY_CERT_H_")

    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(out) + "\n")
    print("wrote", args.out)


if __name__ == "__main__":
    main()
