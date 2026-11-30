// SPDX-License-Identifier: MIT
//
// spoofSignature 的回包改写逻辑；布局说明见 sig_spoof.h。
#include "sig_spoof.h"

#include <cstring>

namespace keylens {
namespace {

constexpr const char kPlayStorePackage[] = "com.android.vending";
constexpr std::size_t kPlayStorePackageLen = sizeof(kPlayStorePackage) - 1;
// 证书 DER 不可能这么短；用它挡掉碰巧以 0x30 0x82 开头的普通 byte-array。
constexpr std::int32_t kMinCertLen = 256;
// packageName 是短 ASCII 串；超长的说明不是我们要找的 PackageInfo。
constexpr std::int32_t kMaxPackageLen = 256;

std::size_t pad4(std::size_t n) { return (n + 3u) & ~static_cast<std::size_t>(3u); }

std::int32_t ReadI32(const std::uint8_t* p) {
  return static_cast<std::int32_t>(static_cast<std::uint32_t>(p[0]) |
                                   (static_cast<std::uint32_t>(p[1]) << 8) |
                                   (static_cast<std::uint32_t>(p[2]) << 16) |
                                   (static_cast<std::uint32_t>(p[3]) << 24));
}

void AppendI32(std::vector<std::uint8_t>* out, std::int32_t value) {
  const std::uint32_t v = static_cast<std::uint32_t>(value);
  out->push_back(static_cast<std::uint8_t>(v & 0xffu));
  out->push_back(static_cast<std::uint8_t>((v >> 8) & 0xffu));
  out->push_back(static_cast<std::uint8_t>((v >> 16) & 0xffu));
  out->push_back(static_cast<std::uint8_t>((v >> 24) & 0xffu));
}

bool IsGenuine(const std::uint8_t* der, std::size_t len,
               const GenuineCerts& genuine) {
  if (genuine.current != nullptr && genuine.current_len == len &&
      std::memcmp(der, genuine.current, len) == 0) {
    return true;
  }
  if (genuine.legacy != nullptr && genuine.legacy_len == len &&
      std::memcmp(der, genuine.legacy, len) == 0) {
    return true;
  }
  return false;
}

// 回包必须以 [int32 status=0][int32 presence=1][string8 packageName] 开头，且
// packageName 是 com.android.vending。body 返回包名之后的第一个对齐偏移。
bool MatchVendingPackageInfo(const std::uint8_t* data, std::size_t size,
                             std::size_t* body) {
  if (size < 12) return false;
  if (ReadI32(data) != 0) return false;      // binder 异常码：没有 PackageInfo
  if (ReadI32(data + 4) != 1) return false;  // nullable：空回包
  const std::int32_t len = ReadI32(data + 8);
  if (len <= 0 || len > kMaxPackageLen) return false;
  const auto str_len = static_cast<std::size_t>(len);
  if (12 + str_len >= size) return false;
  if (data[12 + str_len] != 0) return false;  // writeString8 以 NUL 结尾
  if (str_len != kPlayStorePackageLen) return false;
  if (std::memcmp(data + 12, kPlayStorePackage, kPlayStorePackageLen) != 0) {
    return false;
  }
  *body = 12 + pad4(str_len + 1);
  return *body < size;
}

}  // namespace

bool PatchPackageInfoCerts(const std::uint8_t* data, std::size_t size,
                           const GenuineCerts& genuine,
                           std::vector<std::uint8_t>* out, SigSpoofStats* stats) {
  SigSpoofStats local;
  if (stats == nullptr) stats = &local;
  *stats = SigSpoofStats();
  stats->in_size = size;
  if (data == nullptr || out == nullptr || genuine.current == nullptr ||
      genuine.current_len == 0) {
    return false;
  }
  std::size_t pos = 0;
  if (!MatchVendingPackageInfo(data, size, &pos)) return false;
  stats->matched = true;
  stats->package = kPlayStorePackage;

  out->clear();
  std::size_t last = 0;
  while (pos + 8 <= size) {
    const std::int32_t block_len = ReadI32(data + pos);
    if (block_len < kMinCertLen) {
      pos += 4;
      continue;
    }
    const auto len = static_cast<std::size_t>(block_len);
    if (len > size - pos - 4) {
      pos += 4;
      continue;
    }
    // DER 证书：30 82 hi lo，TLV 总长度必须与 byte-array 的长度前缀一致。
    if (data[pos + 4] != 0x30 || data[pos + 5] != 0x82) {
      pos += 4;
      continue;
    }
    const std::size_t tlv_len = 4 + ((static_cast<std::size_t>(data[pos + 6]) << 8) |
                                     static_cast<std::size_t>(data[pos + 7]));
    if (tlv_len != len) {
      pos += 4;
      continue;
    }
    const std::size_t end = pos + 4 + len;
    const std::size_t pad = pad4(len) - len;
    if (end + pad > size) {
      pos += 4;
      continue;
    }
    bool padding_zero = true;
    for (std::size_t i = 0; i < pad; ++i) {
      if (data[end + i] != 0) {
        padding_zero = false;
        break;
      }
    }
    if (!padding_zero) {
      pos += 4;
      continue;
    }

    ++stats->certs_seen;
    out->insert(out->end(), data + last, data + pos);
    const std::uint8_t* der = data + pos + 4;
    if (IsGenuine(der, len, genuine)) {
      ++stats->certs_kept;
      out->insert(out->end(), data + pos, data + end + pad);
    } else {
      ++stats->certs_replaced;
      AppendI32(out, static_cast<std::int32_t>(genuine.current_len));
      out->insert(out->end(), genuine.current, genuine.current + genuine.current_len);
      const std::size_t new_pad = pad4(genuine.current_len) - genuine.current_len;
      out->insert(out->end(), new_pad, 0);
    }
    last = end + pad;
    pos = last;
  }

  if (stats->certs_replaced == 0) {
    out->clear();
    return false;
  }
  out->insert(out->end(), data + last, data + size);
  stats->out_size = out->size();
  return true;
}

}  // namespace keylens
