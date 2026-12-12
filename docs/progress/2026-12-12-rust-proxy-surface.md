# Rust shell forwards the routes the product already serves

The hybrid score stays 90.2%. This change does not build Tauri packages and
does not switch a live `mso.service` to `MSO_RUNTIME=hybrid`. The default
host remains Bun. Rust stays the opt-in front door.

## What was unfinished in code

`node scripts/check-proxy-parity.mjs` was already green, and that check only
compares the two allowlists with each other. Nineteen `app/**/route.ts`
handlers were on neither list, so `mso-shell-host` answered them 404.

The public ones are now on both tables, with the same method and body limits
as the Bun handlers:

- Apps, flows, JEV, project candidates, slice resources, workflow embeds
- Google integration start and callback
- `/api/sw`, and `/sw.js` rewritten to it the way `lib/http/router.ts` does
- Discord and Telegram channel callbacks, workflow webhooks, temporary shares
- `/integrations`, `/integrations/embed`, and `/integrations/manager` on the
  Rust host only, so a fresh load reaches the Bun HTML document. The Vite
  dev allowlist does not take those paths, so `bun run dev` keeps the Svelte route.

Workflow webhooks, Discord callbacks, and Telegram callbacks skip browser
CSRF on both `proxy.ts` and the Rust host. Each handler still checks its own
secret or provider signature. The channel collection and workflow management
routes stay CSRF-protected.

## What stays denied

- `/api/v1/exec/run` and `/api/v1/editor/exec` stay unlisted. The shell host
  must not gain an exec path.
- `/api/internal/socket-policy` stays unlisted. Bun calls that check in
  process. It is not a public route.

## Linux desktop crate

With WebKitGTK 4.1 installed and Rust 1.100.1, `cargo test` in
`rust-shell/desktop-tauri` passed 13 tests, and `cargo build` produced the
debug binary `mso-desktop-tauri`. The system Rust 1.83 cannot parse current
Tauri 2.13, which needs Rust 1.92. The zero-dependency shell workspace was
left on 1.83. macOS and Windows bundles were not built.

## What this does not close

Stage R1 still needs real Linux, macOS, and Windows Tauri builds. Stage R3
still needs an operator cutover on the host that runs `mso.service`, plus the
rollback drill in `docs/CUTOVER-RUNBOOK.md`. Those gates are outside this
checkout.

## Follow-up: the seven `pr:local` failures

`bun run pr:local` stopped in coverage with seven failures. None of them were
the new proxy rows.

- Hermes uninstall `--dry-run` now returns before the user-bus and Docker
  preflight. The preview only prints the plan, so a host with neither runtime
  can still see it. A real install or uninstall still requires the bus or,
  for Hermes, Docker.
- `vitest.setup.ts` turns off `commit.gpgsign` and `core.fsmonitor` for every
  test process, keeping any config the environment already injected. A full
  parallel run was stalling fixture git commands on the operator's global
  settings and hitting the 15 second suite timeout.
- The three Tool Forge failures were the missing local image
  `mso-forge-sandbox:node22-v1`. That image is built by
  `scripts/provision-forge-sandbox.sh` and is not a source change.

## Verification

- `node scripts/check-proxy-parity.mjs` passed: 115 Rust policies, 106 shared,
  9 Rust-only, 129 app handlers.
- `node --experimental-strip-types --test frontend/svelte/tests/backend-proxy.test.ts` passed, 9 tests.
- `node_modules/.bin/vitest run proxy-machine-protocol.test.ts` passed, 14 tests.
- `cd rust-shell && RUSTFLAGS="-D warnings" cargo test --workspace` passed, 86 tests.
