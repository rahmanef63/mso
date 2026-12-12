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

## What this does not close

Stage R1 still needs real Linux, macOS, and Windows Tauri builds. Stage R3
still needs an operator cutover on the host that runs `mso.service`, plus the
rollback drill in `docs/CUTOVER-RUNBOOK.md`. Those gates are outside this
checkout.

## Verification

- `node scripts/check-proxy-parity.mjs` passed: 115 Rust policies, 106 shared,
  9 Rust-only, 129 app handlers.
- `node --experimental-strip-types --test frontend/svelte/tests/backend-proxy.test.ts` passed, 9 tests.
- `node_modules/.bin/vitest run proxy-machine-protocol.test.ts` passed, 14 tests.
- `cd rust-shell && RUSTFLAGS="-D warnings" cargo test --workspace` passed, 86 tests.
