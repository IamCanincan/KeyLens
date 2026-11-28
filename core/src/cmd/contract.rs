//! `contract`：把注册表序列化给 WebUI（以及文档生成器）。
//!
//! 输出稳定形状：
//! {"api":5,"binary":"keylens-core","version":"5.0.0",
//!  "commands":[{"name","group","summary","args":[{"name","required","what"}],
//!               "writes":["targets",...],"page":"targets"}]}

use crate::error::Result;
use crate::json::J;
use crate::registry::{self, COMMANDS};

pub fn run() -> Result<J> {
    let mut d = J::obj();
    d.int("api", registry::API as i64)
        .str("binary", "keylens-core")
        .str("version", registry::VERSION);
    d.arr_with("commands", |arr| {
        for c in COMMANDS {
            let mut o = J::obj();
            o.str("name", c.name)
                .str("group", c.group)
                .str("summary", c.summary)
                .str("page", c.page);
            o.arr_with("args", |a| {
                for arg in c.args {
                    let mut ao = J::obj();
                    ao.str("name", arg.name)
                        .boolean("required", arg.required)
                        .str("what", arg.what);
                    a.push_raw(&ao.finish());
                }
            });
            o.arr_str("writes", &c.writes.iter().map(|s| s.to_string()).collect::<Vec<_>>());
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contract_mentions_every_command() {
        let text = run().unwrap().finish();
        for c in COMMANDS {
            assert!(text.contains(&format!("\"name\":\"{}\"", c.name)), "缺 {}", c.name);
        }
        assert!(text.contains("\"api\":5"));
    }
}
