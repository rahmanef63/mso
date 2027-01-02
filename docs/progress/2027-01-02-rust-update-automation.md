# Owner update schedule and shared process state

Only `GET /api/v1/sys/update/automation` moves to the standalone development
server. The [method ledger](../MIGRATION-STATUS.md#development-reads-2027-01-02)
separates this from the Linux cockpit and installed dispatch.

## Contract

`lib/host/sys-update-automation-service.ts` calls `verifyAuth(req)`. The
`/api/v1/sys/update` owner prefix in `lib/agent/server.ts` applies before
preferences, state files or commands are touched. Demo, anonymous, revoked,
viewer and operator requests receive 401 with `{"error":"unauthorized"}`.
GET has no rate-limit or audit call. POST remains with Bun because it changes
preferences, installs or removes the timer and audits `sys.update`.

The response preserves `prefs, timer, active, last, drift, supported, reason`
in that order. `active` requires the opt-in preference and an installed,
enabled timer. The timer's own active flag is separate. A missing or corrupt
display store uses defaults. Failure counts use JavaScript number coercion.
Detail is limited to 300 UTF-16 code units. A split surrogate, ambiguous
document, relative path or incompatible home requires Bun.

## Reusable read probes

`mso-server/src/host_probe.rs` accepts an enum of fixed programs and argument
lists. No request controls a command, working directory, argument or timeout.
Each command starts without stdin, with a cleared environment and an allowlist
for host discovery. Output is capped at 1 MiB per pipe. Stderr and manager
environment output are discarded. Timeout or cancellation kills the child.

| Host question | Deadline | Observable rule |
| --- | --- | --- |
| Current Git branch | 20 s | Stop support checks unless the branch is main. Preserve detached and failed branch reasons. |
| User manager available | 10 s | A failed probe allows the Linux setsid version check with a 5 s deadline. |
| Service loaded, user and restart policy | 10 s each | Probe concurrently. Report failures in load, restart, then user order. Bun 1.4 derives the displayed owner from USER with an unset fallback of unknown. |
| User timer loaded, enabled and active | 10 s each | Probe concurrently. Only loaded timers get the next-run query. Empty or n/a means null. |

The two listeners must use the same checkout, environment and owner stores.
Uncertain sessions, unsupported platforms, relative PATH entries and Git
checkout overrides delegate to the configured loopback Bun route. An absent
fallback returns 502. A failed probe follows the corresponding Bun status
rule without changing timer state. The fixed probes assume trusted host tools.

## Synthetic evidence

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-automation.mjs
node scripts/rust-port-check-shared-quota.mjs
```

The first script supplies an isolated PATH with synthetic git, systemctl and
setsid programs. It checks the exact commands, credential filtering, body
bytes, status, headers and file metadata across 24 comparisons. Bun stops
before the native checks. A mismatched signing secret tests both successful
fallback and offline refusal. POST with and without slash and GET on the
parent path remain unported. No real service manager or updater is invoked.

## Shared quota prerequisite

The second script exercises two isolated Bun listeners with the same synthetic
device store. A synthetic apt command replaces package scans. Project queries
omit required parameters so the index is never opened.

| GET path | First listener | Second listener with the same device |
| --- | --- | --- |
| `/api/v1/sys/packages` | Request 11 returned 429 | 200 |
| `/api/v1/projects/candidates` | Request 31 returned 429 | 400 for missing query after admission |

Both limits persisted for the original device while a second device could
proceed. The clock test confirms the fixed window includes the reset instant.
Privileged keys share a 4,096-entry pool with recency refresh and eviction.
Untrusted churn cannot reset it. Independent counters would give extra quota.

**Proposed development boundary.** Keep one admission authority in the Bun
process that imports `lib/host/rate-limit.ts`. Before routing a limited read
natively, provide an owner-private local channel with peer checks. Accept only
a known route and the original session context. Revalidate the live device
and role in Bun, derive the key and policy there, and charge exactly once.
Bind a one-use decision to the request. Delegate the whole request before
admission if the channel is absent. After an uncertain or consumed decision
fail closed without replay. Do not expose quota keys or limits as HTTP inputs.
Verify alternating requests across both dispatchers, concurrent last-slot
contention, revocation, expiry, eviction and lost replies before cutover.

## Other held routes

- Package reads require viewer access and ten admissions per actor per minute.
  Service inventory requires viewer and logs require operator. Each service
  read has its own 30-per-minute actor key. Preserve the route-specific 429s.
- Project candidates require a live viewer device and consume quota before
  validation. Index rebuilding, pruning and disk writes need separate proof.
- Parent update status also reads the update log, offline PID state and Git
  facts, checks conflicts and runs the runtime checker. It has separate
  checkout and process dependencies beyond these fixed probes.
- Federation status and slice resources depend on live Bun workers and counters.
  AI usage combines credential probes with a process-local cache and cooldown.
- A malformed forwarded scheme on MCP OPTIONS can produce a framework error
  and an audit record in `lib/http/server-bootstrap.ts`. Preserve both in one
  authority before transferring that method.

For rollback, revert development dispatch, probe and store changes, the GET
ownership entry, tests and ledger together. No persistent data conversion
or production action is needed.
