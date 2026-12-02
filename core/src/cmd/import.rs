//! 一次性导入 TrickyStore 的配置：`target.txt` 名单 + `keybox.xml` 钥匙箱。
//!
//! 只做「拷贝进来」，不软链、不共用路径——共用同一个 keybox.xml 时两个模块会互相覆盖，
//! 这也是 TrickyStore 自己文档里提醒不要和其他模块共用目录的原因。
//! 默认只预览；`apply=1` 才真正写盘，且导入的 keybox 只进池、不自动切换（`use=1` 才切换）。

use std::fs;
use std::path::{Path, PathBuf};

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::{keybox, targets};

const DEFAULT_DIR: &str = "/data/adb/tricky_store";

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    if name != "import-ts" {
        return Err(Error::Unknown(format!("未知命令 {name}")));
    }
    let apply = args.flag("apply");
    let with_keybox = !matches!(args.get("keybox"), Some("0") | Some("false") | Some("no"));
    let use_now = args.flag("use");
    let dir = PathBuf::from(args.get("dir").unwrap_or(DEFAULT_DIR));
    let target_file = dir.join("target.txt");
    let keybox_file = dir.join("keybox.xml");

    if !target_file.exists() && !(with_keybox && keybox_file.exists()) {
        return Err(Error::Usage(format!(
            "没找到 TrickyStore 配置（{} 与 {} 都不存在），用 dir= 指到真实目录",
            target_file.display(),
            keybox_file.display()
        )));
    }

    let wanted = if target_file.exists() { read_targets(&target_file)? } else { Vec::new() };
    let deny: std::collections::BTreeSet<String> = targets::read_deny(paths).into_iter().collect();
    let denied: Vec<String> = wanted.iter().filter(|p| deny.contains(*p)).cloned().collect();
    let wanted: Vec<String> = wanted.into_iter().filter(|p| !deny.contains(p)).collect();

    let current = targets::read_list(paths);
    let mut added: Vec<String> = Vec::new();
    let mut already = 0usize;
    for pkg in &wanted {
        if current.iter().any(|x| x == pkg) {
            already += 1;
        } else {
            added.push(pkg.clone());
        }
    }

    // keybox 先校验再拷：池里只留解析得了的整链。
    let mut keybox_note = String::new();
    let mut keybox_ok = false;
    let mut keybox_name = String::new();
    if with_keybox && keybox_file.exists() {
        let bytes = fs::read(&keybox_file).unwrap_or_default();
        let text = String::from_utf8_lossy(&bytes);
        keybox_ok = text.contains("<Keybox") || text.contains("<keybox");
        if !keybox_ok {
            keybox_note = "keybox.xml 里没有 <Keybox> 节点，跳过".into();
        } else if apply {
            let sha = crate::sha256::digest_hex(&bytes);
            // 池里已有同内容：沿用现有文件名。直接再 save 一遍会按 name_hint
            // 把正在生效的那份改名（用户看到「integ… 变成 tricky-store」）。
            let existing = keybox::pool(paths).into_iter().find(|e| e.sha == sha);
            if let Some(e) = existing {
                keybox_name = e.name;
                keybox_note = "池里已经有同样的 keybox，沿用现有文件名".into();
            } else {
                match keybox::save_file(
                    paths,
                    &keybox_file.display().to_string(),
                    Some("tricky-store"),
                ) {
                    Ok(_) => {
                        keybox_name = keybox::pool(paths)
                            .into_iter()
                            .find(|e| e.sha == sha)
                            .map(|e| e.name)
                            .unwrap_or_default();
                    }
                    Err(e) => {
                        keybox_ok = false;
                        keybox_note = format!("keybox.xml 导入失败：{e}");
                    }
                }
            }
        }
    }

    if apply {
        if !added.is_empty() {
            let mut list = current.clone();
            list.extend(added.iter().cloned());
            list.sort();
            list.dedup();
            targets::write_list(paths, &list)?;
            targets::write_ever(paths, &list)?;
            targets::resolve_uids(paths)?;
        }
        if keybox_ok && use_now && !keybox_name.is_empty() {
            keybox::use_name(paths, &keybox_name, true, true)?;
        }
    }

    let mut out = J::obj();
    out.str("dir", &dir.display().to_string());
    out.obj_with("found", |f| {
        f.boolean("targets", target_file.exists());
        f.boolean("keybox", with_keybox && keybox_file.exists());
    });
    out.int("parsed", wanted.len() as i64);
    out.int("already", already as i64);
    out.int("targets", (current.len() + added.len()) as i64);
    out.arr_str("added", &added);
    out.arr_str("denied", &denied);
    out.obj_with("keybox", |k| {
        k.boolean("valid", keybox_ok);
        k.boolean("imported", apply && keybox_ok && !keybox_name.is_empty());
        k.str("name", &keybox_name);
        k.boolean("selected", apply && use_now && !keybox_name.is_empty());
        if !keybox_note.is_empty() {
            k.str("note", &keybox_note);
        }
    });
    out.boolean("applied", apply);
    if !apply {
        out.str(
            "hint",
            "这是预览。确认后加 apply=1 写入；导入的 keybox 只进池，用 keybox-use 或 use=1 才会切换",
        );
    }
    Ok(out)
}

