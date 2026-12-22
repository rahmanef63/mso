# Development

## Setup

```bash
git clone https://github.com/rahmanef63/mso.git && cd mso
curl -fsSL https://bun.sh/install | bash   # if bun is missing (see "Package manager" below)
bun install --frozen-lockfile
bun run svelte:install
MSO_DEMO_MODE=1 bun run dev                # http://localhost:3000, synthetic data
```

Plain `bun run dev` starts only the interface. To use a real backend, see
[Run against a real backend](../CONTRIBUTING.md#run-against-a-real-backend).

## Layout

Every built-in UI feature is a self-contained **Svelte 5 module** under `frontend/svelte/src/lib/<module>/`
with a declarative entry in `frontend/svelte/src/lib/feature-contracts.ts` and registration in
`frontend/svelte/src/lib/shell/shell-registry.ts`. The native Rust shell host lives in `rust-shell/`,
and the zero-Next Web Fetch HTTP router lives in `lib/http/`.
Features that should update independently without rebuilding MSO core can instead be packaged
as **modular feature packages** under `~/.mso/features/<id>/` using `bun run feature:pack`
(see [MODULAR-FEATURES.md](./MODULAR-FEATURES.md)). Host access is bounded in
`lib/host` (Node `fs`/`child_process`, filesystem-jailed) behind signed-cookie plus live device-role auth
(`lib/auth`). See [ARCHITECTURE.md](./ARCHITECTURE.md).

## Quality gates

TypeScript enforces `noUnusedLocals` and `noUnusedParameters`. Remove genuinely unused imports/declarations; keep required side effects and use an explicit `_` prefix only for positional interface/callback arguments.

```bash
bun run gate:plan           # inspect change-aware verification plan for current diff
bun run gate:smart          # fast change-aware gate for local/PR iteration (--with-build / --full optional)
bun run check:features      # automated feature contract & ratchet validator (feature.boundaries.json)
bun run verify              # full repository quality gate (Svelte steps run only when frontend/svelte changes locally)
bun run test:features        # one process per area; exit 2 means skipped/incomplete evidence
bun run audit:strict         # fail closed on missing/malformed dependency evidence
bun run security:ultimate   # release assurance: independent scanners + component security review + DAST
```

The supported full-test host is Linux with Docker available. Provision the local-only fixture image once with `bun run forge:sandbox` before running `bun run verify`; missing sandbox prerequisites now fail the Forge tests instead of skipping them. Secret-path tests create disposable synthetic home/app directories and never read or create production `.env.local`.

`bun run lint` accepts zero warnings. Unit/integration suites contain no conditional skips. The four HTTP smoke tests belong to the explicit production suite (`E2E_BASE_URL=http://host:port bun run smoke`); missing configuration fails, and every required release journey runs them against its built synthetic server before browser checks.

The **committed source of truth** for pre-push policy is `scripts/gates.sh`. The
actual `.git/hooks/pre-push` file is an intentionally tiny untracked shim; reinstall it
idempotently with `bash scripts/gates.sh --install`.

On non-`main` feature branches, `scripts/gates.sh` automatically runs `scripts/run-smart-gate.mjs --pr-fast`
(typecheck, changed-file lint, all static checks including `check-features.mjs`, and affected Vitest
targets — typically 20–45 s). `bun run pr:local` first checks the generated changelog with
`MSO_CHANGELOG_STRICT=1`, matching GitHub Actions even on a feature branch. After committing
changes, run `node scripts/gen-changelog.mjs` and commit the generated file with a
`docs(changelog):` subject. The full release gate on `main`, in CI and in local PR verification
runs `bun run verify`, the changelog check, the strict high/critical dependency audit, and an
out-of-tree production build plus mandatory synthetic browser journeys (`scripts/verify-build.sh`
with `--reflink=auto` and optional `MSO_E2E_JOBS=2`).
`check-contrast.mjs` blocks palette regressions. None of the build verification touches the live
checkout's `frontend/svelte/build`. For conflict-free PR documentation, write per-PR progress notes under
`docs/progress/YYYY-MM-DD-<slug>.md` instead of prepending to `docs/PROGRESS.md`.

The local dependency audit may explicitly skip an unavailable registry; that is not a security pass.
`bun run audit:strict`, the pre-push gate, and the assurance runner reject incomplete evidence. `test:features` distinguishes
PASS, PARTIAL, SKIPPED and FAIL. Per-area exact-include configurations and result-set validation prevent substring-filter double counting; a root inventory contract prevents unregistered root tests. Slices without colocated unit tests are listed as coverage gaps,
not invented successes. The required browser fixture covers public guides, direct login/return, launcher clicks and desktop/phone reflow, plus real local-provider rejection and immediate role demotion. Live third-party OAuth still needs provider-specific acceptance.
The gate has no sibling-repository runner or dormant Convex deployment step. Worktree hook installation
uses Git's shared hook path rather than assuming `.git` is a directory.


## Browser release fixtures

Install the pinned browser once with `node_modules/.bin/playwright install chromium`
(on CI use `--with-deps`). `scripts/verify-build.sh` runs `e2e:release` against the
same out-of-tree build. A missing browser or failed journey blocks the push; no
production password, approved device, or integration is borrowed. Fixture stores,
filesystem roots and provider endpoints are temporary and loopback-only. Normal
CI runs the same journeys after its production build. A daily dependency job
runs the strict audit so advisory status cannot silently age out.

Coverage floors are statements 42%, branches 40%, functions 32%, lines 43.5%,
ratcheted from the measured audit baseline. These are regression floors, not a
claim that every feature is covered. Two-instance tests independently load origin,
widget CSP and external app catalogs. The literal guard is supporting evidence,
not a substitute for runtime isolation tests.

## Bundle boundaries and performance verification

`bun run bundle:report` reads an existing production build; `bun run bundle:check`
enforces `scripts/bundle-budget.json`. `scripts/verify-build.sh` runs the budget
and `scripts/e2e/bundle-performance.mjs` on its isolated committed build; CI runs
the same checks after its production build. The
browser journey checks all five shells, absence of graph/editor/terminal/ONNX
runtime chunks on cold startup, delayed first-open/close/reopen Search, eager
clipboard capture, and retained Inspector tab state. It uses synthetic stores.

### Perceived-performance measurement

Bundle bytes are deterministic; the numbers a person actually feels are not, so
they live in a separate, deliberately weaker gate.

| Command | What it does | Gates a push |
|---|---|---|
| `bun run perf:probe` | Cold load at Slow 4G + 4× CPU against a synthetic fixture (or `--base=`), writes `perf-report.json` | no |
| `bun run perf:check` | Enforces `scripts/perf-budget.json` against a report | **yes** |
| `bun run perf:hydration` | Mark chain: FCP → last JS byte → shell mount → first paint of icons → LCP | no |
| `bun run perf:tasks` | CDP-trace attribution of every long task to the script that owns it | no |
| `bun run perf:apps` | Per-app open latency, fetched chunks and long tasks caused | no |

`perf:hydration` is the one that answers "what actually gates LCP". Reading it off the
LCP element tag does not work: an element that ends up largest can be painted arbitrarily
late by JavaScript, so `SPAN` or `IMG` says nothing about the cause. On this shell the
chain is decisive — FCP ~1.2 s, mount ~2.6-2.9 s, LCP ~3.2-4.0 s — which means LCP is
gated by downloading and executing ~940 KB of first-load JS, not by first paint.

`perf:check` fails hard on a **missing** measurement — a silent zero is how a perf gate
dies — and on a 2× TBT blowup against `scripts/perf-baseline.json`, because this box also
serves production and a wall-clock gate that flakes gets muted. The TBT comparison is
skipped, with a printed reason, when the host 1-minute load average is above
`enforce.maxLoadAvg1ForTiming`: the same commit measures 138 ms idle and 794 ms under load,
and the baseline is an idle measurement. CI runs this in the `verify` job. Bundle bytes are
deliberately *not* re-gated here: `check-bundle.mjs` already gates gzip bytes
deterministically from build output, while a browser-measured byte count includes deferred
chunks and moves. Targets in the budget file (`tbtMs 150`, `lcpMs 2500`,
`initialGzipBytes 256000`) are the Svelte 5 / Rust Shell performance targets from `docs/archive/MSO-MIGRATION.md`
and are printed alongside live measurements.

Regenerate the baseline with `node scripts/perf-probe.mjs --json` and commit the
runs. Do that deliberately after a real improvement, not to silence a failure.


The report deduplicates eager catch-all entry chunks plus the framework runtime.
It lists `nomodule` polyfills separately: charging them to modern browsers would
overstate first-load bytes. Gzip/Brotli values are compression estimates, not
network timings or an LCP/INP benchmark. Actual selected-shell and feature-driven
lazy downloads are checked separately in the browser. Font limits apply to
preloaded files, not to fonts subsequently needed by visible monospace text.

Optional background-removal engines/models, model quality defaults, production
artifact packaging and build-cache retention are unchanged. Do not delete WASM
or enable site-wide cross-origin isolation just to make a size number smaller.

## Comparison governance

`docs/comparison-data.json` is the only hand-edited comparison source. It records criterion
definitions, per-product notes, official source URLs, and repository evidence for every MSO rating.
Do not hand-edit the generated README comparison reference or `docs/COMPARISON.md`. After an implementation or
source review:

```bash
node scripts/gen-comparison.mjs
node scripts/gen-comparison.mjs --check
```

The checker validates MSO evidence paths, restricts competitor links to reviewed official hosts,
requires the SEO-readable status words `Strong`, `Partial`, and `Not offered`, and expires the
comparison after 90 days. A rating may improve only after its repository evidence exists.
Specialist boundaries and the prioritized execution sequence live in
`docs/COMPETITIVE-ROADMAP.md`.

## Dependency update policy

Dependabot keeps production, development, and GitHub Actions updates visible, but a green security
scan is not enough to merge a dependency change: the repository `Verify` job must pass too. Minor
and patch updates are grouped to reduce PR noise. Major toolchain updates are evaluated separately
because they can require source or configuration migrations.

ESLint 10 (`eslint@^10.0.0`, `@eslint/js@^10.0.1`) is active on `main` after removing Next.js and its
legacy ESLint plugin stack. TypeScript 7 remains temporarily held in `.github/dependabot.yml` while
`typescript-eslint` completes TypeScript 7 compatibility. Remove an ignore only after the isolated
candidate passes typecheck, lint, repository checks, and the out-of-tree production build. This is a
compatibility hold, not a permanent version pin and not an exemption from Dependabot security updates.

### Security scanners run as your own uid, never as root

Every `docker run` in `.github/workflows/security-core.yml` and any local reproduction of one needs
`--user "$(id -u):$(id -g)"`. This is not tidiness.

This repository is a **partial clone** (`blob:none` in `.git/config`). Run gitleaks as root against
a read-write mount and its `git` sees missing blobs, decides the repo is corrupt, promisor-fetches
during the scan, and rewrites refs and logs — as root. Observed once: 67 files under `.git` became
root-owned, `git commit` then failed with `unable to append to '.git/logs/HEAD': Permission denied`,
and `sudo` here needs an interactive password.

Recovery, without sudo, when it does happen:

```
docker run --rm -v "$PWD/.git:/g" alpine chown -R "$(id -u):$(id -g)" /g
git fsck --no-progress --connectivity-only   # dangling commits are normal; errors are not
```

Prefer `:ro` on the mount for scanners that only read, and `--network=none` for gitleaks, which
never needs the network once the clone is complete.

## Deploy — and the build hazard ⚠️

mso deploys via **systemd on the VPS**, not `git push` (no webhook, no Dokploy/
Vercel). The normal release path is:

```bash
bun run ship "feat(scope): describe the verified change"
```

That command commits, regenerates the changelog, runs the push gates and out-of-tree
build, then builds in place, replaces the service process and verifies the served CSS
chunk. When launched through MSO/MCP, the gated push stays attached but finalization
is handed to the owner transient `mso-self-update.service` unit; otherwise replacing
`mso.service` would terminate the MCP call that launched it. Track completion with:

```bash
systemctl --user is-active mso-self-update.service
tail -f ~/.mso/self-update.log     # success ends with UPDATE OK
```

A direct manual build-and-replace remains available for recovery, but it bypasses the
release gates and should not be the normal path.

**Committing by hand instead of through `ship`.** The changelog lists commit subjects, so it
can only be regenerated *after* the commit exists — which means any commit touching `docs/`
leaves `docs/CHANGELOG.md` stale by default. Run `node scripts/gen-changelog.mjs` and commit
the result **before** considering the change finished, not after the gate tells you: every
`docs/` commit here has cost an extra round trip for forgetting exactly this. `ship` does it
for you by folding the regenerated file into the same commit with `--amend`; if you commit by
hand, expect two commits or one extra `--amend`.

A `docs/`-only commit is not exempt. The generator lists every commit subject except the ones
that only regenerate this file, so a commit that edits prose still adds a line and still leaves
`docs/CHANGELOG.md` stale. That is precisely how this rule got written: three separate
`docs/`-only commits in one session each needed a second commit to regenerate the file.

**`bun run build` refuses when a live MSO runtime serves the same checkout.**
Overwriting `frontend/svelte/build` under a live server can make already-served HTML reference
chunk hashes that no longer exist on disk → **the live site breaks until you restart**.

Use `mso build` for the normal out-of-tree compile proof and `mso deploy` for a
production replacement. To test runtime behaviour without risking prod, use a
**separate checkout / a demo instance** on a different port — built with `MSO_DEMO_MODE=1` and
served with `NEXT_PUBLIC_OS_DEMO=1` on `:4006` via its own systemd unit. For a
non-destructive static check, `bun run typecheck && bun run lint` is the cheap gate.

Recovery if a chunk mismatch is live: wait for any active self-update finalizer to
finish, then run `mso update --rebuild` and re-run the post-deploy smoke check.

## Package manager: Bun runs the server

**Bun is the package manager and the HTTP server.** Prod `ExecStart` is
`bun scripts/server.mjs`. `tsc`, `eslint`, and `vitest` still ship a
`#!/usr/bin/env node` shebang, and `bun run <script>` honours a shebang, so those
tools execute under Node. `.nvmrc` and `engines.node` pin that tool runtime.
`node-pty` is built against the Node ABI. The locked node-gyp cache in
`scripts/install/node-gyp.sh` is the one installer step that still calls `npm ci`.
Migrated from pnpm on 2026-08-03; `bun.lock` is committed and `pnpm-lock.yaml` is gone.

Three things that will bite:

- **`bun run test`, never `bun test`.** `bun test` is bun's own builtin runner. It
  shadows the `test` script, ignores `vitest.config.mts` (losing the `**/zz-*` exclude
  and the named root includes for `proxy.test.ts` / `proxy-websocket.test.ts`), cannot
  run suites that use `vi.mock`, and **exits 0 having run nothing** — so `verify` goes
  green while testing zero files. Same trap in CI.
- **`node-pty` must stay in `trustedDependencies`.** It has no Linux prebuild, so it compiles at install time (hence the C++ toolchain + python3 requirement), and bun skips lifecycle scripts unless the package is trusted. Terminal code reaches it through the narrow `lib/host/terminal-api.ts` facade; unrelated routes no longer import a giant host barrel. Gate any dependency change on `node -e "require('node-pty')"` because PTY functionality is still release-critical.
- **Never `bunx`/`bun x` in a deploy script.** Unlike `pnpm exec`, bunx *downloads* a
  missing package and runs it. On the box that serves an authenticated remote shell,
  that turns a capability check into a fetch-and-execute. Call `node_modules/.bin/<tool>`
  directly (see `scripts/post-deploy-smoke.sh`).

`unrs-resolver` and `protobufjs` postinstalls stay **untrusted/blocked** — both work
from their prebuilt binaries. Don't "fix" the `bun pm untrusted` warning by trusting
them. `sharp` was a third entry until 0.35.0 removed its install script entirely; do
NOT add it to `trustedDependencies` to "restore" anything.

For deeper Files/Settings and Preview acceptance, run `bash scripts/verify-build.sh --extended`. It reuses the isolated production build and synthetic credentials; legacy browser scripts no longer read deployment secrets. Media samples skip only when ffmpeg or a system PDF is unavailable.

## Locked native build bootstrap

The installer provisions `node-gyp` from the dedicated manifest and integrity-locked
`package-lock.json` in `scripts/install/node-gyp/`. This does not change MSO's Bun
package manager or add the build tool to the browser/runtime dependency graph.
`npm ci --ignore-scripts` runs only in a private staging directory; successful
payloads are published into a manifest-hash cache below `MSO_NODE_GYP_PREFIX` (or
the normal user cache). Cache hits require matching manifests and the expected
runner version. Failed downloads cannot publish a partial runner, replace the
installer recovery trap, or remove the application's `node_modules`.

node-gyp 12.4.0 replaces `make-fetch-happen` with `undici`, removing
`http-cache-semantics`. Its engines (`^20.17.0 || >=22.9.0`) cover MSO's Node range.
node-gyp 13 requires `^22.22.2 || ^24.15.0 || >=26.0.0`, narrower than `^22.12.0`,
so Dependabot continues ignoring node-gyp major updates.

Update the exact tool version in that manifest and regenerate its lock with
`npm install --package-lock-only --ignore-scripts --no-audit --no-fund --prefix scripts/install/node-gyp`.
Review the dependency diff, run `npm audit --prefix scripts/install/node-gyp --omit=dev --audit-level=high`,
and run `bun run test scripts/install-node-gyp.test.ts` plus the installer lifecycle
checks. CI and the scheduled dependency audit check this lock independently;
Dependabot tracks its npm manifest separately. A local pass is
not proof that a previously published GitHub security alert has closed.

## Test dependency update boundary

`bun run test` and `bun run coverage` first run `scripts/check-test-toolchain.mjs`.
The installed `vitest` and `@vitest/coverage-v8` versions must match exactly, including
patch versions; the guard does not download packages or lower coverage thresholds.
Update both direct versions and `bun.lock` together. Dependabot's `test-toolchain`
group keeps the runner and `@vitest/*` providers out of unrelated dependency groups.

The application, installer, doctor and Vitest 5 toolchain share the supported Node range
`^22.12.0 || ^24.0.0 || >=26.0.0`; see the [official migration guide](https://vitest.dev/guide/migration/).
The application runtime baseline remains `.nvmrc`; `@types/node` tracks that baseline,
so moving its major requires an explicit runtime compatibility review. A successful
compile with newer typings does not prove the APIs exist on the oldest supported runtime.
