//! Owner-only installation metadata.
mod http;
mod parse;
pub(crate) use http::routes;
pub(crate) use parse::{valid_id, Manifest};
#[cfg(test)]
mod tests;

use mso_session::{Check, Role};
use parse::{parse, Entry, MAX_BYTES};
use reqwest::{header, redirect, Client, Response};
use serde::Serialize;
use std::{
    future::Future,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::{Mutex, OnceCell};

const HOST: &str = "manef.dev";
const FRESH: Duration = Duration::from_secs(15 * 60);
const STALE: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Status {
    Remote,
    Stale,
    Unavailable,
}

#[derive(Clone, Serialize)]
pub struct Snapshot {
    status: Status,
    entries: Vec<Entry>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Denied {
    Unauthorized,
    OwnerRequired,
    AskBun,
}

#[derive(Default)]
struct State {
    last: Option<(Instant, Vec<Entry>)>,
    pending: Option<Arc<OnceCell<Snapshot>>>,
}

#[derive(Default)]
pub struct Catalog(Mutex<State>);

impl Catalog {
    pub async fn load(&self, check: &Check) -> Result<Snapshot, Denied> {
        self.load_with(check, Instant::now, fetch).await
    }

    async fn load_with<F: Future<Output = Option<Response>>>(
        &self,
        check: &Check,
        now: impl Fn() -> Instant,
        request: impl FnOnce() -> F,
    ) -> Result<Snapshot, Denied> {
        match check {
            Check::SignedIn(user) if user.role == Role::Owner => (),
            Check::SignedIn(_) => return Err(Denied::OwnerRequired),
            Check::SignedOut => return Err(Denied::Unauthorized),
            Check::AskBun(_) => return Err(Denied::AskBun),
        }
        let pending = {
            let mut state = self.0.lock().await;
            if let Some((at, entries)) = &state.last {
                if now().duration_since(*at) < FRESH {
                    return Ok(Snapshot {
                        status: Status::Remote,
                        entries: entries.clone(),
                    });
                }
            }
            state.pending.get_or_insert_with(Default::default).clone()
        };
        // A cancelled initializer leaves the cell available to the next owner.
        let snapshot = pending
            .get_or_init(|| async {
                let refresh = async { bounded(request().await?).await };
                let result = tokio::time::timeout(Duration::from_secs(4), refresh)
                    .await
                    .ok()
                    .flatten();
                let mut state = self.0.lock().await;
                state.pending = None;
                let time = now();
                if let Some(entries) = result {
                    state.last = Some((time, entries.clone()));
                    return Snapshot {
                        status: Status::Remote,
                        entries,
                    };
                }
                if let Some((at, entries)) = &state.last {
                    if time.duration_since(*at) < STALE {
                        return Snapshot {
                            status: Status::Stale,
                            entries: entries.clone(),
                        };
                    }
                }
                Snapshot {
                    status: Status::Unavailable,
                    entries: Vec::new(),
                }
            })
            .await;
        Ok(snapshot.clone())
    }
}

async fn fetch() -> Option<Response> {
    let addresses: Vec<_> = tokio::net::lookup_host((HOST, 443)).await.ok()?.collect();
    if addresses.is_empty()
        || addresses
            .iter()
            .any(|a| mso_infra::net::is_forbidden_address(a.ip()))
    {
        return None;
    }
    Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(redirect::Policy::none())
        .resolve_to_addrs(HOST, &addresses)
        .build()
        .ok()?
        .get(format!("https://{HOST}/catalog/v1.json"))
        .header(header::ACCEPT, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .send()
        .await
        .ok()
}

async fn bounded(mut response: Response) -> Option<Vec<Entry>> {
    if !response.status().is_success()
        || !response
            .headers()
            .get(header::CONTENT_TYPE)?
            .to_str()
            .ok()?
            .to_ascii_lowercase()
            .starts_with("application/json")
        || response
            .content_length()
            .is_some_and(|len| len > MAX_BYTES as u64)
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if chunk.len() > MAX_BYTES - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    parse(&bytes)
}
