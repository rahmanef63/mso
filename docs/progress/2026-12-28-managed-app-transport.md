# Managed application transport

The loopback fixture reproduced an authorization failure across all six managed
hosts when the Rust shell fronted Bun. Bun received a path with an existing
prefix and missed the bootstrap route. The hop also omitted the frame
destination and app-specific headers. This change retains the authoritative
Host check, normalizes one matching route boundary, and rechecks the signed
session on each app request. Reopening a dashboard goes through bootstrap even
if a previous session is present. Only the non-secret launch marker is sent
in the initial query.

Rust reads finite managed responses with a bounded lifetime and memory budget.
Fixed-size responses no longer wait for socket closure. Other cockpit routes
and WebSocket/SSE transport are separate. The shell names trusted frame hosts
explicitly, and the managed proxy honors upstream restrictions on framing.
Where framing is denied, open the dedicated dashboard link. The launch adapter
also uses the documented Orca fallback port.

## Follow-up verification

Jellykit uses a native directory. The palette uses a bare category and the
address bar restores a slash-prefixed path. They now resolve to the same
window, with a per-visit window hint for repeated categories. Category cards
and the hub update that same window. Queries and selections stay in memory
per window and category. No search or credential is put into history.
Fixed category apps, file paths and the visual shell are unchanged.

WebSocket upgrades for managed apps use the same single-session verification
as HTTP. Camoufox keeps its own viewer policy. The loopback WebSocket test
observed bidirectional echo, an app-only cookie and closure after revocation.
Bun sent the first synthetic event before EOF. The finite Rust HTTP response
reader delivered the complete body after EOF. No incremental managed SSE
support or vendor login is claimed. Failed Rust reads, malformed responses
and over-budget responses retain distinct diagnostics.

## Local verification

Build the Rust shell host and run the offline fixture from the repository root.

```sh
cargo build --locked --release --manifest-path rust-shell/Cargo.toml -p mso-shell-host
bun scripts/managed-apps-hybrid.fixture.mjs "$PWD/rust-shell/target/release/mso-shell-host"
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-shell-core
node --test frontend/svelte/tests/managed-apps-probe-proxy.test.ts frontend/svelte/tests/jellykit-history.test.ts
bun run svelte:build
(cd frontend/svelte && node tests/jellykit-category.browser.mjs)
```

The fixture starts isolated loopback servers with a disposable owner and dummy
app responses. It does not use real credentials or exercise a provider. A
passing fixture does not verify real SSO, WebSocket pairing, viewer reachability,
third-party sign-in or production routing.
