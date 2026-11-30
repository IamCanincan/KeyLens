// SPDX-License-Identifier: MIT
//
// sig_spoof 的主机单元测试（不依赖 Android）：用与 Parcel 相同的编码拼出
// IPackageManager 回包，验证证书定位、替换与保真。跑法见 tools/check-sig-spoof.sh。
#include "play_cert.h"
#include "sig_spoof.h"

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace {

int failures = 0;

#define CHECK(cond)                                                       \
  do {                                                                    \
    if (!(cond)) {                                                        \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);         \
      ++failures;                                                         \
    }                                                                     \
  } while (0)

using Bytes = std::vector<std::uint8_t>;

void PutI32(Bytes* out, std::int32_t value) {
  const auto v = static_cast<std::uint32_t>(value);
  out->push_back(static_cast<std::uint8_t>(v & 0xffu));
  out->push_back(static_cast<std::uint8_t>((v >> 8) & 0xffu));
  out->push_back(static_cast<std::uint8_t>((v >> 16) & 0xffu));
  out->push_back(static_cast<std::uint8_t>((v >> 24) & 0xffu));
}

// Parcel.writeString8：int32 长度 + 字符 + NUL，再补 0 到 4 字节对齐。
void PutString8(Bytes* out, const std::string& s) {
  PutI32(out, static_cast<std::int32_t>(s.size()));
  out->insert(out->end(), s.begin(), s.end());
  out->push_back(0);
  while (out->size() % 4 != 0) out->push_back(0);
}

// Parcel.writeByteArray：int32 长度 + 内容 + 0 填充到 4 字节对齐。
void PutByteArray(Bytes* out, const std::uint8_t* data, std::size_t len) {
  PutI32(out, static_cast<std::int32_t>(len));
  out->insert(out->end(), data, data + len);
  while (out->size() % 4 != 0) out->push_back(0);
}

// 伪造一张自签证书的 DER：30 82 hi lo + 填充。
Bytes FakeCert(std::size_t total_len) {
  Bytes der(total_len, 0xab);
  der[0] = 0x30;
  der[1] = 0x82;
  const std::size_t body = total_len - 4;
  der[2] = static_cast<std::uint8_t>((body >> 8) & 0xff);
  der[3] = static_cast<std::uint8_t>(body & 0xff);
  return der;
}

Bytes Genuine(const std::uint8_t* p, std::size_t n) { return Bytes(p, p + n); }

// 回包骨架。[int32 0][int32 1][packageName] 之后是若干占位字段，最后是
// TypedArray<Signature> signatures 和可选的 SigningInfo。
Bytes Reply(const std::string& package, const std::vector<Bytes>& signatures,
            const std::vector<Bytes>& history, bool with_signing_info) {
  Bytes out;
  PutI32(&out, 0);  // binder 异常码
  PutI32(&out, 1);  // PackageInfo 非空
  PutString8(&out, package);
  PutI32(&out, 42);            // versionCode
  PutString8(&out, "1.0");     // versionName
  PutI32(&out, 0);             // sharedUserLabel
  PutI32(&out, 1);             // ApplicationInfo presence
  PutString8(&out, "/data/app/base.apk");
  PutI32(&out, 0);             // signatures TypedArray 之前的一个占位字段
  PutI32(&out, static_cast<std::int32_t>(signatures.size()));
  for (const Bytes& der : signatures) PutByteArray(&out, der.data(), der.size());
  PutI32(&out, 0);             // installLocation
  if (!with_signing_info) {
    PutI32(&out, 0);           // signingInfo presence = 0
    return out;
  }
  PutI32(&out, 1);             // signingInfo presence
  PutI32(&out, 0);             // flags
  PutI32(&out, static_cast<std::int32_t>(signatures.size()));
  for (const Bytes& der : signatures) PutByteArray(&out, der.data(), der.size());
  PutI32(&out, static_cast<std::int32_t>(history.size()));
  for (const Bytes& der : history) PutByteArray(&out, der.data(), der.size());
  return out;
}

// 独立于被测代码的证书块收集器（同样的对齐/长度自洽规则）。
std::vector<Bytes> CollectCerts(const Bytes& parcel) {
  std::vector<Bytes> certs;
  for (std::size_t p = 0; p + 8 <= parcel.size(); p += 4) {
    const std::uint32_t len = static_cast<std::uint32_t>(parcel[p]) |
                              (static_cast<std::uint32_t>(parcel[p + 1]) << 8) |
                              (static_cast<std::uint32_t>(parcel[p + 2]) << 16) |
                              (static_cast<std::uint32_t>(parcel[p + 3]) << 24);
    if (len < 256 || len > parcel.size() - p - 4) continue;
    if (parcel[p + 4] != 0x30 || parcel[p + 5] != 0x82) continue;
    const std::size_t tlv =
        4 + ((static_cast<std::size_t>(parcel[p + 6]) << 8) | parcel[p + 7]);
    if (tlv != len) continue;
    certs.emplace_back(parcel.begin() + p + 4, parcel.begin() + p + 4 + len);
  }
  return certs;
}

const keylens::GenuineCerts kGenuine = {
    keylens::kPlayStoreSigner, keylens::kPlayStoreSignerLen,
    keylens::kPlayStoreLegacySigner, keylens::kPlayStoreLegacySignerLen};

Bytes Current() { return Genuine(keylens::kPlayStoreSigner, keylens::kPlayStoreSignerLen); }
Bytes Legacy() {
  return Genuine(keylens::kPlayStoreLegacySigner, keylens::kPlayStoreLegacySignerLen);
}

