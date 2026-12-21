//! Infrastructure provider clients for the MSO Rust port.
//!
//! Step 4 of `docs/RUST-PORT.md` moves `lib/infra` out of Bun. This crate starts with
//! Dokploy, because the TypeScript client retries every request, including deploys and
//! creates, and can therefore start the same deploy twice. See [`dokploy`] and
//! `docs/DOKPLOY-IDEMPOTENCY.md`.

pub mod dokploy;
pub mod net;
