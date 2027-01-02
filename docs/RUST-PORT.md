# Rust port

The target is a Svelte 5 UI and a Rust application server. Retire Bun only after the
last application route group has moved. The [hybrid shell plan](./RUST-SHELL-PLAN.md#2-why-hybrid-instead-of-a-full-rust-rewrite)
explains why the cockpit moved first. [Migration status](./MIGRATION-STATUS.md) keeps
the route-module, method and proxy counts separate from that historical milestone.

On Linux,
[`mso-shell-host`](../rust-shell/crates/mso-shell-host/src/main.rs) answers these groups in Rust by default:

- **Host metrics:** `GET /api/v1/sys/stats` and `GET /api/v1/sys/processes`. Bun still decides
  whether the session may read them. `--no-native-metrics` sends them back to Bun.
- **Who is signed in:** `GET /api/auth/me`. Rust checks the session cookie itself and passes what
  only Bun can answer to Bun ([details](./CUTOVER-RUNBOOK.md#32-session-check)).
  `--no-native-session` sends all of it back to Bun.
- **File reads:** `GET /api/v1/fs/read`, `usage`, `list`, `search` and `raw`. Bun checks the session,
  counts the request and names the read roots; Rust opens the file or folder
  ([details](./CUTOVER-RUNBOOK.md#33-file-reads)). Bun still makes the thumbnails of `fs/raw`.
  `--no-native-files` sends all of them back to Bun.

The public service worker is opt-in on the cockpit. For an isolated comparison use
`--native-worker-build <build-id>` with the exact identifier for the UI paired with
this binary. The browser requests `/sw.js`, an alias for `GET /api/sw`. Both paths
also support HEAD. Rust embeds [the browser script](../app/api/sw/worker.js)
at compile time. Rebuild the binary when the script changes. Omitting the flag
keeps the Bun proxy responsible for selecting the UI version. The replacement
server uses its runtime build ID. See [the isolated test](./progress/2027-01-01-rust-worker.md).

For the Linux cockpit, `--native-changelog` enables the fixed changelog read
only when Bun grants the current viewer session and confirms the same file
view and checkout. Omit the flag to keep the proxy responsible. Missing files,
uncertain grants and unsupported encodings stay on the Bun path.
[Comparison and limits](./progress/2027-01-01-rust-changelog.md).

An install that serves Bun directly, without the shell host, still gets every group from Bun, so
the TypeScript handlers stay until Bun is no longer an entry point.

The development server also reads [viewer preferences and the Linux feature
index](./progress/2027-01-02-rust-viewer-reads.md). It serves
[verified feature content, stock search and account metadata](./progress/2027-01-02-rust-viewer-content.md).
It also reads the [owner update schedule](./progress/2027-01-02-rust-update-automation.md)
using fixed Linux host probes. Preference, account and timer writes still belong to Bun.
The [owner device listing](./progress/2027-01-02-rust-owner-devices.md)
checks sessions and projects the public fields from one read-only snapshot.
[Owner registry settings](./progress/2027-01-02-rust-surface-settings.md) reuse that
live role check for shell apps and workflow embeds on the Linux development listener.
The [shell app session handoff](./progress/2027-01-02-rust-shell-session-groups.md)
issues the app-bound owner ticket only after the same live check and the reviewed
loopback session registry. Agent group and SSH tunnel reads remain with Bun because
their active process state is not on disk.
[Integration transfer metadata](./progress/2027-01-02-rust-transfer-metadata.md)
uses the same live owner check and the setup public origin. Both temporary
share methods remain with the single Bun index writer.
The [owner state reads](./progress/2027-01-02-rust-state-quota-pack.md)
serve `GET /api/v1/channels` and `GET /api/v1/integrations/composio/session`
from the plain owner JSON stores with owner verification and secret masking.
The [owner agent profile read](./progress/2027-01-03-rust-agent-profiles.md)
serves `GET /api/v1/agent-profiles` from the pinned owner store and tolerant
config read after a live owner recheck. Normalized writer timestamps are checked
natively; other V8 date spellings use the loopback Bun fallback. POST, browser
grants and profile runs stay with Bun, and uncertain sessions use the loopback
Bun fallback.
The [owner memory read](./progress/2027-01-03-rust-owner-memory.md) serves
`GET /api/memory` from the pinned owner memory store with owner verification,
record validation and stable descending timestamps. POST and DELETE memory
writes and the thread routes stay with Bun.
The [Camoufox session read](./progress/2027-01-03-rust-camoufox-session.md)
serves `GET /api/v1/camoufox/session` after an operator or owner session check,
with the isolated viewer origin rules, a one-minute HMAC viewer ticket and the
trimmed VNC password projection. Other Camoufox routes and the
process-local-state reads `GET /api/v1/federation/status` and
`GET /api/v1/sys/slice-resources` stay with Bun.
`GET /api/v1/jev` stays on Bun: its preservation counts pass through the
process-local session file cache, so splitting that read would observe two
different session generations. Both POST handlers stay on Bun.
The [opt-in package reader](./progress/2027-01-02-rust-package-admission.md)
uses a private channel to the same Bun process that admits direct reads.
The public [A2A agent card and ArtCraft reads](./progress/2027-01-02-rust-agent-card-artcraft.md)
serve the card plus the catalog, job list, job item and sandboxed preview
artifact from the development listener with Bun stopped. Uncertain sessions
and JavaScript-specific JSON still fail closed through loopback Bun.

The development server serves [public OAuth metadata and CORS
preflights](./progress/2027-01-02-rust-discovery.md). It also answers
[OPTIONS for registration and integration setup](./progress/2027-01-02-rust-preflight.md).
A separate [MCP preflight pair](./progress/2027-01-02-rust-mcp-audit.md)
retains Bun origin checks and the original framework error audit.
Client registration,
token issuance, authorization and the MCP transport stay with Bun.

The [runtime app list](./progress/2027-01-01-rust-apps.md) is also native on the
development server. Its [installation catalog](./progress/2027-01-01-catalog-cache.md)
checks the owner on every read, including cache hits. Installed services keep the Bun handler.

The [ownership table](../rust-shell/crates/mso-shell-core/src/ownership.rs) lists what Rust owns.
The replacement [`mso-server` router](../rust-shell/crates/mso-server/src/lib.rs) serves the same
groups, the public [MCP client document](./progress/2027-01-01-rust-mcp-client.md), the conditional changelog read, the worker and `GET /api/health`, and answers `404 not_ported` for the rest; it is not a proxy and no
install starts it. The shell host keeps forwarding `/api/health`, because the answer names the Bun
process and the installer uses it to prove that Bun restarted. The default
[service](../scripts/install/service.sh) still starts Bun. No TypeScript route module has been deleted.

The separate [Rust cockpit host](../rust-shell/crates/mso-shell-core/src/server.rs)
does real work: static assets, its own `/healthz`, the groups above and the
[Alfa peer adapter](../rust-shell/crates/mso-shell-host/src/peers/mod.rs). The adapter
validates consent and receipts in Rust but asks Bun for identity, registration and A2A
delivery. Neither a cockpit feature nor a forwarding rule gives `mso-server` ownership of a route.

## Where the code lives

| Path | Role |
|---|---|
| `rust-shell/crates/mso-shell-core`, `mso-shell-host` | Static cockpit host and bounded proxy. Holds the route ownership table (`ownership.rs`) and the handlers that both servers use (`sys_api.rs`, `fs_files.rs`) |
| `rust-shell/crates/mso-session` | Read-only session check from `lib/auth/`, and the `auth/me` answer that both servers use. It writes nothing; sign-in, sign-out and device approval are still TypeScript |
| `rust-shell/crates/mso-server` | The port: axum server, state directory resolver, test home |
| `rust-shell/crates/mso-infra` | Provider clients for step 4. Starts with a Dokploy client that is safe to retry ([`DOKPLOY-IDEMPOTENCY.md`](./DOKPLOY-IDEMPOTENCY.md)); no route uses it yet |
| `rust-shell/crates/mso-integrations` | Integrations catalog for step 4: one readable TOML file per provider in `catalog/providers/`, checked against the TypeScript output. The public MCP document uses its HTTPS origin validator |
| `rust-shell/crates/mso-credential-policy` | First-party policy used by the native filesystem code and sandbox; see [host credential boundary](./HOST-CREDENTIAL-BOUNDARY.md) |
| `rust-shell/crates/mso-sandbox` | Child-process launcher with isolation and environment controls. Existing exec, jobs and PTY have not been switched to it. |
| `rust-shell/crates/mso-vault` | Encrypted store implementation; existing stores have not been migrated to it. |
| `rust-shell/crates/mso-release` | Installer release-pin checks and tooling, not a runtime API route |
| `rust-shell/fixtures/mso-home/` | Synthetic `~/.mso` files with placeholder values only |
| `rust-shell/deny.toml` | Crate policy checked by `cargo deny` |
| `.github/workflows/rust.yml` | Linux format, clippy, workspace tests and crate policy |

The [workspace manifest](../rust-shell/Cargo.toml) lists the shipped crates. Adding a crate
or passing its tests is not a change to the installed service. A group changes ownership
only when the runtime dispatch changes and the previous implementation can be retired.

## Catalog parity before cutover

Rust reads its own integration catalog from TOML. The installed TypeScript handlers
still use the existing catalog. Two tests keep the copies in step:

- `lib/infra/integrations-catalog-fixture.test.ts` (Vitest) fails when the TypeScript catalog
  changes without a new fixture. Regenerate it with
  `bun scripts/dump-integrations-catalog.ts > rust-shell/crates/mso-integrations/tests/fixtures/connection-catalog.json`.
- `rust-shell/crates/mso-integrations/tests/parity.rs` fails until the TOML files in
  `rust-shell/crates/mso-integrations/catalog/` match that fixture.

After step 4 actually switches the integrations routes, the TypeScript catalog and its
fixture generator can be retired. They are still needed today.

## Crate policy

Decided on 2026-12-21: common, widely used crates are allowed, such as tokio, axum or
hyper, serde, rustls and portable-pty.

- `Cargo.lock` is committed and CI builds with `--locked`.
- Licences are limited to the allow list in `deny.toml`. Crates come from crates.io only,
  with no git dependencies and no wildcard versions.
- A pull request that adds a crate says why in its description.
- [`mso-shell-core`](../rust-shell/crates/mso-shell-core/Cargo.toml) directly depends on
  the first-party `mso-credential-policy`, and on Linux on `nix` for the root disk size. The [host](../rust-shell/crates/mso-shell-host/Cargo.toml)
  also uses `getrandom`, `serde` and `serde_json`; the [replacement server](../rust-shell/crates/mso-server/Cargo.toml)
  uses Axum and Tokio. The workspace and host binary are not dependency-free.

## Porting one route group

1. Read the group's `app/**/route.ts`, its handler, the `lib/` code behind it and its tests.
2. Make a test home with `cargo run -p mso-server --bin mso-fixture-home -- /tmp/mso-port-<group>`.
   Start Bun with `HOME=<dir>` and the port with `MSO_HOME=<dir>/.mso`. Never record against
   the live `~/.mso` or real provider accounts: recording runs the real code. Add files to
   the fixture only with placeholder values.
3. Record Bun with [rust-anything](https://github.com/erkamyaman/rust-anything)
   (`rust-anything record`), write the Rust version in `mso-server`, replay every recording
   with `rust-anything diff`, and require `rust-anything gate` to pass.
   Where rust-anything is not installed, a script that sends both servers the same requests
   does this step. [`rust-port-compare-sys.mjs`](../scripts/rust-port-compare-sys.mjs) did it for
   host metrics, where most values change between two calls and a recording cannot be replayed
   byte for byte, and [`rust-port-compare-auth-me.mjs`](../scripts/rust-port-compare-auth-me.mjs)
   for `auth/me`, where the device store also changes between requests.
   [`rust-port-compare-files.mjs`](../scripts/rust-port-compare-files.mjs) covers file reads: roots,
   links, credential paths, sizes and the shared read limit, under six settings.
   The [editor and protocol comparison](progress/2027-01-02-rust-protocol-editor.md)
   checks owner-only metadata, rejection bodies and slash-specific document policy with Bun offline.
   The [owner read fixtures](progress/2027-01-02-rust-owner-reads.md) compare memory
   projections and pin the YAML and error audit behavior that keeps both GETs in Bun.
   The [backup read checks](progress/2027-01-02-rust-backup-reads.md) compare
   history cursor digests and demonstrate why preview and app backups still use Bun.
   The [Skill Market fixture](../scripts/rust-port-check-skill-market.mjs) checks
   owner access, catalog changes during validation, a catalog and content swap at
   CLI install time, duplicate installs and audit counts. GET uses one single-capture
   catalog snapshot for rows and revision calculation. The locked POST pins the
   validated catalog digest, content sha256 and source version into the CLI,
   verifies the installed marker after mutation and fails closed when the catalog
   or marker drifts; the [Skill Market lock note](progress/2027-01-02-rust-skill-market-lock.md)
   records the boundary tests. Both routes remain in Bun.
   The [Files mutation checks](progress/2027-01-02-rust-file-mutations.md) capture
   Bun admission, audit events and effects while both POSTs remain with Bun.
   The [one-use admission experiment](progress/2027-01-02-rust-file-authority.md)
   tests quota, replay, directory identity and interrupted outcomes in isolation.
4. A passing gate only covers recorded inputs. Add Rust tests for auth refusals, error paths
   and file writes. Exec, PTY and child processes need their own tests (environment scrub,
   credential deny list, timeouts), because rust-anything does not describe how it checks them.
5. Run a shadow comparison on loopback, Bun on port 4005 and `mso-server` on 4006.
6. Move the group: add it to `ROUTES` in `rust-shell/crates/mso-shell-core/src/ownership.rs` and
   change runtime dispatch for that group in the same pull request. Verify the installed entry
   routes to Rust and that reverting the change restores Bun. A new entry in the cockpit's
   Bun proxy allowlist alone does not switch ownership.

The porting recipe uses isolated fixtures. It does not require installing tools or changing
services on a live host.

## Steps

| Step | Scope | Source today | Audit items folded in | Status |
|---|---|---|---|---|
| 0. Setup | Workspace, crate policy, test home, Rust CI, first route | `rust-shell/` | Tests in CI | In progress |
| 1. Read API | Health, sys, file reads, `auth/me` | `app/api/health`, `app/api/v1/sys`, `app/api/v1/fs`, `lib/host` | Compare outcomes, including denials | Host metrics (`sys/stats`, `sys/processes`) `auth/me` and the file reads (`fs/read`, `usage`, `list`, `search`, `raw`) in the shell host. Host metrics and file reads still ask Bun to check the session, and thumbnails are still Bun's. Health in development Axum only |
| 2. Auth, OAuth, MCP | Sessions, devices, OAuth PKCE and the planned v3 MCP surface | `lib/auth`, `app/oauth`, `app/mcp`, `lib/mcp/v3`, `lib/capabilities` | Keep the [current MCP catalog](./generated/MCP-CATALOG.md) distinct from the port target | Policy and vault crates exist, and the read-only session check from step 1; nothing that signs, writes or approves has moved |
| 3. Host operations | Exec, jobs, PTY, file writes, terminal SSE | `lib/host` | Environment scrub, credential limits | Sandbox crate exists; exec/jobs/PTY cutover pending |
| 4. Infra and integrations | Dokploy, Cloudflare, GitHub, Vercel, Convex and the rest; setup pages in Svelte | `lib/infra`, `app/integrations` | Idempotent Dokploy calls (client in `mso-infra`, not wired yet), no compressed code ([`COMPRESSED-CODE.md`](./COMPRESSED-CODE.md)) | Started: catalog data in `mso-integrations` |
| 5. Managed apps | Hermes, OpenClaw, 9Router, Orca, n8n, Camoufox, ArtCraft, Docker, systemd | `lib/managed-apps`, `lib/camoufox`, `lib/artcraft`, `scripts/managed-app-*` | Orca tests | Not started |
| 6. Agents and workflows | Agent sessions, subagents, workflows, schedules, A2A, channels, model streams, memory | `lib/agent`, `lib/workflow`, `lib/a2a`, `lib/channels`, `lib/ai`, `lib/models` | Preserve per-call authorization | Alfa has a native cockpit adapter, not an Axum migration of these domains |
| 7. Retire Bun | `mso` CLI in Rust, installer downloads a signed release binary, Bun and backend `package.json` removed | `bin/`, `scripts/cli`, `scripts/install*` | Installer pinned to releases, docs cleanup | Not started |
