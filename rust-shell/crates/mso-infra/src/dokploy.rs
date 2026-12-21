//! Dokploy client that is safe to retry.
//!
//! The TypeScript client (`lib/infra/dokploy.ts`) sends every request up to three times on
//! 429, 5xx, timeouts and network errors, whatever the method. A deploy or create that
//! Dokploy accepted but answered with 502 or too slowly is therefore sent again. This port
//! splits requests into four kinds ([`OpKind`]):
//!
//! - reads and full-value saves are retried, because sending them again changes nothing;
//! - creates and deploys are sent again only when nothing reached Dokploy (a refused
//!   connection) or Dokploy answered 429. Any other failure is ambiguous, and the client
//!   reads Dokploy back to find out whether the create or deploy happened before it sends
//!   anything again.
//!
//! On top of that, one deploy runs per application at a time ([`Locks`]), and callers can
//! pass an idempotency key that is recorded in a small ledger ([`Ledger`]), so a repeated
//! call with the same key returns the first result without touching Dokploy.

mod client;
mod error;
mod http;
mod ledger;
mod lock;
mod ops;
mod policy;
mod transport;
pub mod validate;

pub use client::{Dokploy, ReconcilePolicy};
pub use error::DokployError;
pub use http::{DokployConfig, HttpTransport};
pub use ledger::{Entry, FileLedger, Ledger, MemoryLedger};
pub use lock::Locks;
pub use ops::{
    Application, DeployOutcome, Deployment, DockerfileOutcome, DomainOutcome, DomainSpec,
    EnvOutcome, EnvSpec, GithubAppOutcome, GithubAppSpec, Project, ProjectOutcome, RecoverOutcome,
};
pub use policy::{decide, Decision, OpKind, Outcome, RetryPolicy};
pub use transport::{ApiRequest, ApiResponse, Method, Transport, TransportError};
