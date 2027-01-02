# Owner state reads and fixture reader hardening

The standalone development server now answers two owner state reads with Bun
offline:

- `GET /api/v1/channels`
- `GET /api/v1/integrations/composio/session`

`GET /api/v1/jev` stays on Bun with the technical blocker recorded below.
Both POST handlers stay on Bun. Default installations and the optional Linux
cockpit routing are unchanged.

## Store facts and contract

Both integration state (`OS_INFRA_STORE`, default
`~/.mso/private/infra-providers.json`) and channel state (`OS_CHANNEL_STORE`,
default `~/.mso/private/channels.json`) are plain owner-only JSON files. They
are not encrypted by `mso-vault` and no key material is involved. Readers open
with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, check the regular file shape, owner
and mode, and bound the read to 1 MiB. Missing integration state projects the
empty version 2 store; missing channel state projects `version:1, revision:0,
channels:[]`.

- Identity uses the existing single-snapshot `mso-session` owner check. Anonymous,
  non-owner, revoked, expired and forged requests get 403 with `owner_required`.
  Ambiguous authority (corrupt, missing, symlinked or mismatched device store)
  fails closed with 502 without a native marker and without a Bun fallback.
- `GET /api/v1/channels` mirrors `parseChannelPatch`, `validateState` and
  `channelsSnapshot`: channel credentials reference connections only, secret
  values stay out of the response, and credential rows carry `stored` booleans.
  Error codes (`unsafe_channel_store`, `channel_operation_failed`,
  `secret_input_forbidden`, schema codes) match Bun.
- `GET /api/v1/integrations/composio/session` mirrors the version 2 validator,
  legacy provider projection, shared-connection resolution and
  `composioKeyKind` (`connect`, `organization`, `user`, `project`, `null`).
  Query validation requires both `user` and `connection`; values are never
  echoed.
- The response keeps JavaScript object order and number formatting (duplicate
  JSON keys update in place, `1.0` serializes as `1`) through the small
  `jsjson` value used by both routes.

## Held route: GET /api/v1/jev

`GET /api/v1/jev` is not registered as standalone Rust. Its response includes
`jevPreservationStatus()`, which calls `listSessionRecords()` in
`lib/agent/session-files.ts`. That reads live sessions through the process-local
`SessionFilesCache` (`lib/agent/session-files-cache.ts`), which returns a
cached normalized record for up to 30 seconds without re-reading files when the
sessions directory's `ino`/`mtimeMs`/`ctimeMs` are unchanged.

An in-place update of an existing session file keeps the directory stat
unchanged. A running Bun process therefore serves the old record, while a
disk-direct Rust reader would see the new file and new receipt. Reproduced
with a synthetic session and matching live receipt:

```text
A before write                      liveSessions=1 preservedLive=1 pending=0
A after in-place write (cached)     liveSessions=1 preservedLive=0 pending=1
B fresh process after write         liveSessions=1 preservedLive=1 pending=0
Divergent: true
```

Splitting this read between Rust and Bun would split an in-memory cache between
the two runtimes. Porting the cache would duplicate a mutable cache across two
processes and still diverge on request ordering and restarts. The route also
creates/chmods the archive and preservation roots during `jevPreservationStatus`
on a GET. It stays on Bun; its dependency group remains
`project, routing and workflow snapshots`.

## Fixture reader hygiene

Two PR #635 CodeQL TOCTOU patterns were replaced with single-descriptor readers:

- `scripts/rust-port-check-owner-reads.mjs`: `existsSync` + `readFileSync(log)`
  now uses `openSync(log, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)`, `fstatSync(fd)`,
  `readFileSync(fd, "utf8")` and `closeSync(fd)` in `finally`, with `ENOENT`
  returning the empty audit list.
- `scripts/rust-port-compare-prefs.mjs`: the `existsSync` -> `statSync`
  snapshot now opens once with the same flags, uses `fstatSync(fd, { bigint:
  true })`, closes in `finally`, handles `ENOENT`, and keeps the unreadable
  fixture stable with a denied marker.

The State Pack comparator's synthetic `clientSecret` fixture is assembled at runtime
from separate fragments so history scanners do not classify it as a credential. The
two historical commits that carried the literal have exact reviewed fingerprints in
`.gitleaksignore`.

## Evidence

```sh
umask 077
cargo fmt --manifest-path rust-shell/Cargo.toml -- --check
cargo clippy --locked --manifest-path rust-shell/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path rust-shell/Cargo.toml
node scripts/check-proxy-parity.mjs --explicit-pairs |
  cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger -- --paired --paired-preflight |
  node scripts/rust-port-dependencies.mjs
node scripts/rust-port-compare-state-pack.mjs
node scripts/rust-port-check-owner-reads.mjs
node scripts/rust-port-compare-prefs.mjs
```

The state-pack comparator runs 380 requests across 81 store states against
Bun, stops Bun, then requires exact status, body, policy headers and unchanged
file metadata from `mso-server` offline. It covers owner/role denials, HEAD,
slash and query handling, invalid params, channel schema errors (including raw
trim, control character and padded-length rules), integration store validation
errors, legacy projection, shared aliases and cycles, variables, runtime
validation, symlinks, directories, permissions and size limits, secret masking,
CSRF rejections with both session cookie names, 405 Allow headers, TRACE,
absolute targets and unported POST/extra paths. A separate trap section checks
fail-closed 502 refusals, live role revocation and live store reloads with zero
upstream hits.

Rollback restores the two ownership entries, router registration, module files
and dependency classifications together. No state format changes are involved.
