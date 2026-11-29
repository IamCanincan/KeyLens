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

int main(int argc, char** argv) {
    if (argc < 3) {
        fprintf(stderr, "usage: %s list <uid> | dump <uid> <alias>\n", argv[0]);
        return 2;
    }
    auto svc = open_service();
    if (!svc) {
        fprintf(stderr, "keystore2 service not found\n");
        return 1;
    }
    int64_t uid = strtoll(argv[2], nullptr, 10);
    if (strcmp(argv[1], "list") == 0) return do_list(*svc, uid);
    if (strcmp(argv[1], "dump") == 0 && argc >= 4) return do_dump(*svc, uid, argv[3]);
    fprintf(stderr, "unknown command\n");
    return 2;
}
