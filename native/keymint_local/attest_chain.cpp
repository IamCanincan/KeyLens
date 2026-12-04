#include "attest_chain.h"

#include <openssl/asn1.h>
#include <openssl/evp.h>
#include <openssl/objects.h>
#include <openssl/rand.h>
#include <openssl/x509.h>

#include <cerrno>
#include <cstdio>
#include <cstring>
#include <ctime>

#include <sys/stat.h>

namespace keylens {
namespace attest {
namespace {

constexpr const char* kDefaultPaths[] = {
    // Preferred: shipped with the module overlay (the keybox must be readable by
    // the vendor HAL domain; /data/misc/keystore is keystore2-only).
    "/vendor/etc/keylens/keybox.xml",
    "/data/adb/keylens/keybox.xml",
};

std::string Base64Decode(const std::string& in, std::string* err) {
  static const char kMap[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  int8_t rev[256];
  std::memset(rev, -1, sizeof(rev));
  for (int i = 0; i < 64; ++i) rev[static_cast<uint8_t>(kMap[i])] = static_cast<int8_t>(i);
  std::string out;
  out.reserve(in.size() * 3 / 4 + 3);
  uint32_t acc = 0;
  int bits = 0;
  for (unsigned char c : in) {
    if (c == '=' || c == '\n' || c == '\r' || c == ' ' || c == '\t') continue;
    int8_t v = rev[c];
    if (v < 0) {
      if (err) *err = "base64: invalid character";
      return {};
    }
    acc = (acc << 6) | static_cast<uint32_t>(v);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back(static_cast<char>((acc >> bits) & 0xff));
    }
  }
  return out;
}

// PEM (with arbitrary headers) -> DER.  Accepts bare base64 too.
std::string PemToDer(const std::string& pem, std::string* err) {
  std::string body;
  body.reserve(pem.size());
  size_t pos = 0;
  while (pos < pem.size()) {
    size_t eol = pem.find('\n', pos);
    if (eol == std::string::npos) eol = pem.size();
    std::string line = pem.substr(pos, eol - pos);
    pos = eol + 1;
    while (!line.empty() && (line.back() == '\r' || line.back() == ' ')) line.pop_back();
    size_t first = line.find_first_not_of(" \t");
    if (first == std::string::npos) continue;
    line = line.substr(first);
    if (line.compare(0, 5, "-----") == 0) continue;  // BEGIN/END markers
    body += line;
  }
  if (body.empty()) {
    if (err) *err = "pem: empty body";
    return {};
  }
  return Base64Decode(body, err);
}

// Finds `<tag`, requires the next character to be '>' or whitespace (so
// "<Certificate" does not match "<CertificateChain"), and returns the offset of
// `<`, the offset just past the opening '>' and the offset of the closing tag.
bool FindTag(const std::string& s, const std::string& tag, size_t from, size_t* open,
             size_t* body_begin, size_t* body_end) {
  const std::string pat = "<" + tag;
  size_t p = from;
  while ((p = s.find(pat, p)) != std::string::npos) {
    size_t after = p + pat.size();
    char c = after < s.size() ? s[after] : '\0';
    if (c == '>' || c == ' ' || c == '\t' || c == '\r' || c == '\n') {
      size_t gt = s.find('>', after);
      if (gt == std::string::npos) return false;
      const std::string close = "</" + tag + ">";
      size_t end = s.find(close, gt + 1);
      if (end == std::string::npos) return false;
      *open = p;
      *body_begin = gt + 1;
      *body_end = end;
      return true;
    }
    p = after;
  }
  return false;
}

bool ExtractBlock(const std::string& xml, const std::string& tag, size_t from,
                  std::string* block, size_t* next) {
  size_t open = 0, begin = 0, end = 0;
  if (!FindTag(xml, tag, from, &open, &begin, &end)) return false;
  *block = xml.substr(begin, end - begin);
  if (next) *next = end;
  return true;
}

const ASN1_TIME* NotBefore(const X509* x) { return X509_get0_notBefore(x); }
const ASN1_TIME* NotAfter(const X509* x) { return X509_get0_notAfter(x); }

int64_t NowMs() {
  struct timespec ts {};
  clock_gettime(CLOCK_REALTIME, &ts);
  return static_cast<int64_t>(ts.tv_sec) * 1000 + ts.tv_nsec / 1000000;
}

std::string X509ToDer(X509* cert) {
  unsigned char* buf = nullptr;
  int len = i2d_X509(cert, &buf);
  if (len <= 0 || buf == nullptr) return {};
  std::string out(reinterpret_cast<const char*>(buf), static_cast<size_t>(len));
  OPENSSL_free(buf);
  return out;
}

X509* DerToX509(const std::string& der) {
  const unsigned char* p = reinterpret_cast<const unsigned char*>(der.data());
  return d2i_X509(nullptr, &p, static_cast<long>(der.size()));
}

}  // namespace

struct Keybox::Impl {
  EVP_PKEY* key = nullptr;
  X509* leaf = nullptr;
  std::vector<std::string> chain;
  int64_t not_after_ms = 0;

