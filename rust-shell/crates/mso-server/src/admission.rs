//! One private Bun authority, no local counters. Drop the entire connection on
//! cancellation, ambiguity or loss after sending. Never retry a possible charge.
use axum::http::{header, HeaderMap, Method};
use nix::unistd::{getppid, Uid};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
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
    async fn exchange(&mut self, mut bytes: Vec<u8>, limit: u64) -> Option<Vec<u8>> {
        bytes.push(b'\n');
        self.output.write_all(&bytes).await.ok()?;
        let mut reply = Vec::new();
        (&mut self.input)
            .take(limit)
            .read_until(b'\n', &mut reply)
            .await
            .ok()?;
        if reply.last() != Some(&b'\n') || !self.input.buffer().is_empty() {
            return None;
        }
        Some(reply)
    }
}

pub(super) struct Authority {
    channel: Mutex<Option<Channel>>,
    pending: Semaphore,
}

impl Authority {
    pub(super) async fn serve(address: SocketAddr, app: axum::Router<Arc<Self>>) -> io::Result<()> {
        if !address.ip().is_loopback() {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let parent = nix::unistd::getppid();
        let authority = Authority::from_parent()?;
        let app = app
            .fallback(crate::routes::not_ported)
            .with_state(authority);
        let listener = tokio::net::TcpListener::bind(address).await?;
        // Do not leave an orphan listener when the paired launcher disappears.
        axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                while nix::unistd::getppid() == parent {
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                }
            })
            .await
    }

    fn from_parent() -> io::Result<Arc<Self>> {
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
        self.submit(
            256,
            |id| Request {
                id,
                method: method.as_str(),
                path,
                host,
                cookie: &cookie,
            },
            |id, reply| {
                let msg: Reply = serde_json::from_slice(reply).ok()?;
                if msg.id != id {
                    return None;
                }
                match (msg.status, msg.checked_at) {
                    (200, Some(time)) if timestamp(&time) => Some(Decision::Granted(time)),
                    (401, None) => Some(Decision::Unauthorized),
                    (429, None) => Some(Decision::Limited),
                    _ => None,
                }
            },
        )
        .await
    }

    // The typed parser must validate the id and the route's own reply schema
    // before the single shared channel is returned to the next waiter.
    pub(super) async fn submit<T: Serialize, V>(
        &self,
        limit: u64,
        build: impl FnOnce(u64) -> T,
        parse: impl FnOnce(u64, &[u8]) -> Option<V>,
    ) -> Option<V> {
        let _permit = self.pending.try_acquire().ok()?;
        tokio::time::timeout(Duration::from_secs(5), async {
            let mut guard = self.channel.lock().await;
            let mut channel = guard.take()?;
            let id = channel.id.checked_add(1)?;
            channel.id = id;
            let bytes = serde_json::to_vec(&build(id)).ok()?;
            let reply = channel.exchange(bytes, limit).await?;
            let decision = parse(id, &reply)?;
            *guard = Some(channel);
            Some(decision)
        })
        .await
        .ok()?
    }
}

#[cfg(test)]
mod tests;
