use mso_shell_core::fs_jail::is_sensitive_path;
use std::path::Path;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub enum Actor {
    Owner,
    OtherOwner,
    Viewer,
}

#[derive(Clone, Copy)]
pub enum Op {
    Mkdir,
    Write(&'static str),
}

impl Op {
    pub(super) fn action(self) -> &'static str {
        match self {
            Self::Mkdir => "mkdir",
            Self::Write(_) => "write",
        }
    }
}

#[derive(Clone, Copy)]
pub struct Intent {
    pub id: u64,
    pub actor: Actor,
    pub leaf: &'static str,
    pub op: Op,
}

impl Intent {
    pub(super) fn valid(self) -> bool {
        !is_sensitive_path(Path::new(self.leaf))
            && matches!(self.leaf, "alpha" | "beta" | "gamma")
            && !matches!(self.op, Op::Write(data) if data.len() > 4096)
    }
}
