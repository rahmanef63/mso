# Rust port

MSO is moving to two runtimes only: Svelte 5 for the UI and Rust for everything the
server does. Bun, `scripts/server.mjs` and the TypeScript backend in `lib/` and `app/`
retire once the last route group has moved. This replaces the "intentionally
TypeScript/Bun" backend described in [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md#2-why-hybrid-instead-of-a-full-rust-rewrite).
Counts of what has moved stay in [`MIGRATION-STATUS.md`](./MIGRATION-STATUS.md).

Status on 2026-12-21: step 0 (workspace, crate policy, test home, CI). One route,
`GET /api/health`, is ported to the development binary. Nothing in an install uses it yet.

## Where the code lives

| Path | Role |
|---|---|
| `rust-shell/crates/mso-shell-core`, `mso-shell-host` | Existing zero-dependency static host that forwards the API to Bun |
| `rust-shell/crates/mso-server` | The port: axum server, route ownership table, state directory resolver, test home |
| `rust-shell/crates/mso-infra` | Provider clients for step 4. Starts with a Dokploy client that is safe to retry ([`DOKPLOY-IDEMPOTENCY.md`](./DOKPLOY-IDEMPOTENCY.md)); no route uses it yet |
| `rust-shell/crates/mso-integrations` | Integrations catalog for step 4: one readable TOML file per provider in `catalog/providers/`, checked against the TypeScript output; no route uses it yet |
| `rust-shell/crates/mso-credential-policy` | Which paths and environment variables hold credentials, shared by the FS API and the sandbox ([`HOST-CREDENTIAL-BOUNDARY.md`](./HOST-CREDENTIAL-BOUNDARY.md)) |
| `rust-shell/crates/mso-sandbox` | Launcher for every child process: namespaces, hidden credential paths, private `/proc`, clean environment |
| `rust-shell/crates/mso-vault` | Encrypted credential store (XChaCha20-Poly1305) |
| `rust-shell/fixtures/mso-home/` | Synthetic `~/.mso` files with placeholder values only |
| `rust-shell/deny.toml` | Crate policy checked by `cargo deny` |
| `.github/workflows/rust.yml` | Linux format, clippy, workspace tests and crate policy |

Later steps add crates under `rust-shell/crates/` (for example `mso-auth` or `mso-infra`)
and list them in the workspace `Cargo.toml`.

## Data that moved out of TypeScript

Catalog data now lives in data files that Rust reads, not in TypeScript modules. While the
TypeScript host still serves the route, both exist, and two tests keep them equal:

- `lib/infra/integrations-catalog-fixture.test.ts` (Vitest) fails when the TypeScript catalog
  changes without a new fixture. Regenerate it with
  `bun scripts/dump-integrations-catalog.ts > rust-shell/crates/mso-integrations/tests/fixtures/connection-catalog.json`.
- `rust-shell/crates/mso-integrations/tests/parity.rs` fails until the TOML files in
  `rust-shell/crates/mso-integrations/catalog/` match that fixture.

When step 4 moves the integrations routes, the TypeScript modules, the dump script and the
Vitest test are deleted and the TOML files are the only copy.

## Crate policy

Decided on 2026-12-21: common, widely used crates are allowed, such as tokio, axum or
hyper, serde, rustls and portable-pty.

- `Cargo.lock` is committed and CI builds with `--locked`.
- Licences are limited to the allow list in `deny.toml`. Crates come from crates.io only,
  with no git dependencies and no wildcard versions.
- A pull request that adds a crate says why in its description.
- `mso-shell-core` stays zero-dependency until its routes move into `mso-server`.

## Porting one route group

1. Read the group's `app/**/route.ts`, its handler, the `lib/` code behind it and its tests.
2. Make a test home with `cargo run -p mso-server --bin mso-fixture-home -- /tmp/mso-port-<group>`.
   Start Bun with `HOME=<dir>` and the port with `MSO_HOME=<dir>/.mso`. Never record against
   the live `~/.mso` or real provider accounts: recording runs the real code. Add files to
   the fixture only with placeholder values.
3. Record Bun with [rust-anything](https://github.com/erkamyaman/rust-anything)
   (`rust-anything record`), write the Rust version in `mso-server`, replay every recording
   with `rust-anything diff`, and require `rust-anything gate` to pass.
4. A passing gate only covers recorded inputs. Add Rust tests for auth refusals, error paths
   and file writes. Exec, PTY and child processes need their own tests (environment scrub,
   credential deny list, timeouts), because rust-anything does not describe how it checks them.
5. Run a shadow comparison on loopback, Bun on port 4005 and `mso-server` on 4006.
6. Move the group: add it to `ROUTES` in `rust-shell/crates/mso-server/src/routes.rs` and
   change the forwarding rule in `mso-shell-host` in the same pull request. Reverting that
   pull request moves the group back to Bun.

rust-anything is not installed on the MSO host yet; installing it waits for the owner's approval.

## Steps

| Step | Scope | Source today | Audit items folded in | Status |
|---|---|---|---|---|
| 0. Setup | Workspace, crate policy, test home, Rust CI, first route | `rust-shell/` | Tests in CI | In progress |
| 1. Read API | Health, sys, file reads, `auth/me` | `app/api/v1/sys`, `fs`, `lib/host` | Dead modules are not ported | Not started |
| 2. Auth, OAuth, MCP | Sessions, devices, OAuth PKCE, `/mcp` with the 20 v3 tools only | `lib/auth`, `app/oauth`, `app/mcp`, `lib/mcp/v3`, `lib/capabilities` | Safe defaults, encrypted credentials, no legacy catalog | Not started |
| 3. Host operations | Exec, jobs, PTY, file writes, terminal SSE | `lib/host` | Environment scrub, credential limits | Not started |
| 4. Infra and integrations | Dokploy, Cloudflare, GitHub, Vercel, Convex and the rest; setup pages in Svelte | `lib/infra`, `app/integrations` | Idempotent Dokploy calls (client in `mso-infra`, not wired yet), no compressed code ([`COMPRESSED-CODE.md`](./COMPRESSED-CODE.md)) | Started: catalog data in `mso-integrations` |
| 5. Managed apps | Hermes, OpenClaw, 9Router, Orca, n8n, Camoufox, ArtCraft, Docker, systemd | `lib/managed-apps`, `lib/camoufox`, `lib/artcraft`, `scripts/managed-app-*` | Orca tests | Not started |
| 6. Agents and workflows | Agent sessions, subagents, workflows, schedules, A2A, channels, model streams, memory | `lib/agent`, `lib/workflow`, `lib/a2a`, `lib/channels`, `lib/ai`, `lib/models` | | Not started |
| 7. Retire Bun | `mso` CLI in Rust, installer downloads a signed release binary, Bun and backend `package.json` removed | `bin/`, `scripts/cli`, `scripts/install*` | Installer pinned to releases, docs cleanup | Not started |
