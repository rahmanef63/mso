# Owner catalog read on the development server

The Rust server library now validates the installation catalog and caches the last valid
response. GET /api/v1/app-catalog joins the development ownership table.
GET and implicit HEAD share one catalog per router. All 141 Bun modules remain
in place. The installed host continues to use Bun for the installation catalog.

The loader requires a fresh session decision even on a warm cache. It delegates uncertain
sessions to Bun and refuses signed-out users and non-owners before looking up the cache.
The request uses the existing reqwest dependency for HTTPS and mso-infra for address checks.
It pins the public addresses it checked, follows no redirects, forwards no caller headers
and bounds the request and body read to four seconds and 32 KiB.

Both test suites consume rust-shell/fixtures/app-catalog.json. A refresh starts at
15 minutes. Failed refreshes leave the original timestamp intact. At 24 hours an outage
returns no entries. Tests use synthetic responses and clocks, with no live catalog reads.
Run cargo test --locked -p mso-server --lib catalog from rust-shell and
bun run test lib/host/app-catalog.test.ts from the repository root.

## Checks and limits

Build with cargo build --locked -p mso-server in rust-shell. From the root,
node scripts/rust-port-compare-apps.mjs compares denied reads, query and slash
variants, method errors and cross-site rejection with the real Bun router.
An uncertain owner session must fall back to the synthetic Bun server.
A stopped fallback fails closed. Successful and denied reads use private,
no-store responses. A subpath still returns not_ported.

The Axum fixture sends signed synthetic device cookies to a warm catalog. Its
owner can read the result and issue HEAD. A viewer and a revoked device cannot
reuse it. The Bun fixture replaces fetch. The Rust tests inject responses into
the loader. These checks do not exercise the public provider or its live TLS.
Before installed routing can change, verify real delivery separately. Reverting
the development router and ownership entry leaves the Bun implementation intact.
