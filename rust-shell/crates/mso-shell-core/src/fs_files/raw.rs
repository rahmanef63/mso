//! `GET /api/v1/fs/raw`: the bytes of a file for images, video, audio and PDF, as
//! `app/api/v1/fs/raw/handler.ts` sends them. Thumbnails stay with Bun.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read, Seek as _, SeekFrom, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::{json, open_file, FileAnswer, FileError, FilePolicy};
use crate::http::write_native_response_with_len;
use crate::proxy::ProxyResponse;

const MAX_RESPONSE_BYTES: u64 = 32 * 1024 * 1024;
const PER_READER: usize = 4;
const IN_ALL: usize = 16;
/// Longest wait for a client that stopped reading, and longest life of one answer.
const IDLE: Duration = Duration::from_secs(10);
const TOTAL: Duration = Duration::from_secs(60);

/// `readAdmission(4, 16)`: open files by device. Thumbnails that Bun makes count too.
#[derive(Default)]
pub(super) struct Streams(Mutex<HashMap<String, usize>>);

impl Streams {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, usize>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn admit(self: &Arc<Self>, reader: &str) -> Option<StreamSlot> {
        let mut active = self.lock();
        if active.values().sum::<usize>() >= IN_ALL || active.get(reader).is_some_and(|open| *open >= PER_READER) {
            return None;
        }
        *active.entry(reader.to_owned()).or_default() += 1;
        Some(StreamSlot { streams: Arc::clone(self), reader: reader.to_owned() })
    }
}

/// One open file of one device, given back when it is dropped.
pub struct StreamSlot {
    streams: Arc<Streams>,
    reader: String,
}

impl Drop for StreamSlot {
    fn drop(&mut self) {
        let mut active = self.streams.lock();
        if let Some(open) = active.get_mut(&self.reader) {
            *open -= 1;
            if *open == 0 {
                active.remove(&self.reader);
            }
        }
    }
}

/// A part of an opened file on its way to the client.
pub struct FileStream {
    status: u16,
    content_type: &'static str,
    headers: Vec<(String, String)>,
    file: File,
    len: u64,
    _slot: StreamSlot,
}

impl FileStream {
    /// Sends the file. When a client stalls or the file shrinks, the connection closes before
    /// the announced length, so the client can tell that the end is missing.
    pub(crate) fn send(self, stream: &mut TcpStream) -> io::Result<()> {
        let until = Instant::now() + TOTAL;
        stream.set_write_timeout(Some(IDLE))?;
        write_native_response_with_len(stream, self.status, self.content_type, &self.headers, self.len as usize, &[])?;
        let mut body = self.file.take(self.len);
        let mut chunk = vec![0; 64 * 1024];
        loop {
            let count = body.read(&mut chunk)?;
            if count == 0 {
                return Ok(());
            }
            let left = until.checked_duration_since(Instant::now()).filter(|left| !left.is_zero());
            let left = left.ok_or(io::ErrorKind::TimedOut)?;
            stream.set_write_timeout(Some(left.min(IDLE)))?;
            stream.write_all(&chunk[..count])?;
        }
    }

    /// The whole answer in memory, for a server that does not write to the socket itself.
    pub fn into_reply(self) -> io::Result<ProxyResponse> {
        let mut body = Vec::with_capacity(self.len as usize);
        self.file.take(self.len).read_to_end(&mut body)?;
        Ok(ProxyResponse { status: self.status, content_type: self.content_type.into(), extra_headers: self.headers, body })
    }
}

pub(super) fn answer(
    policy: &FilePolicy,
    requested: &str,
    range: Option<&str>,
    slot: StreamSlot,
) -> Result<FileAnswer, FileError> {
    let (real, mut file, size) = open_file(policy, requested)?;
    let mut headers = vec![
        ("X-MSO-Native-Handler".into(), "fs_files".into()),
        ("Cache-Control".into(), "no-store".into()),
        ("Accept-Ranges".into(), "bytes".into()),
    ];
    let content_type = mime_for(&real);
    if content_type == "image/svg+xml" {
        headers.push(("Content-Security-Policy".into(), "sandbox".into()));
    }
    let refuse = |status, error: &str| {
        let mut reply = json(status, format!(r#"{{"error":"{error}"}}"#));
        reply.extra_headers.push(("Content-Range".into(), format!("bytes */{size}")));
        reply.extra_headers.push(("Accept-Ranges".into(), "bytes".into()));
        Ok(FileAnswer::Reply(reply))
    };
    let (status, start, len) = match range {
        None if size > MAX_RESPONSE_BYTES => return refuse(413, "large files require a bounded byte range"),
        None => (200, 0, size),
        Some(range) => match parse_range(range, size) {
            None => return refuse(416, "invalid range"),
            Some((start, end)) => {
                headers.push(("Content-Range".into(), format!("bytes {start}-{end}/{size}")));
                (206, start, end - start + 1)
            }
        },
    };
    file.seek(SeekFrom::Start(start))?;
    Ok(FileAnswer::Stream(FileStream { status, content_type, headers, file, len, _slot: slot }))
}

/// One `bytes=` range within `size`, at most 32 MiB of it.
pub(super) fn parse_range(range: &str, size: u64) -> Option<(u64, u64)> {
    let (first, last) = range.strip_prefix("bytes=")?.split_once('-')?;
    let number = |digits: &str| {
        // More digits than fit are past the end of any file.
        digits.bytes().all(|b| b.is_ascii_digit()).then(|| digits.parse::<u64>().unwrap_or(u64::MAX))
    };
    let (start, end) = match (first, last) {
        ("", "") => return None,
        ("", suffix) => (size.saturating_sub(number(suffix)?), u64::MAX),
        (first, "") => (number(first)?, u64::MAX),
        (first, last) => (number(first)?, number(last)?),
    };
    let end = end.min(size.checked_sub(1)?);
    (start <= end).then(|| (start, end.min(start + MAX_RESPONSE_BYTES - 1)))
}

/// `mimeFor`. Passive media types only: anything else downloads instead of running on the
/// cockpit's own origin. Never add HTML or XML. A test keeps it equal to lib/host/fs.ts.
pub(super) fn mime_for(path: &str) -> &'static str {
    let extension = path.rsplit('.').next().unwrap_or_default().to_lowercase();
    match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "mp4" => "video/mp4",
        "m4v" => "video/x-m4v",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "ogv" => "video/ogg",
        "mpg" | "mpeg" => "video/mpeg",
        "3gp" => "video/3gpp",
        "wmv" => "video/x-ms-wmv",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "flac" => "audio/flac",
        "aiff" | "aif" => "audio/aiff",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/opus",
        "aac" => "audio/aac",
        "wma" => "audio/x-ms-wma",
        "pdf" => "application/pdf",
        "json" => "application/json",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}
