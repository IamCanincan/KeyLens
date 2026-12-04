// Software KeyMint wrapper for KeyLens.
//
// The reference KeyMint TA (kmr-ta) runs in this process, backed by the
// platform's BoringSSL, and signs attestation chains with a keybox.  Every
// install gets a random seed; the keyblob KEK/KAK, attestation boot values and
// keyblob magic are derived from it, so no secret is shared between devices.

#![allow(dead_code)]

pub mod capi;

use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use kmr_common::crypto;
use kmr_common::crypto::ec::{Key as EcKey, NistKey};
use kmr_ta::device::{
    BootloaderDone, Implementation as DeviceImplementation, RetrieveAttestationIds,
    RetrieveCertSigningInfo, RetrieveKeyMaterial, RetrieveRpcArtifacts, SigningKeyType,
    TrustedPresenceUnsupported,
};
use kmr_ta::{HalInfo, HardwareInfo, KeyMintTa, RpcInfo, RpcInfoV3};
use kmr_wire::keymint::{
    Algorithm, BootInfo, Certificate, DateTime, Digest, EcCurve, KeyCreationResult, KeyParam,
    KeyPurpose, SecurityLevel, VerifiedBootState,
};
use kmr_wire::rpc::MINIMUM_SUPPORTED_KEYS_IN_CSR;
use kmr_wire::AttestationIdInfo;
use kmr_wire::AsCborValue;

pub use kmr_wire::keymint::EcCurve as PublicEcCurve;

const APP_ID_DER: &[u8] = &[
    48, 24, 49, 20, 48, 18, 4, 13, 65, 110, 100, 114, 111, 105, 100, 83, 121, 115, 116, 101,
    109, 2, 1, 1, 49, 0,
];
const SUBJECT_DER: &[u8] = &[
    48, 31, 49, 29, 48, 27, 6, 3, 85, 4, 3, 19, 20, 65, 110, 100, 114, 111, 105, 100, 32, 75,
    101, 121, 115, 116, 111, 114, 101, 32, 75, 101, 121,
];

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 16-byte positive DER INTEGER with no leading zero, matching real KeyMint
/// attestation serial numbers (AOSP's get_cert_serial default of 1 is not used).
fn random_serial() -> Vec<u8> {
    let mut serial = [0u8; 16];
    if openssl::rand::rand_bytes(&mut serial).is_err() {
        serial[8..].copy_from_slice(&now_ms().to_be_bytes());
    }
    // DER INTEGER must be positive with no leading zero byte.
    serial[0] &= 0x7f;
    if serial[0] == 0 {
        serial[0] = 1;
    }
    serial.to_vec()
}

const YEAR_MS: i64 = 365 * 86_400_000;

#[derive(Clone)]
pub struct Keybox {
    pub ec_key_der: Vec<u8>,
    pub chain: Vec<Vec<u8>>,
    pub not_after_ms: i64,
}

fn pem_to_der(text: &str) -> Result<Vec<u8>, String> {
    let mut body = String::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("-----") {
            continue;
        }
        body.push_str(line);
    }
    base64::engine::general_purpose::STANDARD
        .decode(body)
        .map_err(|e| format!("base64: {e}"))
}

pub fn parse_keybox(xml: &str) -> Result<Keybox, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| format!("keybox xml: {e}"))?;
    let key = doc
        .descendants()
        .find(|n| n.has_tag_name("Key") && n.attribute("algorithm") == Some("ecdsa"))
        .ok_or_else(|| "keybox: no ecdsa <Key>".to_string())?;

    let key_text = key
        .children()
        .find(|n| n.has_tag_name("PrivateKey"))
        .and_then(|n| n.text())
        .ok_or_else(|| "keybox: no PrivateKey".to_string())?;
    let ec_key_der = pem_to_der(key_text)?;

    let chain_node = key
        .children()
        .find(|n| n.has_tag_name("CertificateChain"))
        .ok_or_else(|| "keybox: no CertificateChain".to_string())?;
    let mut chain = Vec::new();
    for c in chain_node.children().filter(|n| n.has_tag_name("Certificate")) {
        let text = c.text().ok_or_else(|| "keybox: empty Certificate".to_string())?;
        chain.push(pem_to_der(text)?);
    }
    if chain.is_empty() {
        return Err("keybox: empty certificate chain".to_string());
    }

    let leaf = openssl::x509::X509::from_der(&chain[0])
        .map_err(|e| format!("keybox leaf parse: {e}"))?;
    let now = openssl::asn1::Asn1Time::days_from_now(0)
        .map_err(|e| format!("asn1 now: {e}"))?;
    let diff = now
        .diff(leaf.not_after())
        .map_err(|e| format!("asn1 diff: {e}"))?;
    let mut not_after_ms = now_ms() + (diff.days as i64 * 86_400 + diff.secs as i64) * 1000;
    if not_after_ms <= now_ms() {
        not_after_ms = now_ms() + 3_600_000;
    }
    Ok(Keybox { ec_key_der, chain, not_after_ms })
}

