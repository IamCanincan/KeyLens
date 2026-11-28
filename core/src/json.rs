//! 最小 JSON 构造器：只负责输出（不解析），字段顺序稳定，便于契约测试。
//!
//! 用法：
//! ```
//! let mut j = J::obj();
//! j.str("name", "x").int("count", 3);
//! j.obj_with("child", |c| { c.boolean("ok", true); });
//! let text = j.finish();
//! ```

pub struct J {
    buf: String,
    /// 每层容器：true 表示已经写过元素（下一个元素前要加逗号）。
    stack: Vec<bool>,
    closer: char,
}

impl J {
    pub fn obj() -> J {
        J { buf: String::from("{"), stack: vec![false], closer: '}' }
    }

    pub fn arr() -> J {
        J { buf: String::from("["), stack: vec![false], closer: ']' }
    }

    fn sep(&mut self) {
        let last = self.stack.last_mut().expect("json: empty stack");
        if *last {
            self.buf.push(',');
        } else {
            *last = true;
        }
    }

    fn key(&mut self, k: &str) {
        self.sep();
        esc_into(&mut self.buf, k);
        self.buf.push(':');
    }

    pub fn str(&mut self, k: &str, v: &str) -> &mut J {
        self.key(k);
        esc_into(&mut self.buf, v);
        self
    }

    pub fn opt(&mut self, k: &str, v: Option<&str>) -> &mut J {
        match v {
            Some(x) => self.str(k, x),
            None => self.null(k),
        }
    }

    pub fn int(&mut self, k: &str, v: i64) -> &mut J {
        self.key(k);
        self.buf.push_str(&v.to_string());
        self
    }

    pub fn uint(&mut self, k: &str, v: u64) -> &mut J {
        self.key(k);
        self.buf.push_str(&v.to_string());
        self
    }

    pub fn opt_int(&mut self, k: &str, v: Option<i64>) -> &mut J {
        match v {
            Some(x) => self.int(k, x),
            None => self.null(k),
        }
    }

    pub fn boolean(&mut self, k: &str, v: bool) -> &mut J {
        self.key(k);
        self.buf.push_str(if v { "true" } else { "false" });
        self
    }

    pub fn null(&mut self, k: &str) -> &mut J {
        self.key(k);
        self.buf.push_str("null");
        self
    }

    /// 插入一段已经序列化好的 JSON（调用方保证合法）。
    pub fn raw(&mut self, k: &str, raw: &str) -> &mut J {
        self.key(k);
        self.buf.push_str(raw);
        self
    }

    pub fn arr_str(&mut self, k: &str, v: &[String]) -> &mut J {
        self.key(k);
        self.buf.push('[');
        for (i, s) in v.iter().enumerate() {
            if i > 0 {
                self.buf.push(',');
            }
            esc_into(&mut self.buf, s);
        }
        self.buf.push(']');
        self
    }

    pub fn arr_int(&mut self, k: &str, v: &[i64]) -> &mut J {
        self.key(k);
        self.buf.push('[');
        for (i, n) in v.iter().enumerate() {
            if i > 0 {
                self.buf.push(',');
            }
            self.buf.push_str(&n.to_string());
        }
        self.buf.push(']');
        self
    }

    /// 嵌套对象：闭包里用同一套字段方法，语法上不会漏写括号。
    pub fn obj_with(&mut self, k: &str, f: impl FnOnce(&mut J)) -> &mut J {
        self.key(k);
        self.buf.push('{');
        self.stack.push(false);
        f(self);
        self.stack.pop();
        self.buf.push('}');
        self
    }

    pub fn arr_with(&mut self, k: &str, f: impl FnOnce(&mut J)) -> &mut J {
        self.key(k);
        self.buf.push('[');
        self.stack.push(false);
        f(self);
        self.stack.pop();
        self.buf.push(']');
        self
    }

    /// 数组元素（只在 `arr_with` 内部用）。
    pub fn push_str(&mut self, v: &str) -> &mut J {
        self.sep();
        esc_into(&mut self.buf, v);
        self
    }

    pub fn push_raw(&mut self, raw: &str) -> &mut J {
        self.sep();
        self.buf.push_str(raw);
        self
    }

    pub fn finish(mut self) -> String {
        self.buf.push(self.closer);
        self.buf
    }
}

fn esc_into(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    use super::J;

    #[test]
    fn nested_and_escaped() {
        let mut j = J::obj();
        j.str("a", "x\"y\n").int("n", -3).boolean("t", true);
        j.obj_with("o", |o| {
            o.str("k", "v");
        });
        j.arr_str("l", &["p".to_string(), "q".to_string()]);
        j.arr_with("objs", |a| {
            let mut inner = J::obj();
            inner.int("i", 1);
            a.push_raw(&inner.finish());
        });
        assert_eq!(
            j.finish(),
            r#"{"a":"x\"y\n","n":-3,"t":true,"o":{"k":"v"},"l":["p","q"],"objs":[{"i":1}]}"#
        );
    }

    #[test]
    fn empty_object() {
        assert_eq!(J::obj().finish(), "{}");
        assert_eq!(J::arr().finish(), "[]");
    }
}
