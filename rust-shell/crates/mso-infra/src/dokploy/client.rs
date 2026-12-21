use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;

use super::error::DokployError;
use super::ledger::{Ledger, MemoryLedger};
use super::lock::Locks;
use super::policy::{decide, Decision, OpKind, Outcome, RetryPolicy};
use super::transport::{ApiRequest, Transport, TransportError};

/// How long to look for the effect of an ambiguous create or deploy before deciding it
/// did not happen.
#[derive(Debug, Clone)]
pub struct ReconcilePolicy {
    /// Reads of Dokploy after an ambiguous answer.
    pub polls: u32,
    /// Wait between those reads.
    pub interval: Duration,
}

impl Default for ReconcilePolicy {
    fn default() -> Self {
        Self {
            polls: 5,
            interval: Duration::from_secs(2),
        }
    }
}

/// Result of one call after retries.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum CallError {
    /// The request definitely did not take effect, or failed for a reason worth reporting.
    Definite(DokployError),
    /// A create or deploy may have taken effect.
    Ambiguous,
}

impl From<DokployError> for CallError {
    fn from(error: DokployError) -> Self {
        Self::Definite(error)
    }
}

/// Dokploy client. Cheap to share behind an `Arc`; the lock table and ledger are shared by
/// every call made through the same client.
pub struct Dokploy<T: Transport> {
    pub(crate) transport: T,
    pub(crate) retry: RetryPolicy,
    pub(crate) reconcile: ReconcilePolicy,
    pub(crate) ledger: Arc<dyn Ledger>,
    pub(crate) locks: Locks,
}

impl<T: Transport> Dokploy<T> {
    /// A client with the default retry policy and an in-memory ledger. Production code
    /// passes a [`super::FileLedger`] with [`Dokploy::with_ledger`].
    pub fn new(transport: T) -> Self {
        Self {
            transport,
            retry: RetryPolicy::default(),
            reconcile: ReconcilePolicy::default(),
            ledger: Arc::new(MemoryLedger::default()),
            locks: Locks::default(),
        }
    }

    pub fn with_ledger(mut self, ledger: Arc<dyn Ledger>) -> Self {
        self.ledger = ledger;
        self
    }

    pub fn with_retry(mut self, retry: RetryPolicy) -> Self {
        self.retry = retry;
        self
    }

    pub fn with_reconcile(mut self, reconcile: ReconcilePolicy) -> Self {
        self.reconcile = reconcile;
        self
    }

    /// Send one request, retrying only as [`decide`] allows for `kind`.
    pub(crate) async fn call(&self, kind: OpKind, request: ApiRequest) -> Result<Value, CallError> {
        let mut attempt = 0;
        loop {
            let outcome = match self.transport.send(&request).await {
                Ok(response) if (200..300).contains(&response.status) => return Ok(response.body),
                Ok(response) => Outcome::Status(response.status, response.retry_after),
                Err(error) => Outcome::Transport(error),
            };
            match decide(kind, outcome, attempt, &self.retry) {
                Decision::Retry(wait) => {
                    tokio::time::sleep(wait).await;
                    attempt += 1;
                }
                Decision::Ambiguous => return Err(CallError::Ambiguous),
                Decision::Fail => return Err(CallError::Definite(final_error(outcome))),
            }
        }
    }

    /// [`Self::call`] for reads and full saves, where an ambiguous answer cannot happen.
    pub(crate) async fn call_definite(
        &self,
        kind: OpKind,
        request: ApiRequest,
    ) -> Result<Value, DokployError> {
        debug_assert!(kind.replay_safe());
        self.call(kind, request).await.map_err(|error| match error {
            CallError::Definite(error) => error,
            CallError::Ambiguous => DokployError::Unreachable,
        })
    }

    pub(crate) async fn pause(&self) {
        tokio::time::sleep(self.reconcile.interval).await;
    }
}

fn final_error(outcome: Outcome) -> DokployError {
    match outcome {
        Outcome::Status(status, _) => DokployError::Http(status),
        Outcome::Transport(TransportError::Refused) => DokployError::AddressRefused,
        Outcome::Transport(TransportError::NotConfigured) => DokployError::NotConfigured,
        Outcome::Transport(_) => DokployError::Unreachable,
    }
}

/// `obj()` of the TypeScript client.
pub(crate) fn obj(value: &Value) -> &serde_json::Map<String, Value> {
    static EMPTY: std::sync::OnceLock<serde_json::Map<String, Value>> = std::sync::OnceLock::new();
    value
        .as_object()
        .unwrap_or_else(|| EMPTY.get_or_init(serde_json::Map::new))
}

/// `String(row.a ?? row.b ?? "")`: the first key that is present and not null.
pub(crate) fn text(row: &serde_json::Map<String, Value>, keys: &[&str]) -> String {
    for key in keys {
        match row.get(*key) {
            None | Some(Value::Null) => continue,
            Some(Value::String(value)) => return value.clone(),
            Some(Value::Number(value)) => return value.to_string(),
            Some(Value::Bool(value)) => return value.to_string(),
            Some(_) => return String::new(),
        }
    }
    String::new()
}

pub(crate) fn array<'a>(
    value: &'a Value,
    what: &'static str,
) -> Result<&'a Vec<Value>, DokployError> {
    value.as_array().ok_or(DokployError::Unexpected(what))
}

/// Percent-encode a validated id for a query string. Ids are `[A-Za-z0-9_-]` already, so
/// this only guards against future callers.
pub(crate) fn query_value(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}
