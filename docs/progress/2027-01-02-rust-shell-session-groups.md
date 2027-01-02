# Shell app session handoff and held live-state reads

Only `GET /api/v1/shell-apps/[id]/session` moves to the standalone
development server. `GET /api/v1/agent-groups` and `GET /api/v1/managed-apps/tunnels`
stay with Bun because their responses include process-local state that is not
written to disk. No frontend, UI, installed dispatch or route module changed.

## Ported route

`lib/surfaces/shell-apps-session-service.ts` returns `404 {"error":"unavailable"}`
in demo mode, when the registry cannot identify the app, or when `sessionApps()`
rejects the entry. A reviewed app requires an owner session; anonymous and
non-owner sessions receive `401 {"error":"unauthorized"}`. Success returns
`{"origin":...,"ticket":...}` or, with `?redirect=1`, a `302` to the reviewed
`startPath` with `#app_ticket=...`. Every handler response carries the five
no-store and no-referrer headers.

The Rust handler uses the shared owner session check, then spreads the verified
session JSON in source key order to add `parent_expires_at` and the one-minute
`expires_at` before HMAC-SHA256 signing with
`shell-app:{id}:{origin}:ticket:{OS_SESSION_SECRET}`. It accepts only HTTPS
cockpit origins, excludes the cockpit port and shared-cookie hostnames, and
drops every duplicate host. The registry uses the tolerant env or owner-file
read from `lib/surfaces/config.ts`: missing, malformed, directory and oversized
files are `[]`. A final symlink or foreign-owner file is refused without
following it; those cases and uncertain sessions use the configured loopback
Bun fallback and fail closed with an unmarked `502` when Bun is absent.

The path matcher mirrors `[id]` segments with or without a trailing slash while
leaving `[id]/domain` and other children with Bun. Non-route methods run the
host and framing edge checks first, then `devices::rejected` so both
`__Host-session` and `session` cookies follow `proxy.ts` CSRF handling; the
`Allow` header for a 405 is `GET, HEAD`.

## Held routes

| Route | Why it stays on Bun |
| --- | --- |
| `GET /api/v1/agent-groups` | Both `agentGroupsSnapshot()` and `getAgentGroup(id)` call `settledRuns()`. `settledRun()` keeps a `running` run unchanged while the module-level `active` map in `lib/agent-group/service.ts` holds its `AbortController`, and marks it failed with `agent_group_interrupted` only after five minutes. The persisted store in `~/.mso/private/agent-groups.json` contains only run rows; it cannot prove a long-lived run is still driven by the Bun process. A disk-only reader would disagree after the grace period. |
| `GET /api/v1/managed-apps/tunnels` | `listSshTunnels()` maps `remote-tunnels.json` records through `toView()`, which overlays `active`, `pid`, `localUrl` and `error` from the module-level `activeTunnels` map of `ChildProcess` entries in `lib/managed-apps/ssh-tunnel.ts`. The persisted record has only the tunnel configuration and timestamps, with no PID or error state, so an active tunnel cannot be reproduced from disk. |

Both routes need a single authority for their process-local maps before a
Rust reader can claim identical bytes.

## Evidence

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-shell-session.mjs
node scripts/check-proxy-parity.mjs --explicit-pairs | cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger -- --paired --paired-preflight | node scripts/rust-port-dependencies.mjs
```

The comparator checks 42 differential cases against Bun, then repeats them
with Bun stopped. It also checks invalid signatures and a symlinked registry
through the loopback fallback and offline `502`, plus file, custom, missing,
broken, oversized, directory and demo variants. The Rust tests cover owner,
role, revoked, expired, epoch and scope refusals, redirect fragments, key order,
signing, O_NOFOLLOW refusals, bounded reads and CSRF rejection with both cookie
names.

Rollback restores the route ownership entry, classifier entry, dispatch
registration, session helper and credential module together. No state migration
is required.
