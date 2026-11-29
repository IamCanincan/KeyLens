// Read-only keystore2 inspector: enumerate a uid's keys and dump their certificates.
// Built against generated NDK AIDL stubs (build/aidl-ks2-ndk) + the device libbinder_ndk.
#include <android/binder_manager.h>

#include <aidl/android/system/keystore2/Domain.h>
#include <aidl/android/system/keystore2/IKeystoreService.h>
#include <aidl/android/system/keystore2/KeyDescriptor.h>
#include <aidl/android/system/keystore2/KeyEntryResponse.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <optional>
#include <string>
#include <vector>
#include <cerrno>
#include <cstring>

using aidl::android::system::keystore2::Domain;
using aidl::android::system::keystore2::IKeystoreService;
using aidl::android::system::keystore2::KeyDescriptor;
using aidl::android::system::keystore2::KeyEntryResponse;

static const char* kService = "android.system.keystore2.IKeystoreService/default";

static std::shared_ptr<IKeystoreService> open_service() {
    ndk::SpAIBinder binder(AServiceManager_waitForService(kService));
    if (binder.get() == nullptr) return nullptr;
    return IKeystoreService::fromBinder(binder);
}

static std::string hex(const std::vector<uint8_t>& v, size_t max) {
    std::string out;
    char buf[3];
    for (size_t i = 0; i < v.size() && i < max; ++i) {
        snprintf(buf, sizeof(buf), "%02x", v[i]);
        out += buf;
    }
    return out;
}

static int do_list(IKeystoreService& svc, int64_t uid) {
    std::vector<KeyDescriptor> keys;
    auto st = svc.listEntriesBatched(Domain::APP, uid, std::nullopt, &keys);
    if (!st.isOk()) {
        fprintf(stderr, "listEntriesBatched: %s\n", st.getDescription().c_str());
        return 1;
    }
    printf("keys\t%zu\n", keys.size());
    for (const auto& k : keys) {
        KeyEntryResponse r;
        auto s2 = svc.getKeyEntry(k, &r);
        size_t certBytes = r.metadata.certificate ? r.metadata.certificate->size() : 0;
        size_t chainBytes = r.metadata.certificateChain ? r.metadata.certificateChain->size() : 0;
        printf("%s\tcert=%zu\tchain=%zu\tstatus=%s\n",
               k.alias ? k.alias->c_str() : "-", certBytes, chainBytes,
               s2.isOk() ? "ok" : "err");
    }
    return 0;
}

static int do_dump(IKeystoreService& svc, int64_t uid, const std::string& alias) {
    KeyDescriptor k;
    k.domain = Domain::APP;
    k.nspace = uid;
    k.alias = alias;
    KeyEntryResponse r;
    auto st = svc.getKeyEntry(k, &r);
    if (!st.isOk()) {
        fprintf(stderr, "getKeyEntry: %s\n", st.getDescription().c_str());
        return 1;
    }
    printf("alias\t%s\n", alias.c_str());
    if (r.metadata.certificate) {
        printf("cert_len\t%zu\n", r.metadata.certificate->size());
        printf("cert_hex\t%s\n", hex(*r.metadata.certificate, 64).c_str());
    }
    if (r.metadata.certificateChain) {
        printf("chain_len\t%zu\n", r.metadata.certificateChain->size());
        printf("chain_hex\t%s\n", hex(*r.metadata.certificateChain, 128).c_str());
    }
    return 0;
}

static bool write_file(const std::string& path, const std::vector<uint8_t>& data) {
    FILE* f = fopen(path.c_str(), "wb");
    if (!f) return false;
    size_t n = fwrite(data.data(), 1, data.size(), f);
    fclose(f);
    return n == data.size();
}

static bool read_file(const std::string& path, std::vector<uint8_t>* out) {
    FILE* f = fopen(path.c_str(), "rb");
    if (!f) return false;
    uint8_t buf[4096];
    size_t n;
    while ((n = fread(buf, 1, sizeof(buf), f)) > 0) out->insert(out->end(), buf, buf + n);
    fclose(f);
    return true;
}