struct FixedKeyMaterial {
    kek: Vec<u8>,
    kak: Vec<u8>,
}

impl RetrieveKeyMaterial for FixedKeyMaterial {
    fn root_kek(&self, _context: &[u8]) -> Result<crypto::OpaqueOr<crypto::hmac::Key>, kmr_common::Error> {
        Ok(crypto::hmac::Key::new(self.kek.clone()).into())
    }

    fn kak(&self) -> Result<crypto::OpaqueOr<crypto::aes::Key>, kmr_common::Error> {
        Ok(crypto::aes::Key::new(self.kak.clone())?.into())
    }
}

struct KeyboxSigner {
    keybox: Keybox,
}

impl RetrieveCertSigningInfo for KeyboxSigner {
    fn signing_key(&self, _key_type: SigningKeyType) -> Result<crypto::KeyMaterial, kmr_common::Error> {
        let key = EcKey::P256(NistKey(self.keybox.ec_key_der.clone()));
        Ok(crypto::KeyMaterial::Ec(
            EcCurve::P256,
            crypto::CurveType::Nist,
            key.into(),
        ))
    }

    fn cert_chain(&self, _key_type: SigningKeyType) -> Result<Vec<Certificate>, kmr_common::Error> {
        Ok(self
            .keybox
            .chain
            .iter()
            .map(|c| Certificate { encoded_certificate: c.clone() })
            .collect())
    }
}

struct NoRpc;

impl RetrieveRpcArtifacts for NoRpc {
    fn derive_bytes_from_hbk(
        &self,
        _hkdf: &dyn crypto::Hkdf,
        _context: &[u8],
        _output_len: usize,
    ) -> Result<Vec<u8>, kmr_common::Error> {
        Err(kmr_common::km_err!(Unimplemented, "NoRpc"))
    }

    fn get_dice_info(
        &self,
        _test_mode: kmr_wire::rpc::TestMode,
    ) -> Result<kmr_ta::device::DiceInfo, kmr_common::Error> {
        Err(kmr_common::km_err!(Unimplemented, "NoRpc"))
    }

    fn sign_data(
        &self,
        _ec: &dyn crypto::Ec,
        _data: &[u8],
        _rpc_v2: Option<kmr_ta::device::RpcV2Req>,
    ) -> Result<Vec<u8>, kmr_common::Error> {
        Err(kmr_common::km_err!(Unimplemented, "NoRpc"))
    }
}

struct WallClock;

impl crypto::MonotonicClock for WallClock {
    fn now(&self) -> crypto::MillisecondsSinceEpoch {
        crypto::MillisecondsSinceEpoch(now_ms())
    }
}

fn crypto_impls() -> crypto::Implementation {
    use kmr_crypto_boring::{
        aes::BoringAes, aes_cmac::BoringAesCmac, des::BoringDes, ec::BoringEc, eq::BoringEq,
        hmac::BoringHmac, rng::BoringRng, rsa::BoringRsa, sha256::BoringSha256,
    };
    crypto::Implementation {
        rng: Box::new(BoringRng),
        clock: Some(Box::new(WallClock)),
        compare: Box::new(BoringEq),
        aes: Box::new(BoringAes),
        des: Box::new(BoringDes),
        hmac: Box::new(BoringHmac),
        rsa: Box::<BoringRsa>::default(),
        ec: Box::<BoringEc>::default(),
        ckdf: Box::new(BoringAesCmac),
        hkdf: Box::new(BoringHmac),
        sha256: Box::new(BoringSha256),
        mldsa: Box::new(crypto::NoOpMlDsa),
    }
}

