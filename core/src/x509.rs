//! 最小 X.509 解析：只为 keybox 链体检服务（根 CN、链接完整性、叶证书到期）。
//! 不引第三方 crate，保持零依赖：只走 DER 的 SEQUENCE / OID / 时间这几个必备节点。

use crate::json::J;

pub struct Cert {
    pub subject: Vec<u8>,
    pub issuer: Vec<u8>,
    pub subject_cn: String,
    pub subject_display: String,
    pub not_after: i64,
    /// 证书序列号（小写十六进制、去掉前导 0），吊销名单按它比对。
    pub serial: String,
}

/// 序列号规范化：大端字节 → 小写 hex，去掉前导零字节（Google 名单里就是这么写的）。
pub fn serial_hex(bytes: &[u8]) -> String {
    let mut i = 0;
    while i + 1 < bytes.len() && bytes[i] == 0 {
        i += 1;
    }
    let mut s = String::with_capacity(2 * bytes.len());
    for b in &bytes[i..] {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// 读一个 TLV，返回 (tag, value_start, value_len)，并把 `p` 推进到下一个 TLV。
fn tlv(b: &[u8], p: &mut usize) -> Option<(u8, usize, usize)> {
    let tag = *b.get(*p)?;
    let mut i = *p + 1;
    let first = *b.get(i)?;
    let len = if first & 0x80 == 0 {
        i += 1;
        first as usize
    } else {
        let n = (first & 0x7F) as usize;
        if n == 0 || n > 4 {
            return None;
        }
        let mut v = 0usize;
        for k in 0..n {
            v = (v << 8) | *b.get(i + 1 + k)? as usize;
        }
        i += 1 + n;
        v
    };
    if i + len > b.len() {
        return None;
    }
    *p = i + len;
    Some((tag, i, len))
}

fn children<'a>(b: &'a [u8], start: usize, len: usize) -> Vec<(u8, usize, usize)> {
    let end = start + len;
    let mut p = start;
    let mut out = Vec::new();
    while p < end {
        match tlv(b, &mut p) {
            Some(t) => out.push(t),
            None => break,
        }
    }
    out
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64) -> i64 {
    days_from_civil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + s
}

/// UTCTime "YYMMDDHHMMSSZ" 或 GeneralizedTime "YYYYMMDDHHMMSSZ"。
fn parse_time(tag: u8, s: &[u8]) -> i64 {
    let text: String = s.iter().map(|b| *b as char).collect();
    let t = text.trim_end_matches('Z');
    let num = |a: usize, n: usize| -> Option<i64> { t.get(a..a + n)?.parse().ok() };
    match tag {
        0x17 if t.len() >= 12 => {
            let yy = num(0, 2).unwrap_or(0);
            let year = if yy < 50 { 2000 + yy } else { 1900 + yy };
            civil(year, num(2, 2).unwrap_or(1), num(4, 2).unwrap_or(1), num(6, 2).unwrap_or(0), num(8, 2).unwrap_or(0), num(10, 2).unwrap_or(0))
        }
        0x18 if t.len() >= 14 => civil(
            num(0, 4).unwrap_or(1970),
            num(4, 2).unwrap_or(1),
            num(6, 2).unwrap_or(1),
            num(8, 2).unwrap_or(0),
            num(10, 2).unwrap_or(0),
            num(12, 2).unwrap_or(0),
        ),
        0x17 | 0x18 => 0,
        _ => 0,
    }
}

/// Name ::= SEQUENCE OF SET OF SEQUENCE { OID, value }，只认 CN（2.5.4.3）。
fn common_name(der: &[u8], start: usize, len: usize) -> String {    let rdns = children(der, start, len);
    for (tag, s, l) in rdns {
        if tag != 0x31 {
            continue;
        }
        for (tag2, s2, l2) in children(der, s, l) {
            if tag2 != 0x30 {
                continue;
            }
            let kv = children(der, s2, l2);
            let Some(&(_, os, ol)) = kv.first() else { continue };
            let oid = &der[os..os + ol];
            if oid == [0x55, 0x04, 0x03] {
                if let Some(&(_, vs, vl)) = kv.get(1) {
                    return String::from_utf8_lossy(&der[vs..vs + vl]).trim().to_string();
                }
            }
        }
    }
    String::new()
}

/// 把 DN 里所有属性值拼成 `CN=x/OU=y` 形式，证书没有 CN 时用它兜底展示。
fn attribute_strings(der: &[u8], start: usize, len: usize) -> Vec<String> {
    let mut out = Vec::new();
    for (tag, s, l) in children(der, start, len) {
        if tag != 0x31 {
            continue;
        }
        for (tag2, s2, l2) in children(der, s, l) {
            if tag2 != 0x30 {
                continue;
            }
            let kv = children(der, s2, l2);
            let Some(&(_, os, ol)) = kv.first() else { continue };
            let Some(&(vt, vs, vl)) = kv.get(1) else { continue };
            if !matches!(vt, 0x0c | 0x13 | 0x16 | 0x14) {
                continue;
            }
            let name = match &der[os..os + ol] {
                [0x55, 0x04, 0x03] => "CN",
                [0x55, 0x04, 0x0b] => "OU",
                [0x55, 0x04, 0x0a] => "O",
                [0x55, 0x04, 0x05] => "serialNumber",
                [0x55, 0x04, 0x07] => "L",
                [0x55, 0x04, 0x08] => "ST",
                [0x55, 0x04, 0x06] => "C",
                _ => continue,
            };
            let val = String::from_utf8_lossy(&der[vs..vs + vl]).trim().to_string();
            out.push(format!("{}={}", name, val));
        }
    }
    out
}

pub fn parse(der: &[u8]) -> Option<Cert> {
    let (tag, s, l) = tlv(der, &mut 0)?;
    if tag != 0x30 {
        return None;
    }
    let top = children(der, s, l);
    let &(tbs_tag, tbs_s, tbs_l) = top.first()?;
    if tbs_tag != 0x30 {
        return None;
    }
    let mut fields: Vec<(u8, usize, usize)> = children(der, tbs_s, tbs_l);
    if fields.first().map(|f| f.0) == Some(0xA0) {
        fields.remove(0); // version
    }
    // serial, sigalg, issuer, validity, subject, spki
    if fields.len() < 6 {
        return None;
    }
    let (_, iss_s, iss_l) = fields[2];
    let (_, val_s, val_l) = fields[3];
    let (_, sub_s, sub_l) = fields[4];
    let (ser_tag, ser_s, ser_l) = fields[0];
    let serial = if ser_tag == 0x02 { serial_hex(&der[ser_s..ser_s + ser_l]) } else { String::new() };
    // validity ::= SEQUENCE { notBefore, notAfter }
    let vt = children(der, val_s, val_l);
    let not_after = vt.get(1).map(|&(t, vs, vl)| parse_time(t, &der[vs..vs + vl])).unwrap_or(0);
    Some(Cert {
        subject: der[sub_s..sub_s + sub_l].to_vec(),
        issuer: der[iss_s..iss_s + iss_l].to_vec(),
        subject_cn: common_name(der, sub_s, sub_l),
        subject_display: attribute_strings(der, sub_s, sub_l).join("/"),
        not_after,
        serial,
    })
}

/// 从 keybox XML 里抠出所有 `<Certificate>` 的 base64 文本并解码成 DER（扁平列表）。
pub fn keybox_certs(xml: &str) -> Vec<Vec<u8>> {
    keybox_chains(xml).into_iter().flatten().collect()
}

/// 按 `<CertificateChain>` 分组解析：一个 keybox 里可能有多把 key（EC/RSA 各一条链），
/// 真实的 TrickyStore / AOSP 测试 keybox 就是这种形状，混在一起看会误判「链不连续」。
pub fn keybox_chains(xml: &str) -> Vec<Vec<Vec<u8>>> {
    let mut chains = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<CertificateChain") {
        let after = &rest[i..];
        let Some(gt) = after.find('>') else { break };
        let body = &after[gt + 1..];
        let Some(end) = body.find("</CertificateChain>") else { break };
        chains.push(certs_in(&body[..end]));
        rest = &body[end..];
    }
    if chains.is_empty() {
        let flat = certs_in(xml);
        if !flat.is_empty() {
            chains.push(flat);
        }
    }
    chains.retain(|c| !c.is_empty());
    chains
}

