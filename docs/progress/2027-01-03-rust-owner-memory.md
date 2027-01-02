# Owner memory read and held memory writes

Only `GET /api/memory` (with implicit HEAD and trailing slash) moves to the standalone
Rust development router. POST and DELETE memory writes plus the `/api/threads` routes
stay with Bun. No frontend, UI, installed dispatch, default install authority or route
module changed.

## Ported route

The handler matches the Bun contract:

- `requireSession("owner")` is checked first. Anonymous, demo, viewer, operator,
  revoked, expired, wrong epoch or scope, and unknown-device requests receive
  `401 {"error":"Unauthorized"}`. Only an owner reads the store.
- The store path is `OS_MEMORY_STORE` (with the documented `~` expansion, otherwise
  it must be absolute) or `~/.mso/memory.json`. Rust pins the parent chain with the
  shared `pinSecurityStorePath` rules: missing parents are created `0o700` on an
  authorized read, symlinked or unsafe parents are refused, and allowed roots include
  home, `OS_FS_WRITE_ROOTS`, store and directory override parents, and `VITEST`.
- The file is opened with `O_NOFOLLOW | O_NONBLOCK`, then checked for a regular
  file, current owner, `nlink === 1`, mode `0o077` clear and size at most 2 MiB.
  The read verifies size and mtime are unchanged. A missing file yields
  `{"memories":[]}`; corrupt, unreadable, unsafe or oversized state never becomes an
  empty success.
- Top-level input must be an array of at most 1000 non-array objects. Each record
  requires `id` matching `^mem_[a-zA-Z0-9_-]{1,80}$`, a string `text` of at most
  500 UTF-16 code units, and a safe integer `createdAt >= 0`. The response projects
  only `{id,text,createdAt}` in that key order and sorts descending by `createdAt`
  with stable ties. Lone surrogates and invalid UTF-8 follow JavaScript JSON and
  UTF-8 replacement behavior. Any read or validation failure returns
  `500 {"error":"Internal Server Error"}` with JSON content type, baseline security
  headers and no `Cache-Control`, matching the framework catch.
- Responses have no `Cache-Control` header, carry the baseline security headers and
  `x-mso-native-handler: memory`, and HEAD has an empty body. Uncertain cookies,
  signatures, hosts or unreadable session state use the W7 loopback Bun fallback
  when configured and an unmarked `502` when Bun is absent.
- Absolute targets, TRACE, viewer hosts, method CSRF, `Allow: GET, HEAD, POST, DELETE`
  and `404 not_ported` for unported neighbours match Bun. Same-origin POST and DELETE
  return `404 not_ported` so Bun keeps the writes.

The standalone server does not emit Bun's best-effort `framework.error` audit event
for native 500 responses; status, body and headers match. The response contract and
held routes are the boundary of this move.

## Held routes

| Route | Why it stays on Bun |
| --- | --- |
| `POST /api/memory` | Adds a record through the cross-process security-store lock and byte-limit enforcement. |
| `DELETE /api/memory` | Removes a record through the same lock and rewrite path. |
| `GET`, `POST`, `PATCH`, `DELETE /api/threads` | Uses the JS `yaml` package, alias and multiline semantics, and process-local error audit behavior. |

## Evidence

```sh
umask 077
export PATH="$HOME/.bun/bin:$HOME/.cargo/bin:$PATH"
cargo fmt --manifest-path rust-shell/Cargo.toml -p mso-server -p mso-session --check
cargo clippy --locked --manifest-path rust-shell/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --workspace --locked --manifest-path rust-shell/Cargo.toml
node scripts/rust-port-compare-owner-memory.mjs
node scripts/check-proxy-parity.mjs --explicit-pairs |
  cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger -- --paired --paired-preflight |
  node scripts/rust-port-dependencies.mjs
node scripts/check-proxy-parity.mjs
node scripts/check-docs.mjs
node scripts/check-architecture.mjs
node scripts/check-features.mjs
```

The comparator runs 285 differential comparisons against Bun, then repeats the native
cases with Bun stopped and checks unmarked `502` for uncertain authority. It covers
owner/role/revoked/expired/epoch/scope/unknown-device sessions, malformed and
uncertain cookies, missing/empty/valid/corrupt/invalid-record/oversize/mode/symlink/
directory/hardlink stores, record projection, sorting and ties, lone surrogates,
invalid UTF-8, store-path overrides and missing-parent creation, unsafe and symlinked
parents, relative overrides, demo mode, HEAD/slash/query/method/CSRF/edge/Allow cases,
unported neighbours and error responses. Rust unit and router integration tests cover
the same contract without a live Bun process. The ownership ledger reports 162
remaining Bun pairs after this move.

Rollback restores the `MEMORY` ownership entry, dispatch route registration, shared
`security_store` extraction (or keeps it with `agent_profiles`), classifier split,
memory module and comparator together. No state migration is required.