pub const SEED_PATH: &str = "/data/misc/keystore/.kl-seed";
pub const HAL_INFO_PATH: &str = "/data/misc/keystore/.kl-hal-info";
pub const ATTEST_IDS_PATH: &str = "/data/misc/keystore/.kl-attest-ids";
/// 由 core 从 keybox 叶证书的 attestation 扩展解出的 ROT（schema/paths.json 的 `rot`）。
pub const ROT_PATH: &str = "/data/misc/keystore/.kl-rot";

struct Rot {
    key: [u8; 32],
    hash: [u8; 32],
    locked: bool,
    state: VerifiedBootState,
}

fn from_hex32(text: &str) -> Option<[u8; 32]> {
    let text = text.trim();
    if text.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, chunk) in out.iter_mut().enumerate() {
        let hi = (text.as_bytes()[i * 2] as char).to_digit(16)?;
        let lo = (text.as_bytes()[i * 2 + 1] as char).to_digit(16)?;
        *chunk = (hi * 16 + lo) as u8;
    }
    Some(out)
}

/// 读 `.kl-rot`；字段不全或长度不对就当没有，调用方回落 seed 派生。
fn load_rot() -> Option<Rot> {
    let text = fs::read_to_string(ROT_PATH).ok()?;
    let mut key = None;
    let mut hash = None;
    let mut locked = true;
    let mut state = 0i32;
    for line in text.lines() {
        let Some((k, v)) = line.split_once('=') else { continue };
        match k.trim() {
            "vb_key" => key = from_hex32(v),
            "vb_hash" => hash = from_hex32(v),
            "device_locked" => locked = v.trim() != "0",
            "state" => state = v.trim().parse().unwrap_or(0),
            _ => {}
        }
    }
    let state = match state {
        1 => VerifiedBootState::SelfSigned,
        2 => VerifiedBootState::Unverified,
        3 => VerifiedBootState::Failed,
        _ => VerifiedBootState::Verified,
    };
    Some(Rot { key: key?, hash: hash?, locked, state })
}

fn load_seed() -> Result<Vec<u8>, String> {
    let data = fs::read(SEED_PATH).map_err(|e| format!("seed {SEED_PATH}: {e}"))?;
    if data.len() < 32 {
        return Err(format!("seed too short: {}", data.len()));
    }
    Ok(data[..32].to_vec())
}

/// sha256(seed || label); the module derives the boot properties the same way.
fn derive(seed: &[u8], label: &str) -> Vec<u8> {
    let mut input = Vec::with_capacity(seed.len() + label.len());
    input.extend_from_slice(seed);
    input.extend_from_slice(label.as_bytes());
    openssl::sha::sha256(&input).to_vec()
}

fn load_hal_info() -> (u32, u32, u32, u32, i32) {
    let mut values = (170000u32, 202611u32, 20261101u32, 20261101u32, 200i32);
    if let Ok(text) = fs::read_to_string(HAL_INFO_PATH) {
        for line in text.lines() {
            let Some((key, value)) = line.split_once('=') else { continue };
            let Ok(number) = value.trim().parse::<u32>() else { continue };
            match key.trim() {
                "os_version" => values.0 = number,
                "os_patch" => values.1 = number,
                "vendor_patch" => values.2 = number,
                "boot_patch" => values.3 = number,
                "attest_version" => {
                    if (100..=500).contains(&number) && number % 100 == 0 {
                        values.4 = number as i32;
                    }
                }
                _ => {}
            }
        }
    }
    values
}

/// Attestation IDs harvested by the module: identity-derived brand/product/device,
/// real serial/IMEI where the device exposes them. Missing fields stay empty.
fn load_attest_ids() -> Option<AttestationIdInfo> {
    let text = fs::read_to_string(ATTEST_IDS_PATH).ok()?;
    let mut ids = AttestationIdInfo::default();
    for line in text.lines() {
        let Some((key, value)) = line.split_once('=') else { continue };
        let value = value.trim().as_bytes().to_vec();
        if value.is_empty() {
            continue;
        }
        match key.trim() {
            "brand" => ids.brand = value,
            "device" => ids.device = value,
            "product" => ids.product = value,
            "serial" => ids.serial = value,
            "imei" => ids.imei = value,
            "imei2" => ids.imei2 = value,
            "meid" => ids.meid = value,
            "manufacturer" => ids.manufacturer = value,
            "model" => ids.model = value,
            _ => {}
        }
    }
    if ids == AttestationIdInfo::default() {
        None
    } else {
        Some(ids)
    }
}

