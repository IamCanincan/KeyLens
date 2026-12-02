// C ABI for the in-process software KeyMint.
//
// The C++ local IKeyMintDevice converts AIDL objects to flat KlParam values and
// copies every callback result immediately, so no Rust-owned memory crosses the
// boundary.

use std::cell::Cell;
use std::os::raw::c_void;
use std::sync::Mutex;

use kmr_ta::KeyMintTa;
use kmr_wire::cbor::value::{Integer, Value};
use kmr_wire::keymint::{
    BootInfo, DateTime, HardwareAuthToken, HardwareAuthenticatorType, KeyCharacteristics,
    KeyCreationResult, KeyFormat, KeyParam, KeyPurpose, SecurityLevel,
};
use kmr_wire::secureclock::{TimeStampToken, Timestamp};
use kmr_wire::types::{
    AbortRequest, AddRngEntropyRequest, BeginRequest, DeleteKeyRequest, FinishRequest,
    GenerateKeyRequest, GetKeyCharacteristicsRequest, ImportKeyRequest,
    SetAdditionalAttestationInfoRequest, UpdateAadRequest, UpdateRequest, UpgradeKeyRequest,
};
use kmr_wire::AsCborValue;

use crate::build_ta_parts;
use kmr_ta::HalInfo;

// Per-install keyblob magic, derived from the seed and set by kl_km_new.
static BLOB_MAGIC: Mutex<Vec<u8>> = Mutex::new(Vec::new());

fn magic() -> Vec<u8> {
    BLOB_MAGIC.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

pub const KL_OK: i32 = 0;
pub const KL_ERR_NOT_OURS: i32 = 1;
pub const KL_ERR_PARAM: i32 = 2;
pub const KL_ERR_TA: i32 = 3;
pub const KL_ERR_CBOR: i32 = 4;
pub const KL_ERR_INTERNAL: i32 = 5;

#[repr(C)]
pub struct KlParam {
    pub tag: i32,
    /// 0 = flag (bool true), 1 = int, 2 = long/date, 3 = bytes.
    pub kind: i32,
    pub ival: i64,
    pub bytes: *const u8,
    pub len: usize,
}

pub type KlParamFn =
    extern "C" fn(ctx: *mut c_void, security_level: i32, p: *const KlParam);
pub type KlBytesFn = extern "C" fn(ctx: *mut c_void, bytes: *const u8, len: usize);
pub type KlBeginFn =
    extern "C" fn(ctx: *mut c_void, op_handle: i64, challenge: i64);

/// AIDL `HardwareAuthToken` 的扁平化形式；调用方传空指针表示没有令牌。
#[repr(C)]
pub struct KlAuthToken {
    pub challenge: i64,
    pub user_id: i64,
    pub authenticator_id: i64,
    pub authenticator_type: i32,
    pub timestamp_ms: i64,
    pub mac: *const u8,
    pub mac_len: usize,
}

/// AIDL `TimeStampToken` 的扁平化形式。
#[repr(C)]
pub struct KlTimeStampToken {
    pub challenge: i64,
    pub timestamp_ms: i64,
    pub mac: *const u8,
    pub mac_len: usize,
}

struct KlTa {
    ta: KeyMintTa,
    not_after_ms: i64,
    attest_version: i32,
    attest_ids: i32,
    // 出证时按调用者 uid 改写的两个结构；`set_patch_levels` 只动副本，再推回 TA。
    hal: HalInfo,
    boot: BootInfo,
}

static TA_LOCK: Mutex<()> = Mutex::new(());

thread_local! {
    // KeyMint error code of the last TA call on this thread (0 = none).
    static LAST_TA_ERROR: Cell<i32> = const { Cell::new(0) };
}

fn set_last_error(code: i32) {
    LAST_TA_ERROR.with(|slot| slot.set(code));
}

#[no_mangle]
pub extern "C" fn kl_km_last_error() -> i32 {
    LAST_TA_ERROR.with(|slot| slot.get())
}

/// 设置 authToken 校验策略：0 = strict（默认，校验设备 HMAC），非 0 = relaxed（跳过 MAC，
/// 其余检查照旧）。进程内全局，注入时由 `native/keymint_local.cpp` 按 `auth-token.mode` 调用。
#[no_mangle]
pub extern "C" fn kl_km_set_auth_token_relaxed(relaxed: i32) -> i32 {
    kmr_ta::auth_policy::set_relaxed(relaxed != 0);
    0
}

/// 读回当前 authToken 校验策略：0 = strict，1 = relaxed。
#[no_mangle]
pub extern "C" fn kl_km_auth_token_relaxed() -> i32 {
    i32::from(kmr_ta::auth_policy::relaxed())
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    TA_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

unsafe fn slice<'a>(ptr: *const u8, len: usize) -> Option<&'a [u8]> {
    if ptr.is_null() {
        if len == 0 {
            Some(&[])
        } else {
            None
        }
    } else {
        Some(std::slice::from_raw_parts(ptr, len))
    }
}

unsafe fn auth_token<'a>(p: *const KlAuthToken) -> Option<HardwareAuthToken> {
    if p.is_null() {
        return None;
    }
    let t = &*p;
    let mac = slice(t.mac, t.mac_len).unwrap_or(&[]).to_vec();
    Some(HardwareAuthToken {
        challenge: t.challenge,
        user_id: t.user_id,
        authenticator_id: t.authenticator_id,
        authenticator_type: HardwareAuthenticatorType::try_from(t.authenticator_type).ok()?,
        timestamp: Timestamp { milliseconds: t.timestamp_ms },
        mac,
    })
}

unsafe fn ts_token<'a>(p: *const KlTimeStampToken) -> Option<TimeStampToken> {
    if p.is_null() {
        return None;
    }
    let t = &*p;
    let mac = slice(t.mac, t.mac_len).unwrap_or(&[]).to_vec();
    Some(TimeStampToken {
        challenge: t.challenge,
        timestamp: Timestamp { milliseconds: t.timestamp_ms },
        mac,
    })
}

