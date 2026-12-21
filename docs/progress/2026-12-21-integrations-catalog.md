# Integrations catalog out of compressed TypeScript

Part of step 4 in [`RUST-PORT.md`](../RUST-PORT.md) and the audit item "no compressed code".

- [`COMPRESSED-CODE.md`](../COMPRESSED-CODE.md) lists the 60 production files with a line over
  400 characters, where they came from and which step replaces each group.
- New crate `rust-shell/crates/mso-integrations`. Each of the 21 providers is one TOML file in
  `catalog/providers/`, in the order of `INFRA_PROVIDER_IDS`. A setup method names the provider
  fields it asks for instead of repeating them. The six read-only Google operations are one JSON
  file, because their inputs are JSON Schema.
- `Catalog::connection_catalog` returns the same JSON as `connectionCatalog()`, and
  `Catalog::definitions` the same as `listInfraProviderDefinitions()`. This covers the data in
  `additional-providers.ts`, `setup-guidance.ts`, `google-api-catalog.ts` and the catalog part of
  `connection-registry.ts`.
- `scripts/dump-integrations-catalog.ts` writes the TypeScript output as a fixture. The Vitest
  test `lib/infra/integrations-catalog-fixture.test.ts` and the Rust test `tests/parity.rs` keep
  both copies equal until the route moves.
- New crates: `toml` (reads the catalog) and `url` (already in the lock file through reqwest in
  `mso-infra`; checks the public origin with the same WHATWG rules as the TypeScript host).

Nothing in an install uses the crate yet. The TypeScript files are deleted when step 4 moves the
integrations routes to Rust.