static int do_show(IKeystoreService& svc, int64_t uid, const std::string& alias,
                   const std::string& dir) {
    KeyDescriptor k;
    k.domain = Domain::APP;
    k.nspace = uid;
    k.alias = alias;
    KeyEntryResponse r;
    auto st = svc.getKeyEntry(k, &r);
    if (!st.isOk()) {
        fprintf(stderr, "getKeyEntry: %s\n", st.getDescription().c_str());
        return 1;
    }
    if (!r.metadata.certificate || r.metadata.certificate->empty()) {
        fprintf(stderr, "no certificate\n");
        return 1;
    }
    std::string leaf = dir + "/leaf.der";
    std::string chain = dir + "/chain.der";
    if (!write_file(leaf, *r.metadata.certificate)) {
        fprintf(stderr, "write %s failed\n", leaf.c_str());
        return 1;
    }
    std::vector<uint8_t> empty;
    const auto& chainData = r.metadata.certificateChain ? *r.metadata.certificateChain : empty;
    if (!write_file(chain, chainData)) {
        fprintf(stderr, "write %s failed\n", chain.c_str());
        return 1;
    }
    printf("alias\t%s\nleaf\t%s\t%zu\nchain\t%s\t%zu\n", alias.c_str(), leaf.c_str(),
           r.metadata.certificate->size(), chain.c_str(), chainData.size());
    return 0;
}

// Length of the first DER TLV in `data` (certificate), or 0 when malformed.
static size_t first_der_len(const std::vector<uint8_t>& data) {
    if (data.size() < 2 || data[0] != 0x30) return 0;
    size_t len = data[1];
    size_t hdr = 2;
    if (len & 0x80) {
        size_t n = len & 0x7f;
        if (n == 0 || n > 3 || data.size() < 2 + n) return 0;
        len = 0;
        for (size_t i = 0; i < n; i++) len = (len << 8) | data[2 + i];
        hdr = 2 + n;
    }
    size_t total = hdr + len;
    return total <= data.size() ? total : 0;
}

static int do_set(IKeystoreService& svc, int64_t uid, const std::string& alias,
                  const std::string& chainPath) {
    std::vector<uint8_t> chain;
    if (!read_file(chainPath, &chain)) {
        fprintf(stderr, "read %s failed\n", chainPath.c_str());
        return 1;
    }
    size_t leafLen = first_der_len(chain);
    if (leafLen == 0) {
        fprintf(stderr, "chain does not start with a DER certificate\n");
        return 1;
    }
    std::vector<uint8_t> leaf(chain.begin(), chain.begin() + leafLen);
    KeyDescriptor k;
    k.domain = Domain::APP;
    k.nspace = uid;
    k.alias = alias;
    auto st = svc.updateSubcomponent(k, leaf, chain);
    if (!st.isOk()) {
        fprintf(stderr, "updateSubcomponent: %s\n", st.getDescription().c_str());
        return 1;
    }
    printf("updated\t%s\tleaf=%zu\tchain=%zu\n", alias.c_str(), leaf.size(), chain.size());
    return 0;
}

int main(int argc, char** argv) {
    if (argc < 3) {
        fprintf(stderr,
                "usage: %s list <uid> [--as] | dump <uid> <alias> | show <uid> <alias> <dir> | "
                "set <uid> <alias> <chain.der>\n"
                "  --as: drop to <uid> before calling keystore2, so its nspace is the app's\n",
                argv[0]);
        return 2;
    }
    int64_t uid = strtoll(argv[2], nullptr, 10);
    bool as_uid = false;
    for (int i = 3; i < argc; i++) {
        if (strcmp(argv[i], "--as") == 0) as_uid = true;
    }
    if (as_uid) {
        if (setgid((gid_t)uid) != 0 || setuid((uid_t)uid) != 0) {
            fprintf(stderr, "setuid(%lld): %s\n", (long long)uid, strerror(errno));
            return 1;
        }
    }
    auto svc = open_service();
    if (!svc) {
        fprintf(stderr, "keystore2 service not found\n");
        return 1;
    }
    if (strcmp(argv[1], "list") == 0) return do_list(*svc, uid);
    if (strcmp(argv[1], "dump") == 0 && argc >= 4) return do_dump(*svc, uid, argv[3]);
    if (strcmp(argv[1], "show") == 0 && argc >= 5) return do_show(*svc, uid, argv[3], argv[4]);
    if (strcmp(argv[1], "set") == 0 && argc >= 5) return do_set(*svc, uid, argv[3], argv[4]);
    fprintf(stderr, "unknown command\n");
    return 2;
}
