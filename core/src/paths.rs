//! 运行时路径：唯一来源是 `schema/paths.json`（由 `tools/gen.mjs` 生成本文件）。
//!
//! 测试与台架通过环境变量把三个根重定向到临时目录：
//!   KEYLENS_MODDIR / KEYLENS_HOME / KEYLENS_KS

use std::env;
use std::path::{Path, PathBuf};

use crate::gen::paths::{FileSpec, Scope, FILES, ROOT_HOME, ROOT_KS, ROOT_MODDIR};

#[derive(Clone, Debug)]
pub struct Paths {
    pub moddir: PathBuf,
    pub home: PathBuf,
    pub ks: PathBuf,
}

impl Paths {
    pub fn load() -> Paths {
        Paths {
            moddir: root_from_env("KEYLENS_MODDIR", ROOT_MODDIR),
            home: root_from_env("KEYLENS_HOME", ROOT_HOME),
            ks: root_from_env("KEYLENS_KS", ROOT_KS),
        }
    }

    pub fn root(&self, scope: Scope) -> &Path {
        match scope {
            Scope::Home => &self.home,
            Scope::Ks => &self.ks,
            Scope::Moddir => &self.moddir,
        }
    }

    pub fn path_for(&self, scope: Scope, name: &str) -> PathBuf {
        let mut p = self.root(scope).to_path_buf();
        // name 里允许有 '/'（例如 bin/keylens-core）。
        for part in name.split('/').filter(|s| !s.is_empty() && *s != ".") {
            p.push(part);
        }
        p
    }

    /// 按 schema 里的 id 取路径；未知 id 是程序员错误，直接 panic（测试会覆盖全部 id）。
    pub fn file(&self, id: &str) -> PathBuf {
        match spec(id) {
            Some(f) => self.path_for(f.scope, f.name),
            None => panic!("paths: unknown file id `{id}`"),
        }
    }
}

pub fn spec(id: &str) -> Option<&'static FileSpec> {
    FILES.iter().find(|f| f.id == id)
}

fn root_from_env(key: &str, default: &str) -> PathBuf {
    match env::var(key) {
        Ok(v) if !v.is_empty() => PathBuf::from(v),
        _ => PathBuf::from(default),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gen::paths::FILES;

    #[test]
    fn every_spec_resolves() {
        let p = Paths::load();
        for f in FILES {
            let path = p.file(f.id);
            assert!(path.ends_with(f.name.replace('/', std::path::MAIN_SEPARATOR_STR)));
        }
    }

    #[test]
    fn roots_are_distinct_and_absolute() {
        let p = Paths::load();
        assert!(p.home.is_absolute());
        assert!(p.ks.is_absolute());
        assert_ne!(p.home, p.ks);
        assert!(p.file("seed").ends_with(".kl-seed"));
    }
}
