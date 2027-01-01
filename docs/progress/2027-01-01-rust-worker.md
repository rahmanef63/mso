# Public service worker on loopback

The browser program now lives in `app/api/sw/worker.js`. Bun reads the file
and Rust includes it at build time. Both fill the build identifier. Rust
accepts 1–128 ASCII alphanumerics plus dots, underscores, hyphens and plus
signs. It rejects invalid identifiers before serving executable content.
Use the existing Bun path for other identifiers. The supported value must
match the paired UI build.

Run from the checkout with Bun dependencies installed and a Rust toolchain.

```sh
(cd rust-shell && cargo build --locked -p mso-shell-host -p mso-server)
node scripts/rust-port-compare-worker.mjs
```

The test starts disposable loopback processes in a synthetic home. It
compares GET and HEAD via both public paths, with and without query strings.
The original response for the fixed build is pinned by digest. The direct
Bun response supplies the worker header contract. The cockpit proxy historically
forces no-store and filters worker scope. The native response preserves the
direct worker cache controls and scope, plus cockpit security headers.

The test compares cockpit refusals, method handling and cross-site rejection,
checks that the native hosts can answer without the fixture backend, and
confirms that the default cockpit still needs that backend. It samples Linux
RSS and scheduler ticks for a short sequence of warm requests. These samples
do not predict production savings.

For rollback omit the optional worker flag in an isolated comparison.
The default install and the update process are unchanged. Other endpoints
still require Bun. Browser code, Svelte and build helpers remain in place.
See [migration status](../MIGRATION-STATUS.md) for the method inventory.
