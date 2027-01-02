# Camoufox viewer session read and held service routes

Only `GET /api/v1/camoufox/session` (with implicit HEAD and trailing slash) moves
to the standalone Rust development router. The other Camoufox routes stay with
Bun. No frontend, UI, installed dispatch, default install authority or route
module changed.

## Ported route

The handler matches the Bun contract:

- Demo mode (`NEXT_PUBLIC_OS_DEMO=1`) answers `404 {"error":"unavailable"}`
  before authentication.
- Otherwise the session context is resolved through the verified signed payload.
  Anonymous, viewer, revoked, expired, wrong epoch or scope, unknown-device and
  issued-before-approval requests answer `401 {"error":"Unauthorized"}`. Operator
  and owner sessions with a `device_id` are allowed. Uncertain cookies,
  signatures, hosts or an unusable session store or secret follow the W7-W9
  pattern: loopback Bun fallback when configured, and an unmarked `502` when Bun
  is absent. Never widen authorization.
- `camoufoxViewerOrigin()` mirrors `lib/camoufox/origin.ts`: a configured
  `CAMOUFOX_VIEWER_ORIGIN` is trimmed and must be HTTPS without username,
  password, non-default port, path, search or hash, isolated from the cockpit
  host. Otherwise a sibling host is derived from the cockpit origin
  (`OS_PUBLIC_ORIGIN` or managed-app template parent) with the three-label rule,
  then from `NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE` for the `camoufox` label.
  A null origin or signing secret shorter than 32 UTF-16 units answers
  `503 {"error":"viewer_unconfigured"}`. The host matcher used by edge checks
  shares the same derivation so viewer and cockpit hosts agree with Bun.
- The viewer ticket signs `base64url(JSON.stringify(payload)) + "." +
  base64url(HMAC-SHA256)` with key `camoufox-viewer-ticket:<secret>`. The
  payload keeps the exact `issued_at,expires_at,parent_expires_at,device_id,
  cookie_scope,cookie_epoch` order, uses `parent_expires_at = parent.parent_expires_at
  ?? parent.expires_at`, `expires_at = Math.min(parentExpiry, now + 60_000)`,
  `cookie_scope = "camoufox-viewer"`, `cookie_epoch = "camoufox-viewer-v1"` and
  JavaScript number and JSON formatting. The verified signed session payload is
  used; the secret is never logged or returned.
- The password comes from a set `CAMOUFOX_VNC_PASSWD_TEXT` (including an empty
  value) or `~/.vnc/passwd.txt` using HOME/homedir. Missing, unreadable and
  directory reads become empty; invalid UTF-8 follows Bun's replacement
  decoding; trimming follows JavaScript whitespace rules (NEL is kept).
- Success bodies keep the exact key order for password, no-password-file and
  `?mode=viewer` responses. Viewer mode never includes the raw password.
  Responses carry `Cache-Control: no-store`, `application/json;charset=utf-8`
  from the handler `Response.json` path, baseline security headers and
  `x-mso-native-handler: camoufox_session`. HEAD has an empty body.
- Method CSRF, edge checks, absolute targets, TRACE, viewer-host denials,
  `Allow: GET, HEAD` and `404 not_ported` for unported neighbours match Bun.
  Same-origin POST/PUT/PATCH/DELETE/OPTIONS answer the same `405` as Bun,
  while ownership stays GET-only.

The standalone server does not emit Bun's best-effort `framework.error` audit
event for the thrown invalid-parent-expiry `500`; status, body and headers
match. A real session cannot verify under a short signing secret, so Bun answers
`401` and Rust delegates to Bun (unmarked `502` offline) exactly as the other
W7-W9 session routes; the `503 viewer_unconfigured` short-secret guard remains
in the ticket helper and its unit test.

## Held routes

| Route | Why it stays on Bun |
| --- | --- |
| `GET /api/v1/federation/status` | Reports the process-local federation worker and event-ring snapshot; disk state cannot prove what the live worker holds. |
| `GET /api/v1/sys/slice-resources` | Summarizes process-local slice and resource state maintained inside the Bun process. |
| `GET`/`POST /api/v1/camoufox/service` | Status/probe rate limits and the start/stop lifecycle mutate services and write audit events; only the viewer session read moves. |

## Evidence

```sh
umask 077
export PATH="$HOME/.bun/bin:$HOME/.cargo/bin:$PATH"
cargo fmt --manifest-path rust-shell/Cargo.toml -p mso-server -p mso-session --check
rustfmt --edition 2021 --check rust-shell/crates/mso-shell-core/src/ownership.rs
cargo clippy --locked --manifest-path rust-shell/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --workspace --locked --manifest-path rust-shell/Cargo.toml
node scripts/rust-port-compare-camoufox-session.mjs
node scripts/rust-port-compare-agent-profiles.mjs
node scripts/rust-port-compare-owner-memory.mjs
node scripts/check-proxy-parity.mjs --explicit-pairs |
  cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger -- --paired --paired-preflight |
  node scripts/rust-port-dependencies.mjs
node scripts/check-proxy-parity.mjs
node scripts/check-docs.mjs
node scripts/check-architecture.mjs
node scripts/check-features.mjs
```

The comparator runs 369 differential comparisons against Bun, then repeats the
native cases with Bun stopped and checks unmarked `502` for uncertain authority.
It covers auth roles and cookies, fallback/forged signatures, viewer mode,
password file and environment variants, escaped and invalid UTF-8 password
content, configured/derived/template/invalid viewer origins, trailing dot and
case host variants, demo mode, short secret real-session behavior, parent expiry
overrides and invalid values, JS number formatting, method/CSRF/edge/Allow cases,
viewer hosts, unported neighbours and the Bun-off `502` boundary. Rust unit and
router integration tests cover the same contract without a live Bun process.
The ownership ledger reports 161 remaining Bun pairs after this move.

Rollback restores the `CAMOUFOX_SESSION` ownership entry, dispatch route
registration, classifier split, `camoufox` module, `mso-session` proof helper
and authority viewer-host matcher together. No state migration is required.