fn param_from_ffi(p: &KlParam) -> Result<KeyParam, String> {
    let raw = match p.kind {
        0 => Value::Bool(true),
        3 => {
            let b = unsafe { slice(p.bytes, p.len) }.ok_or("null param bytes")?;
            Value::Bytes(b.to_vec())
        }
        1 | 2 => Value::Integer(Integer::from(p.ival)),
        k => return Err(format!("bad param kind {k}")),
    };
    let array = Value::Array(vec![
        Value::Integer(Integer::from(p.tag as i64)),
        raw,
    ]);
    KeyParam::from_cbor_value(array).map_err(|e| format!("param tag={} cbor: {e:?}", p.tag))
}

fn params_from_ffi(ptr: *const KlParam, n: usize) -> Result<Vec<KeyParam>, String> {
    if n == 0 {
        return Ok(Vec::new());
    }
    let ps = unsafe { std::slice::from_raw_parts(ptr, n) };
    ps.iter().map(param_from_ffi).collect()
}

fn emit_param(cb: Option<KlParamFn>, ctx: *mut c_void, level: i32, p: &KeyParam) {
    let Some(cb) = cb else { return };
    let tag = p.tag() as i32;
    let value = match p.clone().to_cbor_value() {
        Ok(v) => v,
        Err(_) => {
            let raw = KlParam { tag, kind: 1, ival: 0, bytes: std::ptr::null(), len: 0 };
            cb(ctx, level, &raw);
            return;
        }
    };
    match value {
        Value::Integer(i) => {
            let raw = KlParam {
                tag,
                kind: 2,
                ival: i128::from(i) as i64,
                bytes: std::ptr::null(),
                len: 0,
            };
            cb(ctx, level, &raw);
        }
        Value::Bytes(b) => {
            let raw = KlParam {
                tag,
                kind: 3,
                ival: 0,
                bytes: b.as_ptr(),
                len: b.len(),
            };
            cb(ctx, level, &raw);
        }
        Value::Bool(b) => {
            let raw = KlParam {
                tag,
                kind: 0,
                ival: if b { 1 } else { 0 },
                bytes: std::ptr::null(),
                len: 0,
            };
            cb(ctx, level, &raw);
        }
        Value::Null => {
            let raw = KlParam { tag, kind: 0, ival: 1, bytes: std::ptr::null(), len: 0 };
            cb(ctx, level, &raw);
        }
        _ => {}
    }
}

