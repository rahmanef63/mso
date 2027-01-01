//! Integrations catalog for the MSO Rust port (step 4 in `docs/RUST-PORT.md`).
//!
//! The TypeScript host keeps this catalog in compressed modules
//! (`lib/infra/additional-providers.ts`, `setup-guidance.ts`, `connection-registry.ts`,
//! `google-api-catalog.ts`). Here every provider is one readable TOML file under
//! `catalog/providers/`, and the six read-only Google operations are one JSON file,
//! because their input schemas are JSON Schema.
//!
//! [`Catalog::connection_catalog`] returns the same JSON as `connectionCatalog()` in
//! TypeScript. `tests/parity.rs` checks that against a dump of the TypeScript output,
//! so the two cannot drift while both exist. The MCP client document reuses the origin validator only.

mod catalog;
mod google;
mod json;

pub use catalog::{Catalog, CatalogError, Field, FieldLink, Guidance, Method, Provider, Source};
pub use google::{public_origin, GoogleOperation, GOOGLE_APP_PROVIDER, GOOGLE_CALLBACK_PATH};
