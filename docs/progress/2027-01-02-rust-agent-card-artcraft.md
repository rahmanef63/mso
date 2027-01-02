# A2A agent card and ArtCraft reads on the development listener

[Migration status](../MIGRATION-STATUS.md) tracks explicit pairs. This change
moves five GETs from Bun to `mso-server`: `/.well-known/agent-card.json`,
`/api/v1/artcraft`, `/api/v1/artcraft/jobs`, `/api/v1/artcraft/jobs/[id]` and
`/api/v1/artcraft/preview/artifact`. Development ownership is now 45 of 210
explicit pairs: 39 GETs, five OPTIONS and one DELETE in Rust, 165 pairs in Bun.
The Linux cockpit default and opt-in routing, the installed Bun service and
the 210-pair denominator are unchanged. No frontend file changed.

## Route decisions

| Route | Authority and behavior |
| --- | --- |
| `GET /.well-known/agent-card.json` | Public discovery. Reads `NEXT_PUBLIC_OS_DEMO`, `OS_A2A_INBOUND_ENABLED`, `OS_PUBLIC_ORIGIN` and the loopback settings with the same URL normalization, HTTPS requirement, invalid-loopback refusal and port check as `lib/a2a`. Returns `application/a2a+json; charset=utf-8` with `no-store` for local cards and `public, max-age=300` otherwise; missing or external session cards return the exact 404 JSON and `no-store`. |
| `GET /api/v1/artcraft` | Viewer read. Embeds the 20-app manifest generated from `lib/artcraft/manifest*.ts`, applies the same search filters and platform projection, merges `state/install-state.json` records with Bun's default install shape, and reports the live memory budget. |
| `GET /api/v1/artcraft/jobs` | Viewer read. Creates the same private storage directories, filters and sorts the job store, preserves Bun's own property order and JavaScript object lookup semantics, and reports the same memory object. |
| `GET /api/v1/artcraft/jobs/[id]` | Viewer read for raw ids in the artcraft role branch. Malformed percent encoding returns `400 malformed_path` before auth, encoded or dotted paths use the owner policy, and `__proto__`, `constructor` and other JavaScript lookup results match Bun. Missing or falsy records return the exact 404. |
| `GET /api/v1/artcraft/preview/artifact` | Viewer read with the existing role policy for exact, slash and invalid scope paths. `preview.json` opens with `O_NOFOLLOW` and parses lone surrogates natively, bounded at 64 MiB and 1024 nested levels; deeper or larger manifests fail closed as not found. Declared artifacts are checked with `lstat`, `realpath`, symlink refusal and canonical containment inside both the ArtCraft root and cache before an `O_NOFOLLOW` read whose descriptor path is rechecked and whose length comes from the opened metadata; artifacts stream from that descriptor with no full-file buffer or size cap. Only an uncertain session cookie uses the streaming loopback relay. Headers match `content-type`, `content-length`, `private, max-age=300`, `nosniff` and `content-security-policy: sandbox` for lower-case `svg` or `html` MIME types. |

The ArtCraft role branch is copied exactly, including its owner fallback for
trailing slashes and paths outside the alphanumeric job-id pattern. Role
refusals use the same `401 {"error":"unauthorized"}` body as the route handler.
Method handling matches each route module: same-origin unsupported methods
return the exact `Allow` list, cross-site mutations return
`403 cross_origin_blocked`, and Bun-owned ArtCraft `POST`/`DELETE` methods
apply the same CSRF, path and auth guards before returning `404 not_ported` on
the standalone server. The agent card is a machine protocol route, so
unsupported methods return `405` with `Allow: GET, HEAD` without the browser
CSRF 403. Its trailing-slash body matches; the random document CSP nonce
remains a Bun proxy document header.

## Session store and fail-closed edges

