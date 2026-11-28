//! 最小 X.509 解析：只为 keybox 链体检服务（根 CN、链接完整性、叶证书到期）。
//! 不引第三方 crate，保持零依赖：只走 DER 的 SEQUENCE / OID / 时间这几个必备节点。

use crate::json::J;

pub struct Cert {
    pub subject: Vec<u8>,
    pub issuer: Vec<u8>,
    pub subject_cn: String,
    pub subject_display: String,
    pub not_after: i64,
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
    // validity ::= SEQUENCE { notBefore, notAfter }
    let vt = children(der, val_s, val_l);
    let not_after = vt.get(1).map(|&(t, vs, vl)| parse_time(t, &der[vs..vs + vl])).unwrap_or(0);
    Some(Cert {
        subject: der[sub_s..sub_s + sub_l].to_vec(),
        issuer: der[iss_s..iss_s + iss_l].to_vec(),
        subject_cn: common_name(der, sub_s, sub_l),
        subject_display: attribute_strings(der, sub_s, sub_l).join("/"),
        not_after,
    })
}

/// 从 keybox XML 里抠出所有 `<Certificate>` 的 base64 文本并解码成 DER。
pub fn keybox_certs(xml: &str) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut rest = xml;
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
    pub google_root: bool,
    pub root_cn: String,
    pub leaf_cn: String,
    pub not_after: i64,
    /// 每张证书的 (显示名, notAfter 秒)，供 `keybox-verify` 逐张展示。
    pub items: Vec<(String, i64)>,
}

impl Chain {
    pub fn to_json(&self) -> J {
        let mut j = J::obj();
        j.int("certs", self.certs as i64)
            .boolean("linked", self.linked)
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

/// 把 keybox 里的证书排成链：逐张校验 issuer == 下一张 subject，
/// 根 CN 含 "Key Attestation" 视为 Google 根。
pub fn analyze_xml(xml: &str) -> Chain {
    let ders = keybox_certs(xml);
    let certs: Vec<Cert> = ders.iter().filter_map(|d| parse(d)).collect();
    let mut linked = certs.len() >= 2;
    for w in certs.windows(2) {
        if w[0].issuer != w[1].subject {
            linked = false;
        }
    }
    let root = certs.last();
    let root_cn = root
        .map(|c| {
            if c.subject_cn.is_empty() {
                c.subject_display.clone()
            } else {
                c.subject_cn.clone()
            }
        })
        .unwrap_or_default();
    Chain {
        certs: certs.len(),
        linked,
        google_root: root_cn.contains("Key Attestation"),
        root_cn,
        leaf_cn: certs.first().map(|c| c.subject_cn.clone()).unwrap_or_default(),
        not_after: certs.first().map(|c| c.not_after).unwrap_or(0),
        items: certs
            .iter()
            .map(|c| {
                let name = if c.subject_cn.is_empty() { c.subject_display.clone() } else { c.subject_cn.clone() };
                (name, c.not_after)
            })
            .collect(),
    }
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
}