fn certs_in(text: &str) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find("<Certificate") {
        let after = &rest[i..];
        let Some(gt) = after.find('>') else { break };
        let body = &after[gt + 1..];
        let Some(lt) = body.find('<') else { break };
        if let Some(der) = pem_or_b64(&body[..lt]) {
            if der.first() == Some(&0x30) && der.len() > 64 {
                out.push(der);
            }
        }
        rest = &body[lt..];
    }
    out
}

/// 证书体可能是折行 PEM（带 `-----BEGIN CERTIFICATE-----` 头尾），也可能是裸 base64。
/// PEM 头尾里的 `-` 会让 `b64::decode` 直接返回 None，所以先剥壳再解码。
pub fn pem_or_b64(text: &str) -> Option<Vec<u8>> {
    let seg = match text.find("BEGIN CERTIFICATE") {
        Some(b) => {
            let after = &text[b + "BEGIN CERTIFICATE".len()..];
            let after = after.trim_start_matches(|c: char| c == '-' || c.is_whitespace());
            let end = after.find("END CERTIFICATE").unwrap_or(after.len());
            &after[..end]
        }
        None => text,
    };
    let b64: String = seg
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '='))
        .collect();
    if b64.len() < 8 {
        return None;
    }
    crate::b64::decode(&b64)
}

