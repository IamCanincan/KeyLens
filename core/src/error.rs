//! 统一错误模型。退出码只有四种含义，不再「exit 2 三种意思」：
//!   0 成功（业务失败也在 JSON 里，ok=false）
//!   1 运行时失败（IO、状态不一致）
//!   2 参数错误
//!   3 未知命令 / 未实现（壳可据此回落到 legacy）
use std::fmt;

#[derive(Debug)]
pub enum Error {
    Usage(String),
    Unknown(String),
    NotImplemented(String),
    Io(String),
    NotFound(String),
    BadState(String),
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Error::Usage(_) => "E_USAGE",
            Error::Unknown(_) => "E_UNKNOWN_COMMAND",
            Error::NotImplemented(_) => "E_NOT_IMPLEMENTED",
            Error::Io(_) => "E_IO",
            Error::NotFound(_) => "E_NOT_FOUND",
            Error::BadState(_) => "E_BAD_STATE",
        }
    }

    pub fn message(&self) -> String {
        match self {
            Error::Usage(m)
            | Error::Unknown(m)
            | Error::NotImplemented(m)
            | Error::Io(m)
            | Error::NotFound(m)
            | Error::BadState(m) => m.clone(),
        }
    }

    pub fn exit_code(&self) -> i32 {
        match self {
            Error::Usage(_) => 2,
            Error::Unknown(_) | Error::NotImplemented(_) => 3,
            Error::Io(_) | Error::NotFound(_) | Error::BadState(_) => 1,
        }
    }

    pub fn io(context: impl AsRef<str>, e: std::io::Error) -> Error {
        Error::Io(format!("{}: {e}", context.as_ref()))
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code(), self.message())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