  ~Impl() {
    if (key) EVP_PKEY_free(key);
    if (leaf) X509_free(leaf);
  }
};

Keybox::Keybox(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Keybox::~Keybox() = default;
Keybox::Keybox(Keybox&&) noexcept = default;
Keybox& Keybox::operator=(Keybox&&) noexcept = default;

const std::vector<std::string>& Keybox::chain() const { return impl_->chain; }
int64_t Keybox::not_after_ms() const { return impl_->not_after_ms; }

std::unique_ptr<Keybox> Keybox::FromXml(const std::string& xml, std::string* err) {
  // Pick the ECDSA keybox: keyboxes may carry an RSA key as well and the
  // Android attestation roots usually only certify the EC key.
  size_t alg = xml.find("algorithm=\"ecdsa\"");
  if (alg == std::string::npos) alg = xml.find("algorithm='ecdsa'");
  if (alg == std::string::npos) {
    if (err) *err = "keybox: no ecdsa <Key>";
    return nullptr;
  }
  size_t key_open = xml.rfind("<Key", alg);
  if (key_open == std::string::npos) {
    if (err) *err = "keybox: <Key> not found around ecdsa";
    return nullptr;
  }
  std::string key_block;
  size_t dummy = 0;
  if (!ExtractBlock(xml, "Key", key_open, &key_block, &dummy)) {
    if (err) *err = "keybox: unterminated <Key>";
    return nullptr;
  }

  std::string key_text;
  if (!ExtractBlock(key_block, "PrivateKey", 0, &key_text, nullptr)) {
    if (err) *err = "keybox: no PrivateKey";
    return nullptr;
  }
  std::string key_der = PemToDer(key_text, err);
  if (key_der.empty()) {
    if (err) *err = "keybox: PrivateKey: " + *err;
    return nullptr;
  }

  std::string chain_block;
  if (!ExtractBlock(key_block, "CertificateChain", 0, &chain_block, nullptr)) {
    if (err) *err = "keybox: no CertificateChain";
    return nullptr;
  }

  auto impl = std::make_unique<Impl>();
  std::vector<std::string> chain;
  size_t pos = 0;
  std::string cert_text;
  while (ExtractBlock(chain_block, "Certificate", pos, &cert_text, &pos)) {
    std::string der = PemToDer(cert_text, err);
    if (der.empty()) {
      if (err) *err = "keybox: Certificate: " + *err;
      return nullptr;
    }
    chain.push_back(std::move(der));
  }
  if (chain.empty()) {
    if (err) *err = "keybox: empty certificate chain";
    return nullptr;
  }

  const unsigned char* kp = reinterpret_cast<const unsigned char*>(key_der.data());
  impl->key = d2i_AutoPrivateKey(nullptr, &kp, static_cast<long>(key_der.size()));
  if (impl->key == nullptr) {
    if (err) *err = "keybox: private key parse failed";
    return nullptr;
  }
  impl->leaf = DerToX509(chain.front());
  if (impl->leaf == nullptr) {
    if (err) *err = "keybox: leaf certificate parse failed";
    return nullptr;
  }
  // The chain's first certificate must certify exactly the key we sign with,
  // otherwise the rewritten leaf would point at an unrelated issuer.
  if (X509_check_private_key(impl->leaf, impl->key) != 1) {
    if (err) *err = "keybox: leaf certificate does not match PrivateKey";
    return nullptr;
  }
  impl->not_after_ms = 0;
  if (const ASN1_TIME* na = NotAfter(impl->leaf)) {
    ASN1_TIME* now = X509_gmtime_adj(nullptr, 0);
    int days = 0, secs = 0;
    if (now != nullptr && ASN1_TIME_diff(&days, &secs, now, na) == 1) {
      impl->not_after_ms = NowMs() + (static_cast<int64_t>(days) * 86400 + secs) * 1000;
    }
    ASN1_TIME_free(now);
  }
  impl->chain = std::move(chain);
  return std::unique_ptr<Keybox>(new Keybox(std::move(impl)));
}

std::unique_ptr<Keybox> Keybox::FromFile(const std::string& path, std::string* err) {
  FILE* f = std::fopen(path.c_str(), "rb");
  if (f == nullptr) {
    if (err) *err = path + ": " + std::strerror(errno);
    return nullptr;
  }
  std::string xml;
  char buf[8192];
  size_t n;
  while ((n = std::fread(buf, 1, sizeof(buf), f)) > 0) xml.append(buf, n);
  std::fclose(f);
  if (xml.empty()) {
    if (err) *err = path + ": empty";
    return nullptr;
  }
  std::string inner;
  auto kb = FromXml(xml, &inner);
  if (kb == nullptr && err) *err = path + ": " + inner;
  return kb;
}

std::unique_ptr<Keybox> Keybox::FromDefaultLocations(std::string* err) {
  std::string tried;
  for (const char* path : kDefaultPaths) {
    std::string inner;
    auto kb = FromFile(path, &inner);
    if (kb != nullptr) {
      if (err) *err = path;
      return kb;
    }
    if (!tried.empty()) tried += "; ";
    tried += inner;
  }
  if (err) *err = tried;
  return nullptr;
}

bool Keybox::ReplaceChain(const std::vector<std::string>& tee_chain,
                          std::vector<std::string>* out, std::string* err) const {
  if (tee_chain.empty()) {
    if (err) *err = "TEE chain is empty";
    return false;
  }
  X509* tee_leaf = DerToX509(tee_chain.front());
  if (tee_leaf == nullptr) {
    if (err) *err = "TEE leaf parse failed";
    return false;
  }
  struct Guard {
    X509* x;
    ~Guard() { if (x) X509_free(x); }
  } guard{tee_leaf};

  X509* leaf = X509_new();
  if (leaf == nullptr) {
    if (err) *err = "X509_new failed";
    return false;
  }
  struct Guard2 {
    X509* x;
    ~Guard2() { if (x) X509_free(x); }
  } guard2{leaf};

  if (X509_set_version(leaf, 2) != 1 ||
      X509_set_subject_name(leaf, X509_get_subject_name(tee_leaf)) != 1 ||
      X509_set_issuer_name(leaf, X509_get_subject_name(impl_->leaf)) != 1) {
    if (err) *err = "set version/subject/issuer failed";
    return false;
  }

  // Fresh positive serial.
  uint64_t serial = 0;
  if (RAND_bytes(reinterpret_cast<uint8_t*>(&serial), sizeof(serial)) != 1) {
    if (err) *err = "RAND_bytes failed";
    return false;
  }
  serial &= 0x7fffffffffffffffULL;
  if (serial == 0) serial = 1;
  if (ASN1_INTEGER_set_uint64(X509_get_serialNumber(leaf), serial) != 1) {
    if (err) *err = "set serial failed";
    return false;
  }

  EVP_PKEY* pubkey = X509_get_pubkey(tee_leaf);
  if (pubkey == nullptr) {
    if (err) *err = "TEE leaf has no public key";
    return false;
  }
  int pub_ok = X509_set_pubkey(leaf, pubkey);
  EVP_PKEY_free(pubkey);
  if (pub_ok != 1) {
    if (err) *err = "set pubkey failed";
    return false;
  }

  // Copy all extensions except the AKID: the TEE leaf's AKID names the TEE
  // attestation key, which no longer signs this certificate.
  for (int i = 0; i < X509_get_ext_count(tee_leaf); ++i) {
    X509_EXTENSION* ex = X509_get_ext(tee_leaf, i);
    if (ex == nullptr) continue;
    if (OBJ_obj2nid(X509_EXTENSION_get_object(ex)) == NID_authority_key_identifier) continue;
    if (X509_add_ext(leaf, ex, -1) != 1) {
      if (err) *err = "copy extension failed";
      return false;
    }
  }

  // Stay inside the keybox leaf's validity so chain validation never sees a
  // child outliving its issuer.
  if (X509_set1_notBefore(leaf, NotBefore(impl_->leaf)) != 1 ||
      X509_set1_notAfter(leaf, NotAfter(impl_->leaf)) != 1) {
    if (err) *err = "set validity failed";
    return false;
  }

  if (X509_sign(leaf, impl_->key, EVP_sha256()) <= 0) {
    if (err) *err = "X509_sign failed";
    return false;
  }

  std::string der = X509ToDer(leaf);
  if (der.empty()) {
    if (err) *err = "leaf DER encode failed";
    return false;
  }

  std::vector<std::string> chain;
  chain.reserve(1 + impl_->chain.size());
  chain.push_back(std::move(der));
  chain.insert(chain.end(), impl_->chain.begin(), impl_->chain.end());
  if (out) *out = std::move(chain);
  return true;
}

bool LooksLikeCertificateChain(const std::vector<std::string>& chain) {
  for (const auto& der : chain) {
    if (der.size() < 4 || static_cast<uint8_t>(der[0]) != 0x30) return false;
  }
  return !chain.empty();
}

}  // namespace attest
}  // namespace keylens