pub struct Chain {
    pub certs: usize,
    pub linked: bool,
    /// 顺序是否为「叶 → 根」（TA 里 `X509::from_der(&chain[0])` 取叶，必须是这个方向）。
    pub ordered: bool,
    pub google_root: bool,
    pub root_cn: String,
    pub leaf_cn: String,
    pub not_after: i64,
    /// 每张证书的 (显示名, notAfter 秒)，供 `keybox-verify` 逐张展示。
    pub items: Vec<(String, i64)>,
    /// 每张证书的序列号（规范化 hex），用于比对 Google 吊销名单。
    pub serials: Vec<String>,
}

impl Chain {
    #[allow(dead_code)] // 命令层各自挑字段输出；这个整体序列化留给测试与将来的诊断命令。
    pub fn to_json(&self) -> J {
        let mut j = J::obj();
        j.int("certs", self.certs as i64)
            .boolean("linked", self.linked)
            .boolean("ordered", self.ordered)
            .boolean("google_root", self.google_root)
            .str("root_cn", &self.root_cn)
            .str("leaf_cn", &self.leaf_cn)
            .int("not_after", self.not_after);
        j.arr_with("chain", |a| {
            for (cn, not_after) in &self.items {
                let mut o = J::obj();
                o.str("cn", cn).int("not_after", *not_after);
                a.push_raw(&o.finish());
            }
        });
        j
    }
}

