use crate::read_cmds::value_span;

pub fn tricky_patch_rows(text: &str) -> Vec<(String, String, String, String)> {
    let mut sections = vec![("global", Vec::new())];
    let mut current = 0;
    for line in text.lines().map(tricky_line).filter(|line| !line.is_empty()) {
        if let Some(name) = tricky_section(line) {
            if let Some(index) = sections.iter().position(|(scope, _)| *scope == name) {
                current = index;
            } else {
                current = sections.len();
                sections.push((name, Vec::new()));
            }
        } else {
            sections[current].1.push(line);
        }
    }
    sections.into_iter().filter_map(|(scope, lines)| {
        let mut fields = std::collections::HashMap::new();
        if let [line] = lines.as_slice() {
            if !line.contains('=') { fields.insert("all".to_string(), *line); }
        }
        for line in lines {
            if let Some((key, value)) = line.split_once('=') {
                fields.insert(key.trim().to_ascii_lowercase(), value.trim());
            }
        }
        let get = |key| fields.get(key).or_else(|| fields.get("all")).filter(|value| !value.is_empty()).unwrap_or(&"-").to_string();
        let (system, vendor, boot) = (get("system"), get("vendor"), get("boot"));
        (system != "-" || vendor != "-" || boot != "-").then(|| (scope.to_string(), system, vendor, boot))
    }).collect()
}

pub fn tricky_line(line: &str) -> &str {
    line.split('#').next().unwrap_or_default().trim()
}

pub fn tricky_section(line: &str) -> Option<&str> {
    let name = line.strip_prefix('[')?.strip_suffix(']')?;
    (!name.is_empty() && !name.contains(']')).then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tricky_applies_shorthand_and_partition_overrides() {
        let rows = tricky_patch_rows("20241101 # global\n[com.a] # app\nSYSTEM=202501\nall=20250201\n[com.b]\nprop\n[com.a]\nBOOT=no\n");
        let normalized: Vec<_> = rows.iter().map(|(scope, system, vendor, boot)| (scope.as_str(), system.as_str(), vendor.as_str(), boot.as_str())).collect();
        assert_eq!(normalized, [
            ("global", "20241101", "20241101", "20241101"),
            ("com.a", "202501", "20250201", "no"),
            ("com.b", "prop", "prop", "prop"),
        ]);
    }

    #[test]
    fn omk_ignores_comments_and_accepts_literal_strings() {
        let source = b"version = 1\r\nscoop = [ # ] \"ghost\"\r\n  'com.real', # [ \"ghost\"\r\n]\r\n[main]\r\nenabled = true\r\n";
        let (open, close, items) = omk_scoop(source).unwrap();
        assert_eq!(items, ["com.real"]);
        assert!(source[open..=close].ends_with(b"]"));
        let output = crate::read_cmds::omk_scoop_rewrite(source, &["com.new".to_string()]).unwrap();
        assert!(output.ends_with(b"]\r\n[main]\r\nenabled = true\r\n"));
        assert!(omk_scoop(b"scoop = ['com.one' 'com.two']\n").is_none());
    }
}

pub fn json_member(object: &[u8], key: &str) -> Option<(usize, usize, usize)> {
    let mut cursor = object.iter().position(|byte| !byte.is_ascii_whitespace())?;
    if object[cursor] != b'{' { return None; }
    cursor += 1;
    let mut found = None;
    loop {
        cursor += object.get(cursor..)?.iter().take_while(|byte| byte.is_ascii_whitespace()).count();
        match object.get(cursor)? {
            b'}' => return found,
            b'"' => {}
            _ => return None,
        }
        let (_, key_end) = value_span(object, cursor)?;
        let colon = key_end + 1 + object[key_end + 1..].iter().take_while(|byte| byte.is_ascii_whitespace()).count();
        if object.get(colon) != Some(&b':') { return None; }
        let (start, end) = value_span(object, colon + 1)?;
        if object.get(cursor + 1..key_end)? == key.as_bytes() {
            if found.is_some() { return None; }
            found = Some((cursor, start, end));
        }
        cursor = end + 1;
        cursor += object.get(cursor..)?.iter().take_while(|byte| byte.is_ascii_whitespace()).count();
        match object.get(cursor)? {
            b'}' => return found,
            b',' => cursor += 1,
            _ => return None,
        }
    }
}

pub fn teesim_profile(text: &[u8], profile: &str) -> Option<(usize, usize)> {
    let (_, start, end) = json_member(text, "profiles")?;
    let (_, profile_start, profile_end) = json_member(&text[start..=end], profile)?;
    (text[start + profile_start] == b'{').then_some((start + profile_start, start + profile_end))
}

pub fn teesim_apps(text: &[u8]) -> Option<(usize, usize, usize)> {
    let (start, end) = teesim_profile(text, "default")?;
    let (key, open, close) = json_member(&text[start..=end], "apps")?;
    (text[start + open] == b'[').then_some((start + key, start + open, start + close))
}

pub fn omk_scoop(text: &[u8]) -> Option<(usize, usize, Vec<String>)> {
    let mut offset = 0;
    for raw in text.split_inclusive(|byte| *byte == b'\n') {
        let line = std::str::from_utf8(raw).ok()?.trim_start_matches([' ', '\t']);
        if line.starts_with('[') { return None; }
        if let Some(value) = line.strip_prefix("scoop").map(str::trim_start).and_then(|line| line.strip_prefix('=')) {
            let value = value.trim_start();
            if !value.starts_with('[') { return None; }
            let open = offset + raw.len() - value.len();
            let (close, items) = toml_strings(text, open + 1)?;
            let tail = std::str::from_utf8(text.get(close + 1..)?.split(|byte| *byte == b'\n').next()?).ok()?.trim();
            return (tail.is_empty() || tail.starts_with('#')).then_some((open, close, items));
        }
        if !line.starts_with('#') && (line.contains("\"\"\"") || line.contains("'''")) { return None; }
        offset += raw.len();
    }
    None
}

fn toml_strings(text: &[u8], mut cursor: usize) -> Option<(usize, Vec<String>)> {
    let mut items = Vec::new();
    let mut expect_item = true;
    loop {
        match *text.get(cursor)? {
            byte if byte.is_ascii_whitespace() => cursor += 1,
            b'#' => cursor += text[cursor..].iter().position(|byte| *byte == b'\n')?,
            b']' => return Some((cursor, items)),
            b',' if !expect_item => { cursor += 1; expect_item = true; }
            delimiter @ (b'"' | b'\'') if expect_item => {
                cursor += 1;
                let mut value = Vec::new();
                loop {
                    let byte = *text.get(cursor)?;
                    cursor += 1;
                    match byte {
                        byte if byte == delimiter => break,
                        b'\n' | b'\r' => return None,
                        b'\\' if delimiter == b'"' => {
                            let escaped = *text.get(cursor)?;
                            cursor += 1;
                            match escaped {
                                b'"' | b'\\' => value.push(escaped),
                                _ => return None,
                            }
                        }
                        _ => value.push(byte),
                    }
                }
                items.push(String::from_utf8(value).ok()?);
                expect_item = false;
            }
            _ => return None,
        }
    }
}
