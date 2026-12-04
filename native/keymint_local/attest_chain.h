// Keybox attestation-chain rewriting, usable outside the keystore2-injected
// library.
//
// The software TA that backs keystore2 signs attestation chains in Rust
// (native/keylens-km/src/lib.rs: KeyboxSigner + mint_chain).  That code cannot
// be reused by the vendor KeyMint HAL: the HAL process has no Rust runtime, no
// access to /data/misc/keystore (where the keybox lives), and the keybox there
// is owned by keystore2.  This module implements the same observable behaviour
// natively with BoringSSL so that a shim loaded into the vendor HAL can rewrite
// a TEE-produced chain in place:
//
//   input  : [TEE leaf, TEE intermediate, ...]  (leaf-first DER)
//   output : [new leaf signed by keybox leaf key, keybox leaf, ...keybox root]
//
// The new leaf keeps the TEE leaf's subject, public key and extensions (notably
// the Android key-attestation KeyDescription extension), so the hardware
// description printed by the TEE is preserved; only the issuer/signature and
// the chain above it change.  This mirrors what KeyboxSigner does for the
// software TA (re-issue an existing SPKI under the keybox leaf key).
//
// The header deliberately exposes no BoringSSL types so the module stays usable
// from the tiny vendor-HAL shim without pulling OpenSSL headers into it.
#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace keylens {
namespace attest {

// Result of parsing one <Key algorithm="ecdsa"> block of a keybox XML.
class Keybox {
 public:
  // Returns nullptr on failure and fills *err.
  static std::unique_ptr<Keybox> FromXml(const std::string& xml, std::string* err);
  static std::unique_ptr<Keybox> FromFile(const std::string& path, std::string* err);
  // Tries the well-known locations in order.  *err lists every path tried.
  static std::unique_ptr<Keybox> FromDefaultLocations(std::string* err);

  ~Keybox();
  Keybox(Keybox&&) noexcept;
  Keybox& operator=(Keybox&&) noexcept;
  Keybox(const Keybox&) = delete;
  Keybox& operator=(const Keybox&) = delete;

  // Leaf-first DER chain exactly as it appears in the keybox XML.  chain()[0]
  // is the certificate whose key signs the rewritten leaf.
  const std::vector<std::string>& chain() const;
  // Unix ms; 0 when the leaf certificate carries no parseable notAfter.
  int64_t not_after_ms() const;

  // Re-issues tee_chain[0] under the keybox leaf key and appends the keybox
  // chain.  On success *out is [new leaf, keybox leaf, ...root] (DER).
  // On failure *out is untouched and *err is filled.
  bool ReplaceChain(const std::vector<std::string>& tee_chain,
                    std::vector<std::string>* out, std::string* err) const;

 private:
  struct Impl;
  explicit Keybox(std::unique_ptr<Impl> impl);
  std::unique_ptr<Impl> impl_;
};

// Cheap sanity check used before attempting a rewrite: leaf-first chain with at
// least one DER certificate.
bool LooksLikeCertificateChain(const std::vector<std::string>& chain);

}  // namespace attest
}  // namespace keylens