struct FileAttestIds(AttestationIdInfo);

impl RetrieveAttestationIds for FileAttestIds {
    fn get(&self) -> Result<AttestationIdInfo, kmr_common::Error> {
        Ok(self.0.clone())
    }

    fn destroy_all(&mut self) -> Result<(), kmr_common::Error> {
        Ok(())
    }
}

/// Re-attest an existing public key (SPKI DER) with the current keybox.
///
/// Returns leaf-first DER certificates, or an error string for the C caller.
pub fn mint_chain(
    ta: &KeyMintTa,
    spki_der: &[u8],
    challenge: &[u8],
    alg: i32,
) -> Result<Vec<Vec<u8>>, String> {
    let now = now_ms();
    let not_before = DateTime { ms_since_epoch: now - 86_400_000 };
    let not_after = DateTime { ms_since_epoch: now + YEAR_MS };
    let params = if alg == 0 {
        vec![
            KeyParam::Algorithm(Algorithm::Ec),
            KeyParam::EcCurve(EcCurve::P256),
            KeyParam::Purpose(KeyPurpose::Sign),
            KeyParam::Digest(Digest::Sha256),
            KeyParam::CertificateNotBefore(not_before),
            KeyParam::CertificateNotAfter(not_after),
            KeyParam::CertificateSerial(random_serial()),
        ]
    } else {
        vec![
            KeyParam::Algorithm(Algorithm::Rsa),
            KeyParam::Purpose(KeyPurpose::Sign),
            KeyParam::Digest(Digest::Sha256),
            KeyParam::CertificateNotBefore(not_before),
            KeyParam::CertificateNotAfter(not_after),
            KeyParam::CertificateSerial(random_serial()),
        ]
    };
    let chain = ta
        .mint_chain(spki_der, &params, challenge, APP_ID_DER)
        .map_err(|e| format!("mint: {e:?}"))?;
    Ok(chain.into_iter().map(|c| c.encoded_certificate).collect())
}

pub fn build_ta(keybox_xml: &str) -> Result<(KeyMintTa, i64, [u8; 8], i32, i32), String> {
    let keybox = parse_keybox(keybox_xml)?;
    let keybox_not_after = keybox.not_after_ms;
    let signer = KeyboxSigner { keybox };

    let seed = load_seed()?;
    let kek = derive(&seed, "kek");
    let kak = derive(&seed, "kak");
    let boot_key = derive(&seed, "bootkey");
    let boot_hash = derive(&seed, "boothash");
    let magic_bytes = derive(&seed, "magic");
    let mut magic = [0u8; 8];
    magic.copy_from_slice(&magic_bytes[..8]);

    let attest_ids = load_attest_ids();
    let ids_count = attest_ids
        .as_ref()
        .map(|i| {
            [
                &i.brand,
                &i.device,
                &i.product,
                &i.serial,
                &i.imei,
                &i.imei2,
                &i.meid,
                &i.manufacturer,
                &i.model,
            ]
            .iter()
            .filter(|v| !v.is_empty())
            .count() as i32
        })
        .unwrap_or(0);
    let dev = DeviceImplementation {
        keys: Box::new(FixedKeyMaterial { kek, kak }),
        sign_info: Some(Box::new(signer)),
        attest_ids: attest_ids
            .map(|ids| Box::new(FileAttestIds(ids)) as Box<dyn RetrieveAttestationIds>),
        sdd_mgr: None,
        bootloader: Box::new(BootloaderDone),
        sk_wrapper: None,
        tup: Box::new(TrustedPresenceUnsupported),
        legacy_key: None,
        rpc: Box::new(NoRpc),
    };

    let hw_info = HardwareInfo {
        security_level: SecurityLevel::TrustedEnvironment,
        version_number: 1,
        impl_name: "KeyMint",
        author_name: "Google",
        unique_id: "trusty",
    };
    let rpc_info = RpcInfoV3 {
        author_name: "Google",
        unique_id: "trusty",
        fused: true,
        supported_num_of_keys_in_csr: MINIMUM_SUPPORTED_KEYS_IN_CSR,
    };

    let (os_version, os_patch, vendor_patch, boot_patch, attest_version) = load_hal_info();
    let mut ta = KeyMintTa::new(hw_info, RpcInfo::V3(rpc_info), crypto_impls(), dev);
    // The record version follows the device's declared KeyMint HAL version so a
    // v3/v4 device doesn't report a v2 attestation.
    ta.set_attestation_version(attest_version);
    let hal = HalInfo {
        os_version,
        os_patchlevel: os_patch,
        vendor_patchlevel: vendor_patch,
    };
    ta.set_hal_info(hal);
    // 证词里的 ROT 跟着生效的 keybox 走：叶证书的 attestation 扩展记录了签发方
    // 当时看到的 verified boot 取值，比 seed 派生更自洽；没有扩展才回落到 seed。
    let rot = load_rot();
    let boot = BootInfo {
        verified_boot_key: rot.as_ref().map(|r| r.key.to_vec()).unwrap_or(boot_key),
        device_boot_locked: rot.as_ref().map(|r| r.locked).unwrap_or(true),
        verified_boot_state: rot
            .as_ref()
            .map(|r| r.state)
            .unwrap_or(VerifiedBootState::Verified),
        verified_boot_hash: rot.as_ref().map(|r| r.hash.to_vec()).unwrap_or(boot_hash),
        boot_patchlevel: boot_patch,
    };
    ta.set_boot_info(boot)
        .map_err(|e| format!("set_boot_info: {e:?}"))?;
    Ok((ta, keybox_not_after, magic, attest_version, ids_count))
}

