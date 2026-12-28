//! Systems without Linux descriptors never open a file here; Bun answers.

use super::{FileAnswer, FileError, FilePolicy};
use crate::proxy::ProxyResponse;

#[derive(Default)]
pub(super) struct Streams;

pub struct StreamSlot;

impl Streams {
    pub(super) fn admit(self: &std::sync::Arc<Self>, _reader: &str) -> Option<StreamSlot> {
        None
    }
}

pub enum FileStream {}

impl FileStream {
    pub(crate) fn send(self, _stream: &mut std::net::TcpStream) -> std::io::Result<()> {
        match self {}
    }

    pub fn into_reply(self) -> std::io::Result<ProxyResponse> {
        match self {}
    }
}

pub(super) fn answer(
    _policy: &FilePolicy,
    _requested: &str,
    _range: Option<&str>,
    slot: StreamSlot,
) -> Result<FileAnswer, FileError> {
    Ok(FileAnswer::Bun(Some(slot)))
}