fn emit_characteristics(
    chars: &[KeyCharacteristics],
    cb: Option<KlParamFn>,
    ctx: *mut c_void,
) {
    for c in chars {
        let level = c.security_level as i32;
        for p in &c.authorizations {
            emit_param(cb, ctx, level, p);
        }
    }
}

pub(crate) fn process(ta: &mut KeyMintTa, req: kmr_wire::PerformOpReq) -> Result<kmr_wire::PerformOpRsp, String> {
    let req_data = req.into_vec().map_err(|e| format!("request cbor: {e:?}"))?;
    let rsp_data = ta.process(&req_data);
    let env = kmr_wire::types::PerformOpResponse::from_slice(&rsp_data)
        .map_err(|e| format!("response cbor: {e:?}"))?;
    if env.error_code != 0 {
        set_last_error(env.error_code);
        return Err(format!("ta error code {}", env.error_code));
    }
    set_last_error(0);
    env.rsp.ok_or_else(|| "ta returned no response".to_string())
}

fn emit_creation(
    ret: KeyCreationResult,
    keyblob_cb: Option<KlBytesFn>,
    cert_cb: Option<KlBytesFn>,
    param_cb: Option<KlParamFn>,
    ctx: *mut c_void,
) {
    let marker = magic();
    let mut blob = Vec::with_capacity(marker.len() + ret.key_blob.len());
    blob.extend_from_slice(&marker);
    blob.extend_from_slice(&ret.key_blob);
    if let Some(cb) = keyblob_cb {
        cb(ctx, blob.as_ptr(), blob.len());
    }
    if let Some(cb) = cert_cb {
        for cert in &ret.certificate_chain {
            cb(ctx, cert.encoded_certificate.as_ptr(), cert.encoded_certificate.len());
        }
    }
    emit_characteristics(&ret.key_characteristics, param_cb, ctx);
}

fn strip_marker(blob: &[u8]) -> Option<&[u8]> {
    let marker = magic();
    if marker.is_empty() {
        return None;
    }
    blob.strip_prefix(marker.as_slice())
}

