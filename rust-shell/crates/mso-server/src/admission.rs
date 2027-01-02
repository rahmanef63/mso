//! One private Bun authority, no local counters. Drop the entire connection on
//! cancellation, ambiguity or loss after sending. Never retry a possible charge.
use axum::http::{header, HeaderMap, Method};
use nix::unistd::{getppid, Uid};
use serde::{Deserialize, Serialize};
use std::{io, os::fd::AsFd, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::UnixStream,
    sync::{Mutex, Semaphore},
};

#[derive(Serialize)]
struct Request<'a> {
    id: u64,
    path: &'a str,
    method: &'a str,
    host: &'a str,
    cookie: &'a str,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Reply {
    id: u64,
    status: u16,
    checked_at: Option<String>,
}

pub(super) enum Decision {
    Granted(String),
    Unauthorized,
    Limited,
}

struct Channel {
    input: BufReader<UnixStream>,
    output: UnixStream,
    id: u64,
}

fn inherited(fd: impl AsFd) -> io::Result<UnixStream> {
    let socket = std::os::unix::net::UnixStream::from(fd.as_fd().try_clone_to_owned()?);
    socket.set_nonblocking(true)?;
    let stream = UnixStream::from_std(socket)?;
    let peer = stream.peer_cred()?;
    if peer.uid() != Uid::effective().as_raw() || peer.pid() != Some(getppid().as_raw()) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(stream)
}

fn timestamp(s: &str) -> bool {
    s.len() == 24
        && s.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            10 => b == b'T',
            13 | 16 => b == b':',
            19 => b == b'.',
            23 => b == b'Z',
            _ => b.is_ascii_digit(),
        })
}

impl Channel {
    async fn exchange(
        &mut self,
        path: &str,
        method: &Method,
        host: &str,
        cookie: &str,
    ) -> Option<Decision> {
        self.id = self.id.checked_add(1)?;
        let mut bytes = serde_json::to_vec(&Request {
            id: self.id,
            path,
            method: method.as_str(),
            host,
            cookie,
        })
        .ok()?;
        bytes.push(b'\n');
        self.output.write_all(&bytes).await.ok()?;
        let mut reply = Vec::new();
        (&mut self.input)
            .take(256)
            .read_until(b'\n', &mut reply)
            .await
            .ok()?;
        if reply.last() != Some(&b'\n') || !self.input.buffer().is_empty() {
            return None;
        }
        let msg: Reply = serde_json::from_slice(&reply).ok()?;
        if msg.id != self.id {
            return None;
        }
        match (msg.status, msg.checked_at) {
            (200, Some(time)) if timestamp(&time) => Some(Decision::Granted(time)),
            (401, None) => Some(Decision::Unauthorized),
            (429, None) => Some(Decision::Limited),
            _ => None,
        }
    }
}

pub(super) struct Authority {
    channel: Mutex<Option<Channel>>,
    pending: Semaphore,
}

impl Authority {
    pub(super) fn from_parent() -> io::Result<Arc<Self>> {
        Ok(Arc::new(Self::new(
            inherited(io::stdin())?,
            inherited(io::stdout())?,
        )))
    }

    fn new(input: UnixStream, output: UnixStream) -> Self {
        Self {
            channel: Mutex::new(Some(Channel {
                input: BufReader::new(input),
                output,
                id: 0,
            })),
            pending: Semaphore::new(64),
        }
    }

    pub(super) async fn decide(
        &self,
        path: &str,
        method: &Method,
        headers: &HeaderMap,
    ) -> Option<Decision> {
        let _permit = self.pending.try_acquire().ok()?;
        let host = headers.get(header::HOST)?.to_str().ok()?;
        if host.is_empty() || host.len() > 255 || headers.get_all(header::HOST).iter().count() != 1
        {
            return None;
        }
        let cookie = headers
            .get_all(header::COOKIE)
            .iter()
            .map(|v| v.to_str())
            .collect::<Result<Vec<_>, _>>()
            .ok()?
            .join("; ");
        if cookie.len() > 16384 {
            return None;
        }
        tokio::time::timeout(Duration::from_secs(5), async {
            let mut guard = self.channel.lock().await;
            let mut channel = guard.take()?;
            let decision = channel.exchange(path, method, host, &cookie).await?;
            *guard = Some(channel);
            Some(decision)
        })
        .await
        .ok()?
    }
}

#[cfg(test)]
mod tests;