fn generate_params(keybox_not_after_ms: i64) -> Vec<KeyParam> {
    let now = now_ms();
    // Real attestation leaves are valid for about a year.  Never outlive the
    // keybox leaf by more than the previous one-hour safety margin.
    let max_after = if keybox_not_after_ms > now + 3_600_000 {
        keybox_not_after_ms - 3_600_000
    } else {
        now + 3_600_000
    };
    let not_after = (now + YEAR_MS).min(max_after);
    vec![
        KeyParam::KeySize(kmr_wire::KeySizeInBits(256)),
        KeyParam::Algorithm(Algorithm::Ec),
        KeyParam::EcCurve(EcCurve::P256),
        KeyParam::Purpose(KeyPurpose::Sign),
        KeyParam::Digest(Digest::Sha256),
        KeyParam::NoAuthRequired,
        KeyParam::CertificateNotBefore(DateTime { ms_since_epoch: now - 86_400_000 }),
        KeyParam::CertificateNotAfter(DateTime { ms_since_epoch: not_after }),
        KeyParam::CertificateSerial(random_serial()),
        KeyParam::CertificateSubject(SUBJECT_DER.to_vec()),
        KeyParam::AttestationChallenge(vec![1, 2, 3, 4, 5, 6, 7, 8]),
        KeyParam::CreationDatetime(DateTime { ms_since_epoch: now }),
        KeyParam::AttestationApplicationId(APP_ID_DER.to_vec()),
    ]
}

pub fn selftest(keybox_xml: &str) -> Result<KeyCreationResult, String> {
    let (mut ta, keybox_not_after, _magic, _attest_version, _ids) = build_ta(keybox_xml)?;
    let req = kmr_wire::PerformOpReq::DeviceGenerateKey(kmr_wire::types::GenerateKeyRequest {
        key_params: generate_params(keybox_not_after),
        attestation_key: None,
    });
    let req_data = req.into_vec().map_err(|e| format!("cbor encode: {e:?}"))?;
    let rsp_data = ta.process(&req_data);
    let envelope = kmr_wire::types::PerformOpResponse::from_slice(&rsp_data)
        .map_err(|e| format!("cbor response: {e:?} ({} bytes)", rsp_data.len()))?;
    if envelope.error_code != 0 {
        return Err(format!("ta error code {}", envelope.error_code));
    }
    match envelope.rsp {
        Some(kmr_wire::PerformOpRsp::DeviceGenerateKey(resp)) => Ok(resp.ret),
        _other => Err("unexpected response".to_string()),
    }
}

/// 只做 PKCS#8 解析这一步（不做密钥封装/证书），用于定位导入失败发生在哪一层。
pub fn import_parse_only(der: &[u8]) -> Result<String, String> {
    match kmr_common::crypto::ec::import_pkcs8_key(der) {
        Ok(_km) => Ok("parsed".to_string()),
        Err(e) => Err(format!("{:?}", e.kind())),
    }
}

