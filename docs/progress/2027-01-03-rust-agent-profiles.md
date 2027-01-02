# Owner agent profile catalog read and held profile actions

Only `GET /api/v1/agent-profiles` (with implicit HEAD and trailing slash) moves to the
standalone Rust development router. POST, `/api/v1/agent-profiles/browser` and
`/api/v1/agent-profiles/run` stay with Bun. No frontend, UI, installed dispatch, default
install authority or route module changed.

## Ported route

The handler matches the Bun contract:

- Anonymous requests receive `401 {"error":"unauthorized"}`. Authenticated non-owners
  receive `403 {"error":"profile_owner_required"}`. Only an owner reads profiles.
- The principal is `web:<device_id>`. The store is
  `OS_AGENT_PROFILES_DIR/sha256(principal).json` or
  `~/.mso/agent-profiles/sha256(principal).json`. Rust pins the parent directory chain
  and opens the file with `O_NOFOLLOW | O_NONBLOCK`, checking owner, mode `0o077`, size
  `1..4 MiB`, JSON shape and every profile record. History timestamps validate the
  normalized writer ISO timestamp natively; other V8 `Date.parse` spellings delegate to
  the loopback Bun fallback (unmarked `502` offline), and digit-free strings are refused
  as invalid. A missing file is the empty store. `AgentProfileError` statuses and
  messages pass through unchanged; every other read failure returns
  `500 {"error":"profile_store_unavailable"}`.
- `readConfig` tolerates a missing, malformed, non-object or unreadable
  `OS_CONFIG_STORE`/`~/.mso/config.json` as `{}`. Defaults are `anthropic` and
  `claude-opus-4-8`; unknown providers fall back to `gpt-4o`. Explicit truthy config
  values keep their JSON types and key order.
- After the store and config reads, a fresh live owner check preserves the verified
  session. A session revoked or whose epoch rotated during the read receives
  `403 {"error":"profile_owner_session_revoked"}`. Demo mode answers `401 unauthorized`
  directly like Bun. Uncertain cookies, signatures and alternate host authority follow
  the W7 pattern: loopback Bun fallback when a Bun origin is configured, and an unmarked
  `502` when it is unavailable.
- The JSON object order is `store`, `selectedModel` (`provider`, `model`), `tools`.
  `tools` keeps the exact nine `PROFILE_READ_TOOLS` names, descriptions and order from
  `lib/mcp/tools.ts`. Responses carry `Cache-Control: private, no-store`, JSON
  content type and the baseline security headers. HEAD has an empty body.

Method, CSRF, absolute-target, TRACE, viewer-host and `Allow: GET, HEAD, POST` behavior
matches Bun; POST same-origin returns `404 not_ported` for Bun and unported paths stay on
`routes::not_ported`.

## Held routes

| Route | Why it stays on Bun |
| --- | --- |
| `POST /api/v1/agent-profiles` | Mutates the owner profile store through `mutateAgentProfiles` and the cross-process security-store lock. Only the read is in Rust. |
| `GET`/`POST /api/v1/agent-profiles/browser` | `browserAccess` overlays `live` from the module-level `msoAgentBrowsers` map in `lib/agent/browser-session.ts` and probes the local browser executable. Stored grants alone cannot prove whether a browser process is live; POST also changes grants, rate limits and audits. |
| `POST /api/v1/agent-profiles/run` | Runs a model or ACP profile, owns the process-local active-run set, rate limit, tool dispatch and stream cancellation. |

## Evidence

```sh
umask 077
export PATH="$HOME/.bun/bin:$HOME/.cargo/bin:$PATH"
cargo fmt --manifest-path rust-shell/Cargo.toml --check
cargo clippy --locked --manifest-path rust-shell/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --workspace --locked --manifest-path rust-shell/Cargo.toml
node scripts/rust-port-compare-agent-profiles.mjs
node scripts/check-proxy-parity.mjs --explicit-pairs |
  cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger -- --paired --paired-preflight |
  node scripts/rust-port-dependencies.mjs
node scripts/check-proxy-parity.mjs
node scripts/check-docs.mjs
node scripts/check-architecture.mjs
node scripts/check-features.mjs
```

The comparator runs 329 differential comparisons against Bun, then repeats the native
cases with Bun stopped and checks unmarked `502` for uncertain authority. It covers
owner/role/revoked/expired/epoch/scope/unknown-device sessions, malformed/uncertain
cookies, missing/empty/valid/corrupt/unsafe/symlink/oversize stores, config and
profile-directory overrides, exact tools/selectedModel bytes, HEAD/slash/query/method/
CSRF/edge/Allow cases, normalized and delegated history date spellings, unported
neighbours and a FIFO-delayed config read where the session is revoked or its epoch
rotates before the post-read live check. Rust unit and router integration tests cover
the same contract without a live Bun process. The ownership ledger reports 163
remaining Bun pairs after this move.

Rollback restores the `AGENT_PROFILES` ownership entry, dispatch route registration,
`mso-session` lookup/live-owner helpers, classifier entry and `agent_profiles` module
together. No state migration is required.