/// 把 keybox 里的证书排成链。只看**第一条** `<CertificateChain>`（签名用的那把 key），
/// 方向不敏感（有的 keybox 把根写在最前面）：
/// - `linked`：相邻两张能接上（叶在前或根在前都算），且整条是一根单链；
/// - `ordered`：方向恰好是「叶 → 根」（签名侧要求的方向）。
/// 根 CN 含 "Key Attestation" 视为 Google 根。
pub fn analyze_xml(xml: &str) -> Chain {
    let chains = keybox_chains(xml);
    let ders = chains.into_iter().next().unwrap_or_default();
    let certs: Vec<Cert> = ders.iter().filter_map(|d| parse(d)).collect();
    let forward = certs.len() >= 2 && certs.windows(2).all(|w| w[0].issuer == w[1].subject);
    let reverse = certs.len() >= 2 && certs.windows(2).all(|w| w[1].issuer == w[0].subject);
    let linked = certs.len() >= 2 && (forward || reverse);
    // 根：按链的方向取端点（叶 → 根 取最后一张，根 → 叶 取第一张）；
    // 单向判定不出来时再用「subject 不是任何证书的 issuer」兜底。
    let root_idx = if forward {
        certs.len() - 1
    } else if reverse {
        0
    } else {
        certs
            .iter()
            .position(|c| !certs.iter().any(|o| o.issuer == c.subject))
            .unwrap_or(certs.len().saturating_sub(1))
    };
    let root_cn = certs
        .get(root_idx)
        .map(|c| {
            if c.subject_cn.is_empty() {
                c.subject_display.clone()
            } else {
                c.subject_cn.clone()
            }
        })
        .unwrap_or_default();
    // 叶：按顺序方向取端点（叶 → 根 取第一张，根 → 叶 取最后一张）。
    let leaf_idx = if forward || (!reverse && certs.len() > 1) {
        0
    } else if reverse {
        certs.len() - 1
    } else {
        0
    };
    let leaf = certs.get(leaf_idx);
    Chain {
        certs: certs.len(),
        linked,
        ordered: forward,
        google_root: root_cn.contains("Key Attestation"),
        root_cn,
        leaf_cn: leaf.map(|c| c.subject_cn.clone()).unwrap_or_default(),
        not_after: leaf.map(|c| c.not_after).unwrap_or(0),
        items: certs
            .iter()
            .map(|c| {
                let name = if c.subject_cn.is_empty() { c.subject_display.clone() } else { c.subject_cn.clone() };
                (name, c.not_after)
            })
            .collect(),
        serials: certs.iter().map(|c| c.serial.clone()).filter(|s| !s.is_empty()).collect(),
    }
}

/// KeyDescription 里 teeEnforced 的 RootOfTrust 字段（来自 keybox 叶证书的
/// attestation 扩展 OID 1.3.6.1.4.1.11129.2.1.17）。比 seed 派生更接近真机：
/// 这些值是 keybox 厂商当初签发时记录的 verified boot 取值。
pub struct Rot {
    pub vb_key: Vec<u8>,
    pub vb_hash: Vec<u8>,
    pub device_locked: bool,
    pub state: u8,
    pub os_version: Option<u64>,
    pub os_patch: Option<u64>,
    pub vendor_patch: Option<u64>,
    pub boot_patch: Option<u64>,
}

const OID_KEY_DESC: &[u8] = &[0x2b, 0x06, 0x01, 0x04, 0x01, 0xd6, 0x79, 0x02, 0x01, 0x11];

/// 带高标签号支持的 TLV 走查：(tag, constructed, value_start, value_len)。
type Node = (u32, bool, usize, usize);

fn read_len(b: &[u8], i: usize) -> Option<(usize, usize)> {
    let first = *b.get(i)?;
    if first & 0x80 == 0 {
        return Some((first as usize, i + 1));
    }
    let n = (first & 0x7f) as usize;
    if n == 0 || n > 4 {
        return None;
    }
    let mut v = 0usize;
    for k in 0..n {
        v = (v << 8) | *b.get(i + 1 + k)? as usize;
    }
    Some((v, i + 1 + n))
}

fn node_at(b: &[u8], p: usize) -> Option<Node> {
    let first = *b.get(p)?;
    let constructed = first & 0x20 != 0;
    let mut i = p + 1;
    let mut tag = (first & 0x1f) as u32;
    if tag == 0x1f {
        tag = 0;
        let mut guard = 0;
        loop {
            let byte = *b.get(i)?;
            i += 1;
            tag = (tag << 7) | (byte & 0x7f) as u32;
            if byte & 0x80 == 0 {
                break;
            }
            guard += 1;
            if guard > 5 {
                return None;
            }
        }
    }
    let (len, start) = read_len(b, i)?;
    if start + len > b.len() {
        return None;
    }
    Some((tag, constructed, start, len))
}

fn nodes(b: &[u8], start: usize, len: usize) -> Vec<Node> {
    let end = start + len;
    let mut p = start;
    let mut out = Vec::new();
    while p < end {
        match node_at(b, p) {
            Some(n) => {
                p = n.2 + n.3;
                out.push(n);
            }
            None => break,
        }
    }
    out
}

