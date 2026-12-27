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
Where framing is denied, open the dedicated dashboard link. The Svelte changes
are confined to the launch URL, Orca's fallback port and tests.

## Local verification

Build the Rust shell host and run the offline fixture from the repository root.

```sh
cargo build --locked --release --manifest-path rust-shell/Cargo.toml -p mso-shell-host
bun scripts/managed-apps-hybrid.fixture.mjs "$PWD/rust-shell/target/release/mso-shell-host"
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-shell-core
node --test frontend/svelte/tests/managed-apps-probe-proxy.test.ts
```

The fixture starts isolated loopback servers with a disposable owner and dummy
app responses. It does not use real credentials or exercise a provider. A
passing fixture does not verify real SSO, WebSocket pairing, viewer reachability,
third-party sign-in or production routing.