/// 导入一把标准 PKCS#8（内层 SEC1）EC 私钥，成功返回 keyblob。
/// 只给 `keylens-km-selftest import` 用：真机上没有其它能直接喂 PKCS#8 的客户端。
pub fn import_pkcs8_test(
    keybox_xml: &str,
    der: &[u8],
    curve: kmr_wire::keymint::EcCurve,
) -> Result<Vec<u8>, String> {
    let (mut ta, _not_after, _magic, _version, _ids) = build_ta(keybox_xml)?;
    let now = now_ms();
    let params = vec![
        KeyParam::KeySize(kmr_wire::KeySizeInBits(256)),
        KeyParam::Algorithm(kmr_wire::keymint::Algorithm::Ec),
        KeyParam::EcCurve(curve),
        KeyParam::Purpose(KeyPurpose::Sign),
        KeyParam::Purpose(KeyPurpose::Verify),
        KeyParam::Digest(Digest::Sha256),
        KeyParam::NoAuthRequired,
        KeyParam::CertificateNotBefore(DateTime { ms_since_epoch: now - 86_400_000 }),
        KeyParam::CertificateNotAfter(DateTime { ms_since_epoch: now + YEAR_MS }),
        KeyParam::CertificateSerial(random_serial()),
        KeyParam::CertificateSubject(SUBJECT_DER.to_vec()),
    ];
    let req = kmr_wire::PerformOpReq::DeviceImportKey(kmr_wire::types::ImportKeyRequest {
        key_params: params,
        key_format: kmr_wire::keymint::KeyFormat::Pkcs8,
        key_data: der.to_vec(),
        attestation_key: None,
    });
    match crate::capi::process(&mut ta, req)
        .map_err(|e| format!("{e} (ta: {})", kmr_ta::kl_err_text()))?
    {
        kmr_wire::PerformOpRsp::DeviceImportKey(resp) => Ok(resp.ret.key_blob),
        _ => Err("unexpected response".to_string()),
    }
}