fn be_uint(b: &[u8]) -> u64 {
    let mut v = 0u64;
    for byte in b.iter().take(8) {
        v = (v << 8) | *byte as u64;
    }
    v
}

/// 从证书 DER 里取指定 OID 的扩展值。
fn extension(der: &[u8], oid: &[u8]) -> Option<Vec<u8>> {
    let cert = node_at(der, 0)?;
    let tbs = nodes(der, cert.2, cert.3).into_iter().next()?;
    let wrap = nodes(der, tbs.2, tbs.3).into_iter().find(|n| n.0 == 3)?;
    let seq = nodes(der, wrap.2, wrap.3).into_iter().next()?;
    for ext in nodes(der, seq.2, seq.3) {
        let fields = nodes(der, ext.2, ext.3);
        let id = fields.first().copied()?;
        if id.0 != 6 {
            continue;
        }
        if &der[id.2..id.2 + id.3] != oid {
            continue;
        }
        let val = fields.into_iter().find(|f| f.0 == 4)?;
        return Some(der[val.2..val.2 + val.3].to_vec());
    }
    None
}

/// DER OBJECT IDENTIFIER 内容（不含 tag/len）转点分十进制。
fn oid_string(body: &[u8]) -> String {
    let mut arcs: Vec<u64> = Vec::new();
    let mut v: u64 = 0;
    let mut pending = false;
    for &byte in body {
        // 非最短编码（前导 0x80）或长度溢出：视为异常 OID。
        if !pending && byte == 0x80 {
            return String::new();
        }
        pending = true;
        v = match v.checked_mul(128).and_then(|x| x.checked_add((byte & 0x7f) as u64)) {
            Some(x) => x,
            None => return String::new(),
        };
        if byte & 0x80 == 0 {
            arcs.push(v);
            v = 0;
            pending = false;
        }
    }
    if pending || arcs.is_empty() {
        return String::new();
    }
    // 首个 subidentifier 是前两个弧的组合，且可能跨多个字节。
    let first = arcs[0];
    let (arc0, arc1) = if first < 40 {
        (0, first)
    } else if first < 80 {
        (1, first - 40)
    } else {
        (2, first - 80)
    };
    let mut out = format!("{arc0}.{arc1}");
    for arc in &arcs[1..] {
        out.push('.');
        out.push_str(&arc.to_string());
    }
    out
}

/// 返回证书里的扩展 OID 列表（按出现顺序），用于自检叶子扩展是否符合真机结构。
pub fn cert_extensions(der: &[u8]) -> Vec<String> {
    let Some(cert) = node_at(der, 0) else { return Vec::new() };
    let Some(tbs) = nodes(der, cert.2, cert.3).into_iter().next() else {
        return Vec::new();
    };
    let Some(wrap) = nodes(der, tbs.2, tbs.3).into_iter().find(|n| n.0 == 3) else {
        return Vec::new();
    };
    let Some(seq) = nodes(der, wrap.2, wrap.3).into_iter().next() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for ext in nodes(der, seq.2, seq.3) {
        let fields = nodes(der, ext.2, ext.3);
        let Some(id) = fields.first().copied() else { continue };
        if id.0 != 6 {
            continue;
        }
        out.push(oid_string(&der[id.2..id.2 + id.3]));
    }
    out
}

