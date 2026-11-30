//! keylens-core：KeyLens v5 的唯一命令实现。
//!
//! 契约（见 docs/v5/ARCH.md）：
//!   成功  {"ok":true,"api":5,"version":"5.0.0","data":{…}}
//!   失败  {"ok":false,"api":5,"version":"5.0.0","error":{"code":"E_…","message":"…"}}
//! 退出码 0 成功 / 1 运行时 / 2 参数 / 3 未知或未实现（壳回落 legacy）。

mod b64;
mod boot;
mod cmd;
mod error;
mod fingerprints;
mod gen;
mod identity;
mod json;
mod keybox;
mod keys;
mod net;
mod paths;
mod pi;
mod profiles;
mod props;
mod registry;
mod revoke;
mod rot;
mod sha256;
mod state;
mod sys;
mod targets;
mod x509;

use crate::error::Error;
use crate::json::J;
use crate::paths::Paths;
use crate::registry::{API, VERSION};

fn main() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    std::process::exit(run(&argv));
}

fn run(argv: &[String]) -> i32 {
    if argv.is_empty() {
        return fail(&Error::Usage(
            "用法: keylens-core <命令> [k=v ...]；命令表见 `keylens-core contract`".into(),
        ));
    }
    let name = argv[0].as_str();
    match name {
        "help" | "--help" | "-h" => {
            return fail(&Error::Usage(
                "用法: keylens-core <命令> [k=v ...]；命令表见 `keylens-core contract`".into(),
            ))
        }
        _ => {}
    }
    let args = cmd::Args::parse(&argv[1..]);
    let paths = Paths::load();
    match cmd::dispatch(name, args, &paths) {
        Ok(data) => {
            emit_ok(data);
            0
        }
        Err(e) => fail(&e),
    }
}

fn emit_ok(data: J) {
    let mut root = J::obj();
    root.boolean("ok", true)
        .int("api", API as i64)
        .str("version", VERSION)
        .raw("data", &data.finish());
    write_line(&root.finish());
}

fn fail(e: &Error) -> i32 {
    let mut err = J::obj();
    err.str("code", e.code()).str("message", &e.message());
    let mut root = J::obj();
    root.boolean("ok", false)
        .int("api", API as i64)
        .str("version", VERSION)
        .raw("error", &err.finish());
    write_line(&root.finish());
    e.exit_code()
}

/// 写一行到 stdout。读端提前关掉（`| head`）时 `println!` 会因为 EPIPE 直接 panic，
/// 这里吞掉写错误，让进程正常退出。
fn write_line(line: &str) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = out.write_all(line.as_bytes());
    let _ = out.write_all(b"\n");
    let _ = out.flush();
}
