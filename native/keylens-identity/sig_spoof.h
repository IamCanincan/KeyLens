// SPDX-License-Identifier: MIT
//
// spoofSignature 的核心：改写 IPackageManager 回包里 PackageInfo 的签名证书。
//
// 应用查「Play 商店签名」时拿到的是 PackageManagerService 序列化的
// android.content.pm.PackageInfo。PackageInfo.writeToParcel 先写 packageName
// （Parcel.writeString8：int32 长度 + 字符 + NUL + 4 字节对齐），签名证书在后面
// 以 `int32 长度 + DER + 对齐填充` 的 byte-array 形式出现（PackageInfo.signatures
// 和 SigningInfo.apkContentsSigners / signingCertificateHistory 都是这个形态）。
//
// 这里不解析整个 PackageInfo（字段太多、各版本还会变），而是：
//   1. 要求回包是 [int32 0][int32 1][string8 "com.android.vending"] 开头；
//   2. 在 4 字节对齐的偏移上找「长度前缀与 DER 自己的 TLV 长度一致、且对齐填充
//      全为 0」的 byte-array 块，那就是签名证书；
//   3. 已经是官方证书（当前签名证书或轮换前的历史证书）的原样保留，其它来源的
//      证书替换成官方当前证书。
//
// 这个文件不依赖 Android 头文件，主机上可编、可测（native/keylens-identity/
// sig_spoof_test.cpp + tools/check-sig-spoof.sh）。
#ifndef KEYLENS_IDENTITY_SIG_SPOOF_H_
#define KEYLENS_IDENTITY_SIG_SPOOF_H_

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace keylens {

// 官方证书：current 是 Play 商店当前的签名证书，legacy 是轮换前的旧证书（设备上
// 的 SigningInfo 历史里会出现，属于真证书，不能替换）。legacy 可以为空。
struct GenuineCerts {
  const std::uint8_t* current = nullptr;
  std::size_t current_len = 0;
  const std::uint8_t* legacy = nullptr;
  std::size_t legacy_len = 0;
};

struct SigSpoofStats {
  // 回包确实是 com.android.vending 的 PackageInfo 时为 true（其余字段才有意义）。
  bool matched = false;
  std::string package;
  int certs_seen = 0;      // 认出来的签名证书块
  int certs_kept = 0;      // 真证书，保留
  int certs_replaced = 0;  // 被替换成官方证书的
  std::size_t in_size = 0;
  std::size_t out_size = 0;
};

// 回包不是 vending 的 PackageInfo、或者没有证书块、或者每张证书都是真证书时返回
// false（此时 out 不被写入）。发生替换时返回 true 并把改写后的整个回包写进 out。
bool PatchPackageInfoCerts(const std::uint8_t* data, std::size_t size,
                           const GenuineCerts& genuine,
                           std::vector<std::uint8_t>* out, SigSpoofStats* stats);

}  // namespace keylens

#endif  // KEYLENS_IDENTITY_SIG_SPOOF_H_