/// 解析 KeyDescription，取 teeEnforced 里的 RootOfTrust。缺 verifiedBootKey /
/// verifiedBootHash（或长度不是 32）就返回 None，让调用方回落到 seed 派生。
pub fn parse_key_description(der: &[u8]) -> Option<Rot> {
    let root = node_at(der, 0)?;
    let tee = nodes(der, root.2, root.3).into_iter().find(|n| n.0 == 7)?;
    let mut rot = Rot {
        vb_key: Vec::new(),
        vb_hash: Vec::new(),
        device_locked: false,
        state: 0,
        os_version: None,
        os_patch: None,
        vendor_patch: None,
        boot_patch: None,
    };
    for entry in nodes(der, tee.2, tee.3) {
        let Some(inner) = nodes(der, entry.2, entry.3).into_iter().next() else {
            continue;
        };
        let val = &der[inner.2..inner.2 + inner.3];
        match entry.0 {
            704 => rot.vb_key = val.to_vec(),
            705 => rot.device_locked = val.iter().any(|b| *b != 0),
            706 => rot.state = val.last().copied().unwrap_or(0),
            707 => rot.vb_hash = val.to_vec(),
            702 => rot.os_version = Some(be_uint(val)),
            718 => rot.os_patch = Some(be_uint(val)),
            719 => rot.vendor_patch = Some(be_uint(val)),
            720 => rot.boot_patch = Some(be_uint(val)),
            _ => {}
        }
    }
    if rot.vb_key.len() == 32 && rot.vb_hash.len() == 32 {
        Some(rot)
    } else {
        None
    }
}