`?session=` is honored only when the request URL is loopback and the loopback
origin is configured. The Rust reader lists only `SESSION_ID.json` files with
`O_NOFOLLOW`, owner-only mode, user ownership and the 16 MiB cap, drops unsafe
or malformed entries as Bun's cache does, and ports `safeTitle`, NFKD name
folding, legacy names, labels, cwd references and the selector rules. Any
selector failure becomes the exact 404 `session_not_found`. Session JSON is
parsed with JavaScript UTF-16 string preservation: a lone surrogate or a
120-unit title slice that splits an astral pair remains in the title units and
serializes as `\ud83d` exactly like Bun, while `String(value)` covers arrays and
objects, rejects an own non-callable `toString` like Bun, and a retained null
event rejects the file as Bun's normalizer does. Session JSON is bounded at 1024
nested levels to keep the recursive parser safely within the worker stack, and
session selector case folding includes the JavaScript final-sigma rule.

State reads match Bun's file semantics where Bun follows links:
`install-state.json` and `jobs.json` are bounded at 64 MiB and malformed JSON
falls back to the empty shape. Larger files, lone-surrogate JSON and uncertain
session cookies delegate to a loopback Bun process through a fixed-path relay
limited to the ArtCraft read shapes; the relay preserves the request method and
body (including unported `POST`/`DELETE` on `AskBun`), and `artifact` uses its
dedicated streaming relay rather than the JSON allowlist. With Bun stopped
those cases return an unmarked 502. Preview manifests parse lone surrogates
and 520-level nesting natively (bounded at 64 MiB and 1024 levels; beyond that
they fail closed as not found) and preview artifacts never delegate artifact
bytes: they stream from the opened descriptor without a 64 MiB buffer or cap.
A cache descendant whose opened descriptor path escapes the ArtCraft root or
cache is rejected as `Artifact resolved outside cache directory`, including
when reached through a symlinked directory, and `Content-Length` comes from the
opened file metadata. Ported ArtCraft, artifact and agent-card paths read any
request body up to the shared 1 MiB server limit under a global 64-slot cap and
15 second deadline, rejecting overflow with the bare `413` and connection close
before dispatch while bodyless GET/HEAD requests take no slot; the artifact
streaming relay uses a 10 second header timeout plus a 30 second per-chunk idle
timeout. Native responses, successful relays, relay failures and `not_ported`
responses carry Bun's baseline security headers. Job sorting with a missing or non-ISO
`createdAt` delegates to Bun to match its comparator throw timing and
`localeCompare` order. Invalid or lone-surrogate MIME headers return the JSON
`artifact read failed` 500 error instead of a bare status. Array prototype
lookups include the ES2023 helpers (`toReversed`, `toSorted`, `toSpliced`,
`with`), and duplicate JSON object keys are indexed so parsing stays linear.
The memory probe runs
only the fixed `ps` and `systemd-run --user --scope -p MemoryMax=64M true`
commands with a scrubbed environment, 3 to 5 second timeouts and incrementally
bounded output capped at 4 MiB; the 30 second probe cache matches the Bun
module cache.

## Reproduce

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-agent-card.mjs
node scripts/rust-port-compare-artcraft.mjs
cargo test --locked --manifest-path rust-shell/Cargo.toml
node scripts/check-proxy-parity.mjs --explicit-pairs |
  cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger -- --paired --paired-preflight |
  node scripts/rust-port-dependencies.mjs
```

The agent card comparator matched 77 responses across 22 disposable
`mso-fixture-home` directories with Bun stopped, covering public, HTTPS,
invalid-origin, demo, disabled, loopback port/fallback and session-selector
shapes plus session symlink, permission, corrupt, empty, directory and id
mismatch cases, method rejections and unchanged fixture metadata. The ArtCraft
comparator matched 228 cases across 2 memory-probe variants and 314 responses
across 21 disposable homes with Bun stopped, covering four roles, demo mode,
20-app catalog filters, install-state and job store shapes, JavaScript
prototype lookups, traversal and symlink attacks, scope isolation, artifact
headers and bodies, method and CSRF rejections, directory side effects,
uncertain-session, native lone-surrogate and deep-manifest previews and
canonical root containment. Its synthetic `ps` and `systemd-run` wrappers verified the fixed
command set and that the session secret never reached a child process; dynamic
timestamp and live memory fields are shape-checked and masked for comparison.
Both scripts read fixture files through one `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`
descriptor and never read the live `~/.mso` tree.

## Rollback

Remove the five ownership entries, the route registrations and the new
`agent_card`/`artcraft` modules with their comparator scripts and tests. Bun
already owns the default production path and needs no state migration.