void TestGenuineCurrentOnly() {
  const Bytes in = Reply("com.android.vending", {Current()}, {}, false);
  Bytes out;
  keylens::SigSpoofStats st;
  const bool changed = keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st);
  CHECK(!changed);
  CHECK(st.matched);
  CHECK(st.certs_seen == 1);
  CHECK(st.certs_kept == 1);
  CHECK(st.certs_replaced == 0);
  CHECK(out.empty());
}

void TestFakeSignatureReplaced() {
  const Bytes fake = FakeCert(1100);
  const Bytes in = Reply("com.android.vending", {fake}, {}, false);
  Bytes out;
  keylens::SigSpoofStats st;
  const bool changed = keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st);
  CHECK(changed);
  CHECK(st.certs_seen == 1);
  CHECK(st.certs_replaced == 1);
  CHECK(st.out_size == out.size());
  const auto certs = CollectCerts(out);
  CHECK(certs.size() == 1);
  if (!certs.empty()) CHECK(certs[0] == Current());
  // 只有证书块变长/变短：整包长度按「旧块 + 旧填充」换成「新块 + 新填充」。
  const std::size_t pad_old = (4 - (1100 % 4)) % 4;
  const std::size_t pad_new = (4 - (keylens::kPlayStoreSignerLen % 4)) % 4;
  CHECK(out.size() == in.size() - 1100 - pad_old +
                           keylens::kPlayStoreSignerLen + pad_new);
}

void TestLegacyIsGenuine() {
  const Bytes in = Reply("com.android.vending", {Legacy()}, {}, true);
  Bytes out;
  keylens::SigSpoofStats st;
  CHECK(!keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st));
  CHECK(st.certs_seen == 2);
  CHECK(st.certs_kept == 2);
  CHECK(st.certs_replaced == 0);
}

void TestHistoryKeptAndFakeReplaced() {
  const Bytes fake = FakeCert(1000);
  const Bytes in = Reply("com.android.vending", {Current()}, {Current(), Legacy(), fake}, true);
  Bytes out;
  keylens::SigSpoofStats st;
  CHECK(keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st));
  CHECK(st.certs_seen == 5);
  CHECK(st.certs_kept == 4);
  CHECK(st.certs_replaced == 1);
  const auto certs = CollectCerts(out);
  CHECK(certs.size() == 5);
  if (certs.size() == 5) {
    CHECK(certs[0] == Current());
    CHECK(certs[4] == Current());
  }
  // 改写后的回包再跑一遍：全部是真证书，应当不再变化。
  Bytes again;
  keylens::SigSpoofStats st2;
  CHECK(!keylens::PatchPackageInfoCerts(out.data(), out.size(), kGenuine, &again, &st2));
  CHECK(st2.certs_seen == 5);
  CHECK(st2.certs_kept == 5);
}

void TestOtherPackageUntouched() {
  const Bytes fake = FakeCert(1100);
  const Bytes in = Reply("com.example.app", {fake}, {}, false);
  Bytes out;
  keylens::SigSpoofStats st;
  CHECK(!keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st));
  CHECK(!st.matched);
  CHECK(st.certs_seen == 0);
}

void TestExceptionReplyUntouched() {
  Bytes in = Reply("com.android.vending", {FakeCert(1100)}, {}, false);
  in[0] = 1;  // NameNotFoundException
  Bytes out;
  keylens::SigSpoofStats st;
  CHECK(!keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st));
  CHECK(!st.matched);
}

void TestShortAndCorruptBuffers() {
  Bytes out;
  keylens::SigSpoofStats st;
  const std::uint8_t tiny[] = {0, 0, 0};
  CHECK(!keylens::PatchPackageInfoCerts(tiny, sizeof(tiny), kGenuine, &out, &st));
  CHECK(!keylens::PatchPackageInfoCerts(nullptr, 0, kGenuine, &out, &st));
  // 证书块声明长度超出缓冲区：不认，也不越界。
  Bytes in = Reply("com.android.vending", {}, {}, false);
  PutI32(&in, 4096);
  in.push_back(0x30);
  in.push_back(0x82);
  in.push_back(0x0f);
  in.push_back(0x00);
  CHECK(!keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st));
  CHECK(st.certs_seen == 0);
}

void TestNonCertByteArrayIgnored() {
  Bytes in = Reply("com.android.vending", {}, {}, false);
  Bytes blob(300, 0x11);
  blob[0] = 0x30;
  blob[1] = 0x82;
  blob[2] = 0x00;
  blob[3] = 0x10;  // 内部长度与 byte-array 长度不一致
  PutByteArray(&in, blob.data(), blob.size());
  Bytes out;
  keylens::SigSpoofStats st;
  CHECK(!keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st));
  CHECK(st.matched);
  CHECK(st.certs_seen == 0);
}

void TestNoSignatures() {
  const Bytes in = Reply("com.android.vending", {}, {}, true);
  Bytes out;
  keylens::SigSpoofStats st;
  CHECK(!keylens::PatchPackageInfoCerts(in.data(), in.size(), kGenuine, &out, &st));
  CHECK(st.certs_seen == 0);
}

}  // namespace

int main() {
  TestGenuineCurrentOnly();
  TestFakeSignatureReplaced();
  TestLegacyIsGenuine();
  TestHistoryKeptAndFakeReplaced();
  TestOtherPackageUntouched();
  TestExceptionReplyUntouched();
  TestShortAndCorruptBuffers();
  TestNonCertByteArrayIgnored();
  TestNoSignatures();
  if (failures != 0) {
    std::printf("sig_spoof: %d failure(s)\n", failures);
    return 1;
  }
  std::printf("sig_spoof: all checks passed (current %zu bytes, legacy %zu bytes)\n",
              keylens::kPlayStoreSignerLen, keylens::kPlayStoreLegacySignerLen);
  return 0;
}
