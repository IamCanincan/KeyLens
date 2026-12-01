//! `theme`：读系统动态取色（Material You）的角色色。
//!
//! Android 12+ 把壁纸生成的那套颜色塞进一个「fabricated overlay」（`com.android.systemui:dynamic`），
//! 目标包是 `android`，资源名形如 `system_primary_light` / `system_surface_container_high_dark`。
//! `dumpsys overlay --verbose` 会把这张映射表连着资源名一起打出来：
//!
//! ```text
//! 0x0106005e -> color 0xffaad6fe (color/system_primary_container_light)
//! ```
//!
//! 我们只做文本解析，不碰资源表二进制：拿到 `#RRGGBB` 就能在 WebUI 里还原系统配色。

use crate::error::Result;
use crate::json::J;
use crate::paths::Paths;
use std::process::Command;

const DYNAMIC_OVERLAY: &str = ":dynamic";
const DUMPSYS: &str = "dumpsys";

/// 一次解析的结果：亮色与暗色两组角色色（角色名用 kebab-case，与 CSS 变量同名）。
#[derive(Default, Debug, PartialEq)]
pub struct Roles {
    pub light: Vec<(String, String)>,
    pub dark: Vec<(String, String)>,
}

fn dumpsys(args: &[&str]) -> Option<String> {
    let out = Command::new(DUMPSYS).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// 从一行里取出 `(角色名, #RRGGBB)`，形如
/// `0x0106005e -> color 0xffaad6fe (color/system_primary_container_light)`。
fn parse_line(line: &str) -> Option<(&'static str, String, String)> {
    let marker = "-> color 0x";
    let at = line.find(marker)? + marker.len();
    let hex = line.get(at..at + 8)?;
    if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let name_at = line.find("(color/system_")? + "(color/system_".len();
    let rest = line.get(name_at..)?;
    let end = rest.find(')')?;
    let name = &rest[..end];
    let (stem, side) = if let Some(s) = name.strip_suffix("_light") {
        (s, "light")
    } else if let Some(s) = name.strip_suffix("_dark") {
        (s, "dark")
    } else {
        return None;
    };
    if stem.is_empty() {
        return None;
    }
    let role = stem.replace('_', "-");
    let rgb = format!("#{}", &hex[2..]);
    Some((side, role, rgb))
}

/// 解析 `dumpsys overlay --verbose` 的全文，只收 dynamic 覆盖层那一段。
pub fn parse_dump(text: &str) -> Roles {
    let mut roles = Roles::default();
    let mut in_dynamic = false;
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("IDMAP OF ") {
            in_dynamic = rest.trim().contains(DYNAMIC_OVERLAY);
            continue;
        }
        if !in_dynamic {
            continue;
        }
        if let Some((side, role, rgb)) = parse_line(trimmed) {
            let slot = if side == "light" {
                &mut roles.light
            } else {
                &mut roles.dark
            };
            if !slot.iter().any(|(k, _)| *k == role) {
                slot.push((role, rgb));
            }
        }
    }
    roles.light.sort_by(|a, b| a.0.cmp(&b.0));
    roles.dark.sort_by(|a, b| a.0.cmp(&b.0));
    roles
}

fn put_map(j: &mut J, key: &str, pairs: &[(String, String)]) {
    let pairs = pairs.to_vec();
    j.obj_with(key, |o| {
        for (k, v) in &pairs {
            o.str(k, v);
        }
    });
}

pub fn run(_paths: &Paths) -> Result<J> {
    let mut text = dumpsys(&["overlay", "--verbose"]).unwrap_or_default();
    let mut roles = parse_dump(&text);
    if roles.light.is_empty() && roles.dark.is_empty() {
        // 全量 dump 里没找到（有的 ROM 只给指定覆盖层打的详细版），再指着名字要一次。
        text = dumpsys(&["overlay", "--verbose", "com.android.systemui:dynamic"]).unwrap_or_default();
        roles = parse_dump(&text);
    }
    let dynamic = !roles.light.is_empty() || !roles.dark.is_empty();
    let mut j = J::obj();
    j.boolean("dynamic", dynamic);
    if dynamic {
        j.str("source", "com.android.systemui:dynamic");
        j.uint("roles", (roles.light.len() + roles.dark.len()) as u64);
        put_map(&mut j, "light", &roles.light);
        put_map(&mut j, "dark", &roles.dark);
    } else {
        j.str(
            "reason",
            "系统没有开启动态取色（没有 com.android.systemui:dynamic 覆盖层）",
        );
    }
    Ok(j)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DUMP: &str = "\
IDMAP OF com.android.systemui-accent-PefZ
Mapping:
    0x01060001 -> color 0xffff0000 (color/system_accent1_40)
IDMAP OF com.android.systemui:dynamic
Paths:
    target path  : /system/framework/framework-res.apk
Mapping:
    0x0106005e -> color 0xffaad6fe (color/system_primary_container_light)
    0x01060060 -> color 0xff366385 (color/system_primary_light)
    0x0106006e -> color 0xfff1f4f9 (color/system_surface_container_low_light)
    0x0106006f -> color 0xff101418 (color/system_surface_container_low_dark)
    0x01060070 -> color 0xff1a1c1e (color/system_primary_dark)
IDMAP OF com.example.other
    0x01060001 -> color 0xff00ff00 (color/system_primary_light)
";

    #[test]
    fn parses_dynamic_overlay_only() {
        let roles = parse_dump(DUMP);
        assert_eq!(roles.light.len(), 3);
        assert_eq!(roles.dark.len(), 2);
        assert_eq!(
            roles.light[0],
            ("primary".to_string(), "#366385".to_string())
        );
        assert_eq!(
            roles.light[1],
            ("primary-container".to_string(), "#aad6fe".to_string())
        );
        assert_eq!(
            roles.dark[1],
            ("surface-container-low".to_string(), "#101418".to_string())
        );
    }

    #[test]
    fn ignores_lines_without_role_name() {
        let roles = parse_dump("IDMAP OF com.android.systemui:dynamic\n0x01060001 -> color 0xffff0000 (color/accent)\n");
        assert!(roles.light.is_empty() && roles.dark.is_empty());
    }
}
