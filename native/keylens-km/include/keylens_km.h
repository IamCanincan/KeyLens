#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct KlParam {
  int32_t tag;
  /* 0 = flag (bool true), 1 = int, 2 = long/date, 3 = bytes */
  int32_t kind;
  int64_t ival;
  const uint8_t* bytes;
  size_t len;
} KlParam;

typedef void (*KlParamFn)(void* ctx, int32_t security_level, const KlParam* p);
typedef void (*KlBytesFn)(void* ctx, const uint8_t* bytes, size_t len);
typedef void (*KlBeginFn)(void* ctx, int64_t op_handle, int64_t challenge);

/* 认证令牌（AIDL HardwareAuthToken 的扁平化）。指针为空即「没有令牌」。 */
typedef struct KlAuthToken {
  int64_t challenge;
  int64_t user_id;
  int64_t authenticator_id;
  int32_t authenticator_type; /* HardwareAuthenticatorType */
  int64_t timestamp_ms;
  const uint8_t* mac;
  size_t mac_len;
} KlAuthToken;

/* 时间戳令牌（AIDL TimeStampToken 的扁平化）。 */
typedef struct KlTimeStampToken {
  int64_t challenge;
  int64_t timestamp_ms;
  const uint8_t* mac;
  size_t mac_len;
} KlTimeStampToken;

void* kl_km_new(const uint8_t* keybox, size_t len);
int kl_km_reload(void* handle, const uint8_t* keybox, size_t len);
void kl_km_free(void* handle);
/* 用当前 keybox 的叶私钥给外部公钥（SPKI DER）签一条新链。
   成功时 *out 指向 leaf-first DER 拼接缓冲（可直接作为 keystore2 的
   certificateChain），*out_len 为总长，用 kl_km_free_bytes 释放。
   alg: 0 = EC P-256，其它 = RSA。 */
int kl_km_mint_chain(void* handle, const uint8_t* spki, size_t spki_len,
                     const uint8_t* challenge, size_t challenge_len, int32_t alg,
                     uint8_t** out, size_t* out_len);
void kl_km_free_bytes(uint8_t* p, size_t len);
int kl_km_last_error(void);
/* authToken 校验策略：0 = strict（校验设备 HMAC，默认），非 0 = relaxed（跳过 MAC，
   认证类型 / user id / 时间窗 / challenge 仍然校验）。进程内全局。 */
int kl_km_set_auth_token_relaxed(int relaxed);
int kl_km_auth_token_relaxed(void);
int64_t kl_km_not_after(void* handle);
int32_t kl_km_attest_version(void* handle);
int32_t kl_km_attest_ids(void* handle);
int kl_km_is_ours(const uint8_t* blob, size_t len);

int kl_km_generate_key(void* handle, const KlParam* params, size_t n,
                       KlBytesFn keyblob_cb, KlBytesFn cert_cb,
                       KlParamFn param_cb, void* ctx);
int kl_km_import_key(void* handle, const KlParam* params, size_t n, int32_t format,
                     const uint8_t* key_data, size_t key_len,
                     KlBytesFn keyblob_cb, KlBytesFn cert_cb,
                     KlParamFn param_cb, void* ctx);
int kl_km_begin(void* handle, int32_t purpose, const uint8_t* key_blob, size_t key_len,
                const KlParam* params, size_t n, const KlAuthToken* auth_token,
                KlBeginFn begin_cb, KlParamFn param_cb, void* ctx);
int kl_km_update_aad(void* handle, int64_t op_handle, const uint8_t* aad, size_t aad_len,
                     const KlAuthToken* auth_token, const KlTimeStampToken* ts_token);
int kl_km_update(void* handle, int64_t op_handle, const uint8_t* input, size_t input_len,
                 const KlAuthToken* auth_token, const KlTimeStampToken* ts_token,
                 KlBytesFn out_cb, void* ctx);
int kl_km_finish(void* handle, int64_t op_handle, const uint8_t* input, size_t input_len,
                 const uint8_t* signature, size_t sig_len,
                 const KlAuthToken* auth_token, const KlTimeStampToken* ts_token,
                 const uint8_t* confirmation, size_t confirmation_len,
                 KlBytesFn out_cb, void* ctx);
int kl_km_abort(void* handle, int64_t op_handle);
int kl_km_delete_key(void* handle, const uint8_t* key_blob, size_t key_len);
int kl_km_get_key_characteristics(void* handle, const uint8_t* key_blob, size_t key_len,
                                  const uint8_t* app_id, size_t app_id_len,
                                  const uint8_t* app_data, size_t app_data_len,
                                  KlParamFn param_cb, void* ctx);
int kl_km_upgrade_key(void* handle, const uint8_t* key_blob, size_t key_len,
                      const KlParam* params, size_t n, KlBytesFn out_cb, void* ctx);
int kl_km_add_rng_entropy(void* handle, const uint8_t* data, size_t len);
/* 存下框架下发的补充证词信息（目前只有 MODULE_HASH），返回 0 表示已存进软件 TA。 */
int kl_km_set_additional_attestation_info(void* handle, const KlParam* params, size_t n);
/* 按调用者 uid 改写下一次出证的补丁级别；参数为 0 表示该项不改。返回 0 成功。 */
int kl_km_set_patch_levels(void* handle, uint32_t os_version, uint32_t os_patch,
                           uint32_t vendor_patch, uint32_t boot_patch);
/* Copy the human-readable text of the TA's most recent error into buf (no NUL added);
 * returns the number of bytes written (truncated to cap). */
size_t kl_km_last_error_text(uint8_t* buf, size_t cap);

#ifdef __cplusplus
}
#endif