/// 从整份 keybox XML 里找第一张带 attestation 扩展的证书，解析出 RootOfTrust。
pub fn keybox_rot(xml: &str) -> Option<Rot> {
    for der in keybox_certs(xml) {
        if let Some(ext) = extension(&der, OID_KEY_DESC) {
            if let Some(rot) = parse_key_description(&ext) {
                return Some(rot);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    // 用 openssl 生成的自签证书在测试里内联不现实，这里用结构断言覆盖 DER 走查。
    #[test]
    fn civil_epoch() {
        assert_eq!(civil(2024, 1, 1, 0, 0, 0), 1_704_067_200);
        assert_eq!(civil(2026, 1, 1, 0, 0, 0), 1_767_225_600);
        assert_eq!(civil(2026, 11, 28, 0, 0, 0), 1_795_824_000);
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse(&[0x30, 0x03, 0x02, 0x01, 0x00]).is_none());
        assert!(keybox_certs("<KeyBox/>").is_empty());
    }

    #[test]
    fn time_formats() {
        assert_eq!(parse_time(0x17, b"491231235959Z"), civil(2049, 12, 31, 23, 59, 59));
        assert_eq!(parse_time(0x18, b"20300101000000Z"), civil(2030, 1, 1, 0, 0, 0));
        assert_eq!(parse_time(0x17, b"junk"), 0);
    }

    #[test]
    fn pem_armor_stripped() {
        // 裸 base64（DER 以 0x30 开头）与折行 PEM 都要能解出同一串字节。
        let der = [0x30u8, 0x03, 0x02, 0x01, 0x01];
        let b64 = crate::b64::encode(&der);
        assert_eq!(pem_or_b64(&b64).unwrap(), der);
        let pem = format!("-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----", b64);
        assert_eq!(pem_or_b64(&pem).unwrap(), der);
        let xml = format!(
            "<Certificate format=\"pem\">\n{}\n</Certificate>",
            pem
        );
        // 太短的证书体被 keybox_certs 的长度门槛挡掉，这里只验提取函数。
        assert_eq!(pem_or_b64(&pem).unwrap(), der);
        assert!(keybox_certs(&xml).is_empty());
    }

    #[test]
    fn aosp_two_key_keybox_is_read_per_chain() {
        // 真实 TrickyStore / AOSP 测试 keybox 有两把 key（EC/RSA），各一条链；
        // 扁平收集会把两条链混成 4 张、误判「链不连续」。
        let xml = include_str!("../../tests/fixtures/keybox-tricky-aosp.xml");
        let chains = keybox_chains(xml);
        assert_eq!(chains.len(), 2, "应解析出两条 CertificateChain");
        assert!(chains.iter().all(|c| c.len() == 2));
        let chain = analyze_xml(xml);
        assert_eq!(chain.certs, 2, "只看第一条链");
        assert!(chain.linked);
        assert!(chain.ordered, "AOSP 夹具是叶 → 根");
        assert_eq!(chain.root_cn, "Android Keystore Software Attestation Root");
        assert!(!chain.google_root, "AOSP 测试根不是 Key Attestation CA1");
    }

    fn len_bytes(n: usize) -> Vec<u8> {
        if n < 0x80 {
            vec![n as u8]
        } else if n < 0x100 {
            vec![0x81, n as u8]
        } else {
            vec![0x82, (n >> 8) as u8, (n & 0xff) as u8]
        }
    }

    fn tlv(tag: u8, body: &[u8]) -> Vec<u8> {
        let mut v = vec![tag];
        v.extend(len_bytes(body.len()));
        v.extend_from_slice(body);
        v
    }

    /// 构造 [n] 这种高标签号上下文标记。
    fn ctx(num: u32, body: &[u8]) -> Vec<u8> {
        let mut digits = Vec::new();
        let mut v = num;
        loop {
            digits.push((v & 0x7f) as u8);
            v >>= 7;
            if v == 0 {
                break;
            }
        }
        digits.reverse();
        let mut out = vec![0xbfu8];
        for (i, d) in digits.iter().enumerate() {
            let last = i + 1 == digits.len();
            out.push(if last { *d } else { *d | 0x80 });
        }
        out.extend(len_bytes(body.len()));
        out.extend_from_slice(body);
        out
    }

    #[test]
    fn key_description_rot() {
        let key = [0xAAu8; 32];
        let hash = [0xBBu8; 32];
        let mut tee = Vec::new();
        tee.extend(ctx(704, &tlv(0x04, &key)));
        tee.extend(ctx(705, &tlv(0x01, &[0xff])));
        tee.extend(ctx(706, &tlv(0x0a, &[0x00])));
        tee.extend(ctx(707, &tlv(0x04, &hash)));
        tee.extend(ctx(718, &tlv(0x02, &[0x03, 0x17, 0x73])));
        let kd = tlv(0x30, &tlv(0xa7, &tee));
        let rot = parse_key_description(&kd).expect("应当解析出 RootOfTrust");
        assert_eq!(rot.vb_key, key.to_vec());
        assert_eq!(rot.vb_hash, hash.to_vec());
        assert!(rot.device_locked);
        assert_eq!(rot.state, 0);
        assert_eq!(rot.os_patch, Some(202611));
        assert_eq!(rot.os_version, None);
    }

    #[test]
    fn key_description_needs_both_hashes() {
        let key = [0xAAu8; 32];
        let mut tee = Vec::new();
        tee.extend(ctx(704, &tlv(0x04, &key)));
        let kd = tlv(0x30, &tlv(0xa7, &tee));
        assert!(parse_key_description(&kd).is_none());
    }

    #[test]
    fn cert_extensions_reads_oids_in_order() {
        // OID 编码自检：1.3.6.1.4.1.11129.2.1.17（KeyDescription）。
        assert_eq!(
            oid_string(&[0x2b, 0x06, 0x01, 0x04, 0x01, 0xd6, 0x79, 0x02, 0x01, 0x11]),
            "1.3.6.1.4.1.11129.2.1.17"
        );
        // 首个 subidentifier 跨字节：2.999.3。
        assert_eq!(oid_string(&[0x88, 0x37, 0x03]), "2.999.3");
        // 截断 / 非最短编码不应产生垃圾。
        assert_eq!(oid_string(&[0x2b, 0x86]), "");
        assert_eq!(oid_string(&[0x80, 0x01]), "");
        // 复用现有 AOSP 测试 keybox 的叶证书作为内置 DER 夹具。
        let xml = include_str!("../../tests/fixtures/keybox-tricky-aosp.xml");
        let certs = keybox_certs(xml);
        assert!(!certs.is_empty());
        let oids = cert_extensions(&certs[0]);
        assert_eq!(
            oids,
            vec!["2.5.29.14", "2.5.29.35", "2.5.29.19", "2.5.29.15"],
            "leaf extension OIDs (SKI, AKI, basicConstraints, keyUsage)"
        );
        // 无扩展的伪证书不应 panic。
        assert!(cert_extensions(&[0x30, 0x03, 0x02, 0x01, 0x00]).is_empty());
    }
}
