# Hybrid Svelte 5 + Rust Shell Cutover Runbook

> **Scope & safety contract (updated 2026-11-24).** Legacy Next.js/React was removed from `main` and
> archived in private checkpoint repo `rahmanef63/mso-nextjs-checkpoint`. Production now serves the
> Svelte 5 static UI (`frontend/svelte/build`) via the zero-Next Web Fetch server (`scripts/server.mjs`)
> or through the Rust shell host (`mso-shell-host`). The selector prints a JSON launch plan.
> Setting `MSO_RUNTIME=hybrid` alone never starts a process. Follow the
> [local Rust setup](./RUST-SHELL-PLAN.md#run-the-rust-host) before testing a cutover.
> Switching between standalone
> `scripts/server.mjs` and `mso-shell-host` is reversible with zero state conversion and never mutates
> `~/.mso` (sessions, device approvals, secrets, or stored state). See
> [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md) and [`SVELTE-IMPLEMENTATION.md`](./SVELTE-IMPLEMENTATION.md)
> for architecture and milestone gates.

## Scope & safety contract

- **Fallback mode (`scripts/hybrid-runtime.mjs`):** `scripts/hybrid-runtime.mjs` defaults to
  `runtime: "bun"` (the compatibility token for standalone `scripts/server.mjs`) and falls back if
  `MSO_RUNTIME` is unset, unknown (`unsupported_runtime`), or if any Rust-shell prerequisite fails
  validation (`missing_rust_binary`, `missing_svelte_build`, `invalid_loopback_api_origin`,
  `invalid_port`, or `missing_native_fs_root`).
- **Zero state mutation:** Hybrid mode shares the existing loopback MSO backend API and leaves
  `~/.mso` completely untouched. No migration or state conversion is required on cutover or
  rollback.
- **Strict loopback and host boundaries:** `mso-shell-host` binds strictly to `127.0.0.1`, accepts
  only loopback `--api-origin` targets (`127.0.0.1`, `[::1]`, or `localhost` without credentials,
  paths, or queries), never widens CORS, cookie domains, or public binds, and keeps production
  TLS termination behind the existing operator proxy (for example `https://mso.example.com`).
- **Cutover gate:** Run every preflight check, automated cutover/rollback drill, and real-device
  verification checklist item below on the target host before switching a live `mso.service` unit
  to a two-process configuration.

## 1. Build & preflight checks

Run all commands from the canonical repository root before attempting any opt-in hybrid start.

### 1.1 Build and test the Rust shell workspace

```sh
cd rust-shell && cargo test --workspace && cargo build --release --bin mso-shell-host
```

For strict warning-free release verification (matching [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md)):

```sh
cd rust-shell && RUSTFLAGS="-D warnings" cargo test --workspace && cargo build --release --bin mso-shell-host
```

Expected artifact: `rust-shell/target/release/mso-shell-host`. The [host manifest](../rust-shell/crates/mso-shell-host/Cargo.toml) declares its first-party and external dependencies.

### 1.2 Check, build, and test the Svelte static shell

```sh
bun run svelte:check && bun run svelte:build && bun run svelte:e2e
```

Optional static audit and live Rust host browser smoke:

```sh
bun run svelte:audit
(cd frontend/svelte && bun run test:rust-host)
```

Expected artifact: `frontend/svelte/build/index.html` and static chunk assets.

### 1.3 Validate hybrid runtime selection (fail-safe preflight)

```sh
node scripts/hybrid-runtime.mjs --check \
  --runtime=hybrid \
  --rust-bin=rust-shell/target/release/mso-shell-host \
  --assets=frontend/svelte/build \
  --api-origin=http://127.0.0.1:4005
```

Optional flags supported by `scripts/hybrid-runtime.mjs`:

| Flag | Default / env | Purpose |
|---|---|---|
| `--runtime` | `MSO_RUNTIME` or `bun` | Selects `bun` or `hybrid` |
| `--rust-bin` | `MSO_RUST_SHELL_BIN` or `rust-shell/target/release/mso-shell-host` | Path to compiled `mso-shell-host` binary |
| `--assets` | `MSO_SVELTE_BUILD_DIR` or `frontend/svelte/build` | Path to Svelte static build containing `index.html` |
| `--api-origin` | `MSO_SVELTE_API_ORIGIN` | Required loopback backend origin (`http(s)://127.0.0.1:<port>`, `[::1]`, or `localhost`) |
| `--port` | `4174` | Loopback listen port (`0..65535`) for `mso-shell-host` |
| `--managed-host-template` | `NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE` | Optional split-origin managed-app host template |
| `--native-metrics` | off in this script | Requests the Linux `/proc` metrics handler, which `mso-shell-host` already uses by default on Linux |
| `--native-fs-root <dir>` | off | Isolated fixture only. Leave off for real hosts. |
| `--rollback-plan` | off | Includes machine-readable `rollbackPlan` in JSON output |
| `--sha <sha>` | unset | Embeds `lastKnownGoodSha` into `rollbackPlan` |

Verify the JSON output reports `"runtime": "hybrid"`, `"fallback": false`, `"reason": null`,
non-null `"command"`, and exact `"args"` before proceeding. If `"fallback": true`, resolve the
reported `"reason"` and re-run.

## 2. Automated cutover & rollback drill

Run the automated cutover rehearsal and same-host benchmark on the target host:

```sh
node scripts/cutover-drill.mjs
node scripts/bench-hybrid-same-host.mjs
```

- **`node scripts/cutover-drill.mjs`**: rehearses selecting `hybrid`, verifying live host
  readiness (`/healthz`, static shell response with CSP nonce, API proxy/native boundaries, and
  blocked endpoints), and rolling back to `bun` with zero `~/.mso` state conversion.
- **`node scripts/bench-hybrid-same-host.mjs`**: spawns `mso-shell-host` against a temporary
  jailed directory and a same-host loopback synthetic Node fixture, reporting JSON with:
  - host metadata (`gitSha`, `nodeVersion`, `cpus`, `totalMemMiB`, `platform`, `arch`),
  - `startupReadyMs` (`MSO_RUST_SHELL_READY` emission time), `idleRssKiB`, `activeRssKiB`, and
    `healthzLatencyMs`,
  - `rootHtmlCspTtfb` (50 requests verifying `Content-Security-Policy`, `X-Nonce`, and matching
    inline script nonce),
  - `nativeSysStats` (100 requests to `/api/v1/sys/stats` verifying `X-Mso-Native-Handler: sys_metrics`),
  - `nativeFsSearch` (50 requests to `/api/v1/fs/search?q=bench` verifying
    `X-Mso-Native-Handler: fs_jail` and `.env` exclusion),
  - `upstreamCallsDuringNative` (must equal `0`).

> **Measurement boundary:** `scripts/bench-hybrid-same-host.mjs` compares against a synthetic
> loopback JSON server fixture, not full Next.js SSR. Record the live JSON output from your own
> target host and never quote synthetic numbers as production SLA claims. Reference Wave 9
> Linux x86_64 synthetic-fixture baselines live in [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md).

## 3. Native handlers

On Linux, `mso-shell-host` answers the host metrics routes, `GET /api/auth/me` and two file reads
itself. The older filesystem jail (3.4) is **disabled by default**. Everything else goes to `--api-origin`. The metrics and
jail handlers require a live session checked on **every request** with Bun at
`GET /api/auth/me` over loopback HTTP. Rust accepts only a 204 with an exact route echo.
Missing or revoked sessions receive 401, denied routes receive 403 and an unavailable or
incompatible authority returns 503. The probe has a two-second deadline and an 8 KiB
response cap. Both handlers enforce `GET`-only methods (`405` on mutations), and enforce CSRF `Sec-Fetch-Site`
rejection (`403` on cross-site requests).

### 3.1 Host metrics

- **Default:** on for Linux when `--api-origin` is set. To send these routes back to Bun, add
  `--no-native-metrics` to the host's command line and restart it. No state changes either way.
- Serves Linux `/proc`-backed host telemetry directly in Rust (`X-Mso-Native-Handler: sys_metrics`,
  one session check in Bun per request) for the following routes.
  - `GET /api/v1/sys/stats` (CPU and network change between two samples, memory from
    `/proc/meminfo`, root disk from `statfs`, uptime from `/proc/uptime`),
  - `GET /api/v1/sys/processes` (the 40 busiest processes from `/proc`, as Bun lists them with `ps`).
- `bun scripts/rust-port-compare-sys.mjs` compares both routes with Bun on a synthetic home.
- Other systems keep the Bun path.

### 3.2 Session check

- **Default:** on for Linux when `--api-origin` is set. To send `GET /api/auth/me` back to Bun, add
  `--no-native-session` to the host's command line and restart it. No state changes either way.
- Rust reads the signing secret and the device store path from the host's environment, then from
  `.env.local` in its working directory (`--session-env <file>` names another file), and reads them
  and `~/.mso/auth-devices.json` again for every request. It writes nothing and logs no cookie.
- Rust answers a request without a session cookie, and one whose signature is valid: signed in,
  expired, signed out, unknown device, older session policy.
- **Bun still answers** any other cookie, a screen-capture session, a device store that is missing,
  corrupt or without a current session policy, demo mode, a host name other than loopback or
  `OS_PUBLIC_ORIGIN`, and settings that Rust cannot read plainly. A wrong or missing secret
  therefore costs one forward and signs nobody out. The host prints the reason at startup when it
  leaves every request to Bun.
- If `OS_DEVICE_STORE` is set only in Bun's own service unit and not in `.env.local`, set it for the
  host too. Otherwise the host reads the default store and can report a different answer.
- The answer only tells the UI who is signed in. Every other route still checks the session in Bun.
- `X-Mso-Native-Handler: session` marks an answer from Rust.
- `bun scripts/rust-port-compare-auth-me.mjs` compares the route with Bun on a synthetic home.

### 3.3 File reads

- **Default:** on for Linux when `--api-origin` is set. To send `GET /api/v1/fs/read`,
  `usage`, `list`, `search` and `raw` back to Bun, add `--no-native-files` to the host's command line
  and restart it. No state changes either way.
- Rust asks Bun about every request. Bun checks the session and its role, counts the request against
  the 60 reads or 30 listings and searches a minute that a device has whichever runtime answers,
  writes the audit line for a refused read, and names the read roots. Nothing is configured twice, and
  Rust keeps none of it.
- Rust then applies the rules of `resolveReadable` and `openReadableHandle` in the same order: the
  credential rule and the roots on the path as written, on its real path, and once more on the file
  that was opened. The refusal texts are Bun's.
- `OS_FS_ALLOW_SENSITIVE=1` works as in Bun: it opens the owner's own keys, shell files and tool
  logins, and nothing of MSO's store, `.env*`, `*.pem`, `.npmrc` and the like. Without it they stay
  refused. Bun passes the setting on with each request; the host has no switch for it.
- Scans have the budgets of `listDir` and `searchFs`: two at a time, 10,000 entries, 256 KB and five
  seconds. The two places are per process, so scans that MCP starts in Bun do not take up those of the
  cockpit, and the other way round.
- `fs/raw` sends up to 32 MB, or the part that `Range` asks for, to four open files for each device and
  sixteen in all. Forwarded to Bun, the host drops `Range` and refuses more than 4 MB, so with
  `--no-native-files` larger media does not play.
- **Bun still answers** thumbnails (`thumb=1`), and every request when `OS_AGENT_PROFILES_DIR` or
  `OS_INFRA_STORE` is set, when the host runs as another user or in another mount namespace than Bun,
  for a path with a part named `proc`, for any method but `GET`, and when the reply to the question is
  not clear. It also lists folders itself when its locale does not sort names as English does. An
  older Bun does not know the question and an older host does not know the sensitive setting; both
  leave the request to Bun, so updating one half first is safe.
- `X-MSO-Native-Handler: fs_files` marks an answer from Rust.
- `bun scripts/rust-port-compare-files.mjs` compares these routes with Bun on a synthetic home.

### 3.4 `--native-fs-root <dir>`

**Leave this flag off in production.** The Bun authority denies native filesystem requests
until the native handler can enforce the same root, scope and rate limits. With the flag off,
file requests keep the existing authenticated Bun path. Enabling the flag does not silently
fall back to Bun after a denial.

- Only the isolated test authority permits jailed read-only endpoints in Rust (`X-Mso-Native-Handler: fs_jail`).
  The fixtures use a synthetic session check for each of these routes.
  - `GET /api/v1/fs/list` (bounded to `MAX_LIST_ENTRIES = 500`, skips sensitive entries and
    escaping symlinks),
  - `GET /api/v1/fs/read` (UTF-8 text reads bounded to `DEFAULT_MAX_READ_BYTES = 512 KiB`),
  - `GET /api/v1/fs/search` (bounded to `MAX_SEARCH_DEPTH = 10`, skips `.git`, `node_modules`, and
    symlinks),
  - `GET /api/v1/fs/usage` (jailed path usage summary).
- The directory must exist and resolve to a directory; `scripts/hybrid-runtime.mjs` falls back to
  `bun` (`missing_native_fs_root`) if the path is missing.
- **`fs_jail` security guarantees:**
  - Rejects absolute paths, NUL bytes, backslashes, `..` segments, and symlinks resolving outside
    the canonicalized `--native-fs-root`.
  - Enforces a case-insensitive credential and secret denylist blocking `.env`, `.env.*`, `.ssh`,
    `.gnupg`, `.aws`, `.kube`, `.mso`, `id_rsa`, `id_ed25519`, `credentials.json`, `*.pem`,
    `*.key`, `secrets.*`, and `tokens.*` (including symlinks targeting denied paths).

### 3.5 Hard-blocked endpoints & host security invariants

Regardless of whether Stage R4 flags are enabled or omitted, `mso-shell-host` preserves these
non-negotiable invariants:

- `/api/v1/exec/run` and `/api/v1/editor/exec` remain unlisted and return
  **`404 Not Found`** on all HTTP methods (while `/api/config` is explicitly allowlisted for
  the cockpit Settings/About surface).
- Every HTML response carries a per-request CSP nonce (`Content-Security-Policy` and `X-Nonce`).
- Request bodies remain bounded (`413`), CSRF depth-2 checks stay active, and multi `Set-Cookie`
  headers are preserved without widening cookie domains or CORS.

Use this preflight for a Linux host with native metrics.

```sh
node scripts/hybrid-runtime.mjs --check \
  --runtime=hybrid \
  --rust-bin=rust-shell/target/release/mso-shell-host \
  --assets=frontend/svelte/build \
  --api-origin=http://127.0.0.1:4005 \
  --native-metrics
```

## 4. Real-device & iOS PWA standalone verification checklist

Complete every check against the HTTPS operator origin (for example `https://mso.example.com`)
before declaring a live host cutover verified. Record pass/fail status and device/browser versions
in the rollout log.

### 4.1 Desktop Chromium & Firefox

- [ ] Cold load `/` returns HTTP 200 with `Content-Security-Policy` + `X-Nonce` headers and zero
      console or CSP errors.
- [ ] Sign-in succeeds, session persists across hard reload, and logout clears the active session.
- [ ] Owner device approval, role update, and inline revoke work end to end.
- [ ] AppShell multi-window operations (open, move, resize, close, URL sync, layout persistence,
      and per-window crash boundary isolation) work across light and dark themes.
- [ ] Terminal (`os-terminal` PTY + live SSE) and Assistant (`POST /api/assistant` incremental SSE,
      Stop, Retry) stream cleanly without stalls.
- [ ] Managed-app split-origin routing and WebSocket tunnel work if `--managed-host-template` is
      configured.
- [ ] Blocked routes (`/api/v1/exec/run`, `/api/v1/editor/exec`) return `404`.
- [ ] System Monitor displays stats/processes. If the filesystem flag is enabled, Files displays
      list/read/search/usage, and `.env` / `.mso` / `.ssh` paths remain hidden or denied.

### 4.2 Narrow mobile viewport (390px)

- [ ] Viewport at 390px width renders without horizontal overflow or clipped primary actions across
      `ios`, `android`, and `dashboard` chrome profiles.
- [ ] Modals, 4-tab Settings, Files navigation, and Assistant composer remain reachable with touch
      input and on-screen keyboard / IME composition.
- [ ] Window switching, close buttons, and two-step confirmation dialogs remain legible and
      tappable in both light and dark themes.

### 4.3 iOS Safari standalone PWA

Status: in progress. These four checks need a physical iPhone. They are not
marked done.

- [ ] Adding `https://mso.example.com` to the iOS Home Screen launches in standalone display mode
      (`display-mode: standalone`) without unexpected bounce to full Safari on same-origin routes.
- [ ] Top status bar / notch / Dynamic Island and bottom Home Indicator respect safe-area insets
      (`env(safe-area-inset-top/bottom/left/right)`) in both portrait and landscape orientations.
- [ ] Login cookie persists across app backgrounding, force-quit, and relaunch over HTTPS
      (`/api/auth/me` stays authenticated).
- [ ] SSE streams for `os-terminal` and `assistant` stay responsive during normal use and recover
      cleanly (or surface explicit retry/reconnect) after brief iOS background suspension.

## 5. Zero-data-loss rollback procedure

Because hybrid mode performs no migration on `~/.mso`, rollback is immediate and lossless.

### 5.1 Record the rollback plan and `lastKnownGoodSha` before cutover

```sh
LAST_GOOD_SHA="$(git rev-parse HEAD)"
node scripts/hybrid-runtime.mjs --check \
  --runtime=hybrid \
  --rollback-plan \
  --sha="${LAST_GOOD_SHA}" \
  --rust-bin=rust-shell/target/release/mso-shell-host \
  --assets=frontend/svelte/build \
  --api-origin=http://127.0.0.1:4005
```

Save the printed `lastKnownGoodSha` and `rollbackPlan` JSON in your operator log before changing
runtime configuration.

### 5.2 Switch runtime selection back to `bun`

Route traffic back to the authenticated Bun service and stop the Rust listener.
Unset `MSO_RUNTIME` or explicitly set `MSO_RUNTIME=bun` in the service environment, then confirm
selector resolution:

```sh
node scripts/hybrid-runtime.mjs --check --runtime=bun
```

Expected output fields:

- `"runtime": "bun"`
- `"fallback": false`
- `"reason": "default_bun"`

### 5.3 Preserve `~/.mso` untouched

Do **not** delete, recreate, or re-seed `~/.mso`. All existing session tokens, approved devices,
preferences, and encrypted credentials remain valid across standalone `scripts/server.mjs` and
`mso-shell-host` without conversion.

### 5.4 Stop `mso-shell-host` and verify the standalone `scripts/server.mjs` cockpit

Stop the `mso-shell-host` process (or revert the `mso.service` unit override to run
`scripts/server.mjs`), then verify the cockpit responds on its loopback port (for example
`127.0.0.1:4005`):

```sh
curl -fsS http://127.0.0.1:4005/api/auth/me
```

Confirm `/` loads the Svelte 5 shell, `/api/auth/me` returns the expected auth JSON, and
`mso doctor` reports healthy runtime status (see [`INSTALL.md`](./INSTALL.md) and
[`DISASTER-RECOVERY.md`](./DISASTER-RECOVERY.md) if host recovery is needed). If you ever need
the archived pre-cutover Next.js build, check out the private checkpoint repository
`rahmanef63/mso-nextjs-checkpoint`.

### 5.5 Confirm `lastKnownGoodSha`

Verify the repository checkout matches the recorded `lastKnownGoodSha` and contains no unexpected
modifications:

```sh
git rev-parse HEAD
git status --short
```

Compare `git rev-parse HEAD` against the saved `lastKnownGoodSha`. If a checkout drifted on an
uncommitted tree, preserve local work before switching commits; never run destructive `git reset`
on a dirty checkout.