/// Self-check for attestation IDs: a request for the provisioned brand/serial
/// must succeed, and a request for a *different* brand must be echoed back into
/// the leaf certificate (the TA no longer rejects mismatched caller requests).
pub fn selftest_attest_ids(keybox_xml: &str) -> Result<(bool, bool), String> {
    let ids = load_attest_ids().ok_or_else(|| "no attestation ids".to_string())?;
    if ids.brand.is_empty() {
        return Err("no brand provisioned".to_string());
    }
    let generate = |extra: Vec<KeyParam>| -> Option<Vec<u8>> {
        let (mut ta, not_after, _magic, _version, _ids) = build_ta(keybox_xml).ok()?;
        let mut params = generate_params(not_after);
        params.extend(extra);
        let req = kmr_wire::PerformOpReq::DeviceGenerateKey(kmr_wire::types::GenerateKeyRequest {
            key_params: params,
            attestation_key: None,
        });
        let data = req.into_vec().ok()?;
        let rsp = ta.process(&data);
        let envelope = kmr_wire::types::PerformOpResponse::from_slice(&rsp).ok()?;
        if envelope.error_code != 0 {
            return None;
        }
        match envelope.rsp {
            Some(kmr_wire::PerformOpRsp::DeviceGenerateKey(resp)) => resp
                .ret
                .certificate_chain
                .first()
                .map(|c| c.encoded_certificate.to_vec()),
            _ => None,
        }
    };
    let mut good = vec![KeyParam::AttestationIdBrand(ids.brand.clone())];
    if !ids.serial.is_empty() {
        good.push(KeyParam::AttestationIdSerial(ids.serial.clone()));
    }
    if !ids.model.is_empty() {
        good.push(KeyParam::AttestationIdModel(ids.model.clone()));
    }
    let matched = generate(good).is_some();
    let echo = b"not-the-device";
    let echoed = generate(vec![KeyParam::AttestationIdBrand(echo.to_vec())])
        .map(|der| der.windows(echo.len()).any(|w| w == echo))
        .unwrap_or(false);
    Ok((matched, echoed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    // openssl ecparam -name prime256v1 -genkey | openssl pkcs8 -topk8 -nocrypt -outform DER
    const PKCS8_EC_B64: &str = "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgFXNqlvUS2Ivhh5JC322cczw0y07OCUQ0EaZ7xXgW1Z6hRANCAARHjH027XLpcn8Pu5kefKPCzP3eJ1v+ygjH2+ujCLriUyYohxtm8s39pFF4pSm4ogxDchwvRpYqkU3gQLQOYFY/";

    const PKCS8_RSA_B64: &str = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCIm1dnvHaSNVNzpZOqRWGgoKQFTphRKTHv9laqNayNJlBY+kHgqF9/O6s9UDOth4KTO32FN/sfdGBKKcPIp5XAnm4zuFmnVjRUEeyC5/kzXRwf30vi07nYYKfQjEuudatXPDdsDh+nbYKqnEnhsWkZjnO8aPb/Ke2z6xsmIBrn5Y1ZpIxxrPFGHJKui6j0/NDz4xFYBzutwcimvpXqE4a5NZix5KWrHKZao4TEEtiiH4TU1L5ce9U/L4v1mSRO7hLPSB5satx4GE7znAQ4EYXky53qEVDWMub0NmVeH2ZHDprJiGJY2rnsCb810JreQIZR4YtT/AQ0KQrefWSuQfbXAgMBAAECggEAFxiwk/z0zS6P7/8gMsstQPO4F5+cuCgvZcNwDrIpfOnr7sdNKRc+oivr/V9YhW/iX1NRGxuGbWCHQTLDg+L1uk3vEvaJzfWQvmATbWScKReGgEsIMQ8cHl3lMajuyM3jTMoFEtNmfa/RxlfLVAnjW6tOnR3gGO81XdST0APgmLFjT1DV818qQovNjPJyDGLVg07X61GoGMbbld/P60HlTyB5Zp8xFELlDOnrlhMBt25VnVe9EOw+1wAHfk/p3gyCtsk3mX9+q3RmVc1plx0Ci88+jeT3r+SnxtYDf97YsQ4RUmb7tRf47DJRrWhkTWUbx6ZRkcx61bKSCHw6SqVhOQKBgQC+5Hj8oYGpiux5S7NzamtrTDhtW1LpZFLjQc8OUyNPfGUF1uwkC5yPIzR5sxntaQdUpSiNiZmutMzbN+bY9pFFl2+fN8D8Ci0/0mCa/gwwFSQON93xKCMbosOno7TWQCqUfB++EWkF7Q4DiSfCPLYN3ejpBjuoLDLP7VVAvmKGnwKBgQC3MvyEPrektPusvERwNJE82cIzd/XqJhADNzo6gK6oWj4D128I9CoOmnH0TDsmeUlryh+4/jIPXKektSlslKSLQBhkhw+BeXrfZJuvuhIM0cAQ3YrpXo3a+JiuXe+XjKelZRJHGavycPid9Tn9c5znN64SzeITgTBai+kbcwc8yQKBgFzYu5AE7hAMpiAJFetZI444sGlgNd+XEEnAxHjvLwmGM4y3kHunuipUsT1QQ5gZsZsWCbdt6fXzsoAdnIaCxv3WPlBuycrNGF0mch5w2nS4k6Tmv2iAYTMb45YyJc7fvtYh2T6VMUPUnTBTEaeD5/iuqo5Mnc+aT8yaXxDyiPF5AoGAAUQr9KoOUOgjWTVP78qdOmNy8TIiFAVBVRRbpa3gBy/gf9xMWy583+73XK3uNrzd4g3anEe9hteoHP5Xk/WPEZtWz9MTK1zwmXyzisppd4c3oaY2YJiTuHDBdWsWzeBeBEmnj7BAvQNE5KqeRP84lWyQGncr2eCpueZ/rP3ljekCgYEAvn6wLlz7AqGTUYzvU31zMIklVT3Pfx3BfnFHj/e622+Ow4V44jyeFRi2Vauzo38Dg5eFH15GuYFTlFy+Px5uNzwCtVKxQ5YIcZ6TSqn046dyfnur0S7ilEG/t6mnXOaigyzNIjdvpKiv5/fNKu226HkhegsaHPHy0DfyL47J8q0=";

    fn keybox_xml() -> String {
        let p = std::env::var("KEYLENS_TEST_KEYBOX").unwrap_or_else(|_| {
            format!(
                "{}/../../tests/fixtures/keybox-tricky-aosp.xml",
                env!("CARGO_MANIFEST_DIR")
            )
        });
        fs::read_to_string(&p).unwrap_or_else(|e| panic!("read {p}: {e}"))
    }

    fn with_cert_window(mut params: Vec<KeyParam>) -> Vec<KeyParam> {
        let now = now_ms();
        params.push(KeyParam::CertificateNotBefore(DateTime {
            ms_since_epoch: now - 86_400_000,
        }));
        params.push(KeyParam::CertificateNotAfter(DateTime {
            ms_since_epoch: now + 86_400_000,
        }));
        params
    }

    fn import_code(
        ta: &mut KeyMintTa,
        name: &str,
        params: Vec<KeyParam>,
        format: kmr_wire::keymint::KeyFormat,
        data: Vec<u8>,
    ) -> i32 {
        let req = kmr_wire::PerformOpReq::DeviceImportKey(kmr_wire::types::ImportKeyRequest {
            key_params: params,
            key_format: format,
            key_data: data,
            attestation_key: None,
        });
        let rsp = ta.process(&req.into_vec().expect("encode"));
        let env = kmr_wire::types::PerformOpResponse::from_slice(&rsp).expect("decode");
        eprintln!("import {name}: error_code={}", env.error_code);
        env.error_code
    }

    // kmr-ta 的 PKCS#8 EC 导入把 privateKey 当裸标量（AOSP 现状），标准 PKCS#8 会失败；
    // hook 侧（native/keymint_local.cpp importKey）在未请求证词时回落到真 TEE，
    // 所以这里断言「TA 侧确实不支持」，而不是断言成功。
    #[test]
    fn pkcs8_ec_import_is_blocked_in_ta() {
        let (mut ta, ..) = build_ta(&keybox_xml()).expect("ta");
        let data = base64::engine::general_purpose::STANDARD
            .decode(PKCS8_EC_B64)
            .expect("b64");
        let params = with_cert_window(vec![
            KeyParam::Algorithm(Algorithm::Ec),
            KeyParam::EcCurve(EcCurve::P256),
            KeyParam::KeySize(kmr_wire::KeySizeInBits(256)),
            KeyParam::Purpose(KeyPurpose::Sign),
            KeyParam::Digest(Digest::Sha256),
            KeyParam::NoAuthRequired,
        ]);
        let code = import_code(
            &mut ta,
            "ec-pkcs8",
            params,
            kmr_wire::keymint::KeyFormat::Pkcs8,
            data.clone(),
        );
        assert_eq!(code, -30000, "AOSP TA 的 PKCS#8 EC 导入以 BoringSslError 失败");
    }

    #[test]
    fn reports_other_import_formats() {
        let (mut ta, ..) = build_ta(&keybox_xml()).expect("ta");
        let rsa = base64::engine::general_purpose::STANDARD
            .decode(PKCS8_RSA_B64)
            .expect("b64");
        let rsa_code = import_code(
            &mut ta,
            "rsa-pkcs8",
            with_cert_window(vec![
                KeyParam::Algorithm(Algorithm::Rsa),
                KeyParam::KeySize(kmr_wire::KeySizeInBits(2048)),
                KeyParam::Purpose(KeyPurpose::Sign),
                KeyParam::Digest(Digest::Sha256),
                KeyParam::Padding(kmr_wire::keymint::PaddingMode::RsaPkcs115Sign),
                KeyParam::NoAuthRequired,
            ]),
            kmr_wire::keymint::KeyFormat::Pkcs8,
            rsa,
        );
        let aes_code = import_code(
            &mut ta,
            "aes-raw",
            with_cert_window(vec![
                KeyParam::Algorithm(Algorithm::Aes),
                KeyParam::KeySize(kmr_wire::KeySizeInBits(256)),
                KeyParam::Purpose(KeyPurpose::Encrypt),
                KeyParam::Purpose(KeyPurpose::Decrypt),
                KeyParam::BlockMode(kmr_wire::keymint::BlockMode::Gcm),
                KeyParam::Padding(kmr_wire::keymint::PaddingMode::None),
                KeyParam::NoAuthRequired,
            ]),
            kmr_wire::keymint::KeyFormat::Raw,
            vec![0x42; 32],
        );
        eprintln!("rsa={rsa_code} aes={aes_code}");
    }
}