/// 解析 `target.txt`：一行一个包名，允许 `#` 注释、`!`/`?` 标记与空白。
pub fn read_targets(path: &Path) -> Result<Vec<String>> {
    let text = fs::read_to_string(path).map_err(|e| Error::Io(format!("读 {}: {e}", path.display())))?;
    Ok(parse_targets(&text))
}

/// 包名誉词：非空、含点、不含路径分隔符与控制字符。
fn valid_pkg(pkg: &str) -> bool {
    !pkg.is_empty()
        && pkg.len() <= 128
        && pkg.contains('.')
        && !pkg.starts_with('.')
        && !pkg.ends_with('.')
        && !pkg.contains("..")
        && pkg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
}

pub fn parse_targets(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in text.lines() {
        let line = raw.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let token = line.split_whitespace().next().unwrap_or("");
        let pkg = token.trim_start_matches('!').trim_end_matches(['!', '?']).trim();
        if valid_pkg(pkg) && !out.iter().any(|x| x == pkg) {
            out.push(pkg.to_string());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tricky_store_target_lines() {
        let text = "# Tricky Store 名单\ncom.google.android.gms\n\ncom.android.vending!\ncom.example.app?  # 尾注释\nnot_a_pkg\n../evil\n";
        let v = parse_targets(text);
        assert_eq!(
            v,
            vec![
                "com.google.android.gms".to_string(),
                "com.android.vending".to_string(),
                "com.example.app".to_string()
            ]
        );
    }

    #[test]
    fn dry_run_reports_but_writes_nothing() {
        let root = std::env::temp_dir().join(format!("kl-import-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let ts = root.join("ts");
        fs::create_dir_all(&ts).unwrap();
        fs::write(ts.join("target.txt"), "com.example.app\ncom.google.android.gms\n").unwrap();
        fs::write(ts.join("keybox.xml"), "<Keybox><Key algorithm=\"ecdsa\"/></Keybox>").unwrap();
        let home = root.join("home");
        fs::create_dir_all(&home).unwrap();
        let paths = Paths { moddir: root.join("moddir"), home: home.clone(), ks: root.join("ks") };

        let raw = vec![format!("dir={}", ts.display())];
        let args = Args::parse(&raw);
        let out = run("import-ts", &args, &paths).unwrap().finish();
        assert!(out.contains("\"applied\":false"), "{out}");
        assert!(out.contains("com.example.app"), "{out}");
        assert!(!home.join("targets").exists(), "预览不该写名单");
        assert!(!home.join("keyboxes").exists(), "预览不该拷 keybox");
    }
}