fn clamp_cert_params(params: &mut Vec<KeyParam>, keybox_not_after: i64) {
    let now = crate::now_ms();
    let max_after = if keybox_not_after > now + 3_600_000 {
        keybox_not_after - 3_600_000
    } else {
        now + 3_600_000
    };
    let min_before = now - 86_400_000;
    let mut has_after = false;
    let mut has_before = false;
    for p in params.iter_mut() {
        match p {
            KeyParam::CertificateNotAfter(dt) => {
                has_after = true;
                if dt.ms_since_epoch == 0 || dt.ms_since_epoch > max_after {
                    dt.ms_since_epoch = max_after;
                }
            }
            KeyParam::CertificateNotBefore(dt) => {
                has_before = true;
                if dt.ms_since_epoch == 0 || dt.ms_since_epoch < min_before {
                    dt.ms_since_epoch = min_before;
                }
            }
            _ => {}
        }
    }
    if !has_after {
        params.push(KeyParam::CertificateNotAfter(DateTime { ms_since_epoch: max_after }));
    }
    if !has_before {
        params.push(KeyParam::CertificateNotBefore(DateTime { ms_since_epoch: min_before }));
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_new(keybox: *const u8, len: usize) -> *mut c_void {
    let Some(bytes) = slice(keybox, len) else { return std::ptr::null_mut() };
    let Ok(xml) = std::str::from_utf8(bytes) else { return std::ptr::null_mut() };
    let _g = lock();
    match build_ta_parts(xml) {
        Ok((ta, hal, boot, not_after_ms, marker, attest_version, attest_ids)) => {
            *BLOB_MAGIC.lock().unwrap_or_else(|e| e.into_inner()) = marker.to_vec();
            Box::into_raw(Box::new(KlTa {
                ta,
                not_after_ms,
                attest_version,
                attest_ids,
                hal,
                boot,
            })) as *mut c_void
        }
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_reload(handle: *mut c_void, keybox: *const u8, len: usize) -> i32 {
    if handle.is_null() {
        return 1;
    }
    let Some(bytes) = slice(keybox, len) else { return 1 };
    let Ok(xml) = std::str::from_utf8(bytes) else { return 1 };
    let _g = lock();
    match build_ta_parts(xml) {
        Ok((ta, hal, boot, not_after_ms, marker, attest_version, attest_ids)) => {
            *BLOB_MAGIC.lock().unwrap_or_else(|e| e.into_inner()) = marker.to_vec();
            let state = &mut *(handle as *mut KlTa);
            state.ta = ta;
            state.hal = hal;
            state.boot = boot;
            state.not_after_ms = not_after_ms;
            state.attest_version = attest_version;
            state.attest_ids = attest_ids;
            0
        }
        Err(_) => 1,
    }
}

/// 按调用者 uid 设置出证时的补丁级别。`os_version` 为 0 表示不改 OS 版本；
/// 三个补丁级别按 0 = 不改、非 0 = 覆盖处理，返回 0 成功。
#[no_mangle]
pub unsafe extern "C" fn kl_km_set_patch_levels(
    handle: *mut c_void,
    os_version: u32,
    os_patch: u32,
    vendor_patch: u32,
    boot_patch: u32,
) -> i32 {
    if handle.is_null() {
        return 1;
    }
    let state = &mut *(handle as *mut KlTa);
    let mut hal = state.hal;
    if os_version != 0 {
        hal.os_version = os_version;
    }
    if os_patch != 0 {
        hal.os_patchlevel = os_patch;
    }
    if vendor_patch != 0 {
        hal.vendor_patchlevel = vendor_patch;
    }
    let mut boot = state.boot.clone();
    if boot_patch != 0 {
        boot.boot_patchlevel = boot_patch;
    }
    let _g = lock();
    state.hal = hal;
    state.boot = boot.clone();
    state.ta.set_hal_info(hal);
    match state.ta.set_boot_info(boot) {
        Ok(()) => 0,
        Err(_) => 1,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_mint_chain(
    handle: *mut c_void,
    spki: *const u8,
    spki_len: usize,
    challenge: *const u8,
    challenge_len: usize,
    alg: i32,
    out: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if handle.is_null() || out.is_null() || out_len.is_null() {
        return 1;
    }
    let Some(spki_bytes) = slice(spki, spki_len) else { return 1 };
    if spki_bytes.is_empty() {
        return 1;
    }
    let challenge_bytes = slice(challenge, challenge_len).unwrap_or(&[]);
    let state = &*(handle as *const KlTa);
    let _g = lock();
    match crate::mint_chain(&state.ta, spki_bytes, challenge_bytes, alg) {
        Ok(chain) => {
            let mut buf: Vec<u8> = Vec::new();
            for c in chain {
                buf.extend_from_slice(&c);
            }
            let mut boxed = buf.into_boxed_slice();
            *out_len = boxed.len();
            *out = boxed.as_mut_ptr();
            std::mem::forget(boxed);
            0
        }
        Err(_) => 1,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_free_bytes(p: *mut u8, len: usize) {
    if p.is_null() || len == 0 {
        return;
    }
    drop(Vec::from_raw_parts(p, len, len));
}


#[no_mangle]
pub unsafe extern "C" fn kl_km_free(handle: *mut c_void) {
    if handle.is_null() {
        return;
    }
    let _g = lock();
    drop(Box::from_raw(handle as *mut KlTa));
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_not_after(handle: *mut c_void) -> i64 {
    if handle.is_null() {
        return 0;
    }
    let _g = lock();
    (*(handle as *mut KlTa)).not_after_ms
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_attest_version(handle: *mut c_void) -> i32 {
    if handle.is_null() {
        return 0;
    }
    let _g = lock();
    (*(handle as *mut KlTa)).attest_version
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_attest_ids(handle: *mut c_void) -> i32 {
    if handle.is_null() {
        return 0;
    }
    let _g = lock();
    (*(handle as *mut KlTa)).attest_ids
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_is_ours(blob: *const u8, len: usize) -> bool {
    match slice(blob, len) {
        Some(b) => strip_marker(b).is_some(),
        None => false,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_generate_key(
    handle: *mut c_void,
    params: *const KlParam,
    n: usize,
    keyblob_cb: Option<KlBytesFn>,
    cert_cb: Option<KlBytesFn>,
    param_cb: Option<KlParamFn>,
    ctx: *mut c_void,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let mut ps = match params_from_ffi(params, n) {
        Ok(v) => v,
        Err(_) => return KL_ERR_PARAM,
    };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa));
    clamp_cert_params(&mut ps, ta.not_after_ms);
    let ta = &mut ta.ta;
    let req = kmr_wire::PerformOpReq::DeviceGenerateKey(GenerateKeyRequest {
        key_params: ps,
        attestation_key: None,
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::DeviceGenerateKey(r)) => {
            emit_creation(r.ret, keyblob_cb, cert_cb, param_cb, ctx);
            KL_OK
        }
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_last_error_text(buf: *mut u8, cap: usize) -> usize {
    let text = kmr_ta::kl_err_text().as_bytes();
    let n = core::cmp::min(text.len(), cap);
    if !buf.is_null() && n > 0 {
        core::ptr::copy_nonoverlapping(text.as_ptr(), buf, n);
    }
    n
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_set_additional_attestation_info(
    handle: *mut c_void,
    params: *const KlParam,
    n: usize,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let ps = match params_from_ffi(params, n) {
        Ok(v) => v,
        Err(_) => return KL_ERR_PARAM,
    };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa));
    let req = kmr_wire::PerformOpReq::SetAdditionalAttestationInfo(
        SetAdditionalAttestationInfoRequest { info: ps },
    );
    match process(&mut ta.ta, req) {
        Ok(kmr_wire::PerformOpRsp::SetAdditionalAttestationInfo(_)) => KL_OK,
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_import_key(
    handle: *mut c_void,
    params: *const KlParam,
    n: usize,
    format: i32,
    key_data: *const u8,
    key_len: usize,
    keyblob_cb: Option<KlBytesFn>,
    cert_cb: Option<KlBytesFn>,
    param_cb: Option<KlParamFn>,
    ctx: *mut c_void,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let mut ps = match params_from_ffi(params, n) {
        Ok(v) => v,
        Err(_) => return KL_ERR_PARAM,
    };
    let Some(format) = KeyFormat::try_from(format).ok() else { return KL_ERR_PARAM };
    let Some(data) = slice(key_data, key_len) else { return KL_ERR_PARAM };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa));
    clamp_cert_params(&mut ps, ta.not_after_ms);
    let ta = &mut ta.ta;
    let req = kmr_wire::PerformOpReq::DeviceImportKey(ImportKeyRequest {
        key_params: ps,
        key_format: format,
        key_data: data.to_vec(),
        attestation_key: None,
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::DeviceImportKey(r)) => {
            emit_creation(r.ret, keyblob_cb, cert_cb, param_cb, ctx);
            KL_OK
        }
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_begin(
    handle: *mut c_void,
    purpose: i32,
    key_blob: *const u8,
    key_len: usize,
    params: *const KlParam,
    n: usize,
    token: *const KlAuthToken,
    begin_cb: Option<KlBeginFn>,
    param_cb: Option<KlParamFn>,
    ctx: *mut c_void,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let Some(blob) = slice(key_blob, key_len) else { return KL_ERR_PARAM };
    let Some(blob) = strip_marker(blob) else { return KL_ERR_NOT_OURS };
    let Some(purpose) = KeyPurpose::try_from(purpose).ok() else { return KL_ERR_PARAM };
    let ps = match params_from_ffi(params, n) {
        Ok(v) => v,
        Err(_) => return KL_ERR_PARAM,
    };
    let token = auth_token(token);
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let req = kmr_wire::PerformOpReq::DeviceBegin(BeginRequest {
        purpose,
        key_blob: blob.to_vec(),
        params: ps,
        auth_token: token,
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::DeviceBegin(r)) => {
            if let Some(cb) = begin_cb {
                cb(ctx, r.ret.op_handle, r.ret.challenge);
            }
            for p in &r.ret.params {
                emit_param(param_cb, ctx, SecurityLevel::TrustedEnvironment as i32, p);
            }
            KL_OK
        }
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_update_aad(
    handle: *mut c_void,
    op_handle: i64,
    aad: *const u8,
    aad_len: usize,
    token: *const KlAuthToken,
    ts: *const KlTimeStampToken,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let Some(aad) = slice(aad, aad_len) else { return KL_ERR_PARAM };
    let auth_token = auth_token(token);
    let ts_token = ts_token(ts);
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let req = kmr_wire::PerformOpReq::OperationUpdateAad(UpdateAadRequest {
        op_handle,
        input: aad.to_vec(),
        auth_token,
        timestamp_token: ts_token,
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::OperationUpdateAad(_)) => KL_OK,
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_update(
    handle: *mut c_void,
    op_handle: i64,
    input: *const u8,
    input_len: usize,
    token: *const KlAuthToken,
    ts: *const KlTimeStampToken,
    out_cb: Option<KlBytesFn>,
    ctx: *mut c_void,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let Some(input) = slice(input, input_len) else { return KL_ERR_PARAM };
    let auth_token = auth_token(token);
    let ts_token = ts_token(ts);
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let req = kmr_wire::PerformOpReq::OperationUpdate(UpdateRequest {
        op_handle,
        input: input.to_vec(),
        auth_token,
        timestamp_token: ts_token,
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::OperationUpdate(r)) => {
            if let Some(cb) = out_cb {
                cb(ctx, r.ret.as_ptr(), r.ret.len());
            }
            KL_OK
        }
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_finish(
    handle: *mut c_void,
    op_handle: i64,
    input: *const u8,
    input_len: usize,
    signature: *const u8,
    sig_len: usize,
    token: *const KlAuthToken,
    ts: *const KlTimeStampToken,
    confirmation: *const u8,
    confirmation_len: usize,
    out_cb: Option<KlBytesFn>,
    ctx: *mut c_void,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let input = if input.is_null() && input_len == 0 {
        None
    } else {
        match slice(input, input_len) {
            Some(v) => Some(v.to_vec()),
            None => return KL_ERR_PARAM,
        }
    };
    let signature = if signature.is_null() && sig_len == 0 {
        None
    } else {
        match slice(signature, sig_len) {
            Some(v) => Some(v.to_vec()),
            None => return KL_ERR_PARAM,
        }
    };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let auth_token = auth_token(token);
    let ts_token = ts_token(ts);
    let confirmation = if confirmation.is_null() && confirmation_len == 0 {
        None
    } else {
        match slice(confirmation, confirmation_len) {
            Some(v) => Some(v.to_vec()),
            None => return KL_ERR_PARAM,
        }
    };
    let req = kmr_wire::PerformOpReq::OperationFinish(FinishRequest {
        op_handle,
        input,
        signature,
        auth_token,
        timestamp_token: ts_token,
        confirmation_token: confirmation,
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::OperationFinish(r)) => {
            if let Some(cb) = out_cb {
                cb(ctx, r.ret.as_ptr(), r.ret.len());
            }
            KL_OK
        }
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_abort(handle: *mut c_void, op_handle: i64) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    match process(ta, kmr_wire::PerformOpReq::OperationAbort(AbortRequest { op_handle })) {
        Ok(_) => KL_OK,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_delete_key(
    handle: *mut c_void,
    key_blob: *const u8,
    key_len: usize,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let Some(blob) = slice(key_blob, key_len) else { return KL_ERR_PARAM };
    let Some(blob) = strip_marker(blob) else { return KL_ERR_NOT_OURS };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let req = kmr_wire::PerformOpReq::DeviceDeleteKey(DeleteKeyRequest {
        key_blob: blob.to_vec(),
    });
    match process(ta, req) {
        Ok(_) => KL_OK,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_get_key_characteristics(
    handle: *mut c_void,
    key_blob: *const u8,
    key_len: usize,
    app_id: *const u8,
    app_id_len: usize,
    app_data: *const u8,
    app_data_len: usize,
    param_cb: Option<KlParamFn>,
    ctx: *mut c_void,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let Some(blob) = slice(key_blob, key_len) else { return KL_ERR_PARAM };
    let Some(blob) = strip_marker(blob) else { return KL_ERR_NOT_OURS };
    let Some(app_id) = slice(app_id, app_id_len) else { return KL_ERR_PARAM };
    let Some(app_data) = slice(app_data, app_data_len) else { return KL_ERR_PARAM };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let req = kmr_wire::PerformOpReq::DeviceGetKeyCharacteristics(GetKeyCharacteristicsRequest {
        key_blob: blob.to_vec(),
        app_id: app_id.to_vec(),
        app_data: app_data.to_vec(),
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::DeviceGetKeyCharacteristics(r)) => {
            emit_characteristics(&r.ret, param_cb, ctx);
            KL_OK
        }
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_upgrade_key(
    handle: *mut c_void,
    key_blob: *const u8,
    key_len: usize,
    params: *const KlParam,
    n: usize,
    out_cb: Option<KlBytesFn>,
    ctx: *mut c_void,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let Some(blob) = slice(key_blob, key_len) else { return KL_ERR_PARAM };
    let Some(blob) = strip_marker(blob) else { return KL_ERR_NOT_OURS };
    let ps = match params_from_ffi(params, n) {
        Ok(v) => v,
        Err(_) => return KL_ERR_PARAM,
    };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let req = kmr_wire::PerformOpReq::DeviceUpgradeKey(UpgradeKeyRequest {
        key_blob_to_upgrade: blob.to_vec(),
        upgrade_params: ps,
    });
    match process(ta, req) {
        Ok(kmr_wire::PerformOpRsp::DeviceUpgradeKey(r)) => {
            if let Some(cb) = out_cb {
                let marker = magic();
                let mut blob = Vec::with_capacity(marker.len() + r.ret.len());
                blob.extend_from_slice(&marker);
                blob.extend_from_slice(&r.ret);
                cb(ctx, blob.as_ptr(), blob.len());
            }
            KL_OK
        }
        Ok(_) => KL_ERR_INTERNAL,
        Err(_) => KL_ERR_TA,
    }
}

#[no_mangle]
pub unsafe extern "C" fn kl_km_add_rng_entropy(
    handle: *mut c_void,
    data: *const u8,
    len: usize,
) -> i32 {
    if handle.is_null() {
        return KL_ERR_INTERNAL;
    }
    let Some(data) = slice(data, len) else { return KL_ERR_PARAM };
    let _g = lock();
    let ta = &mut (*(handle as *mut KlTa)).ta;
    let req = kmr_wire::PerformOpReq::DeviceAddRngEntropy(AddRngEntropyRequest {
        data: data.to_vec(),
    });
    match process(ta, req) {
        Ok(_) => KL_OK,
        Err(_) => KL_ERR_TA,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(mac: &[u8]) -> KlAuthToken {
        KlAuthToken {
            challenge: 7,
            user_id: 42,
            authenticator_id: 9,
            authenticator_type: 1, // HardwareAuthenticatorType::Password
            timestamp_ms: 1_700_000_000_000,
            mac: mac.as_ptr(),
            mac_len: mac.len(),
        }
    }

    #[test]
    fn auth_token_fields_cross_the_abi() {
        let mac = [0xaa, 0xbb, 0xcc];
        let raw = token(&mac);
        let t = unsafe { auth_token(&raw) }.expect("token 非空");
        assert_eq!(t.challenge, 7);
        assert_eq!(t.user_id, 42);
        assert_eq!(t.authenticator_id, 9);
        assert_eq!(t.authenticator_type, HardwareAuthenticatorType::Password);
        assert_eq!(t.timestamp.milliseconds, 1_700_000_000_000);
        assert_eq!(t.mac, mac);
    }

    #[test]
    fn null_tokens_mean_none() {
        assert!(unsafe { auth_token(std::ptr::null()) }.is_none());
        assert!(unsafe { ts_token(std::ptr::null()) }.is_none());
    }

    #[test]
    fn timestamp_token_fields_cross_the_abi() {
        let mac = [1u8, 2, 3, 4];
        let raw = KlTimeStampToken {
            challenge: -3,
            timestamp_ms: 1_700_000_000_123,
            mac: mac.as_ptr(),
            mac_len: mac.len(),
        };
        let t = unsafe { ts_token(&raw) }.expect("token 非空");
        assert_eq!(t.challenge, -3);
        assert_eq!(t.timestamp.milliseconds, 1_700_000_000_123);
        assert_eq!(t.mac, mac);
    }

    #[test]
    fn auth_token_policy_round_trips_through_the_abi() {
        assert_eq!(kl_km_set_auth_token_relaxed(1), 0);
        assert_eq!(kl_km_auth_token_relaxed(), 1);
        assert_eq!(kl_km_set_auth_token_relaxed(0), 0);
        assert_eq!(kl_km_auth_token_relaxed(), 0);
    }

    #[test]
    fn patch_levels_reject_a_null_handle() {
        assert_eq!(unsafe { kl_km_set_patch_levels(std::ptr::null_mut(), 1, 2, 3, 4) }, 1);
    }
}
