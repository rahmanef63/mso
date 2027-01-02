# Migration status

This file is the only place that states how far the Svelte and Rust cutover is.
README and [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md) link here. Do not copy the
counts into a second doc.

## Target from 2026-12-21

The target stack is a Svelte 5 browser UI and a Rust application server. Retiring the Bun API does not mean removing browser JavaScript, build tools or every host helper. The Bun API retires route group by route group, as [`RUST-PORT.md`](./RUST-PORT.md) describes.
The hybrid milestones below record how the shell got here; they are not the end state.

**Current source, 2027-01-01.** The workspace UI is SvelteKit. The default API server is still Bun. The optional Rust cockpit serves the UI and, on Linux, answers host metrics, session identification and file reads. The service worker requires an explicit matching build ID. There is no defensible single completion percentage for the new target: its remaining route groups have different scopes and no agreed weights. See the [runtime boundary](#what-a-default-install-runs) and [source composition](#core-source-composition) below. Neither is a measurement of a deployed instance.

### Development reads, 2027-01-02

The [preferences and registry reads](./progress/2027-01-02-rust-viewer-reads.md),
[OAuth discovery](./progress/2027-01-02-rust-discovery.md),
[registration and setup preflights](./progress/2027-01-02-rust-preflight.md),
[viewer content reads](./progress/2027-01-02-rust-viewer-content.md),
[owner update schedule](./progress/2027-01-02-rust-update-automation.md),
[owner device listing](./progress/2027-01-02-rust-owner-devices.md),
[editor catalog and protocol rejections](./progress/2027-01-02-rust-protocol-editor.md),
[owner registry settings](./progress/2027-01-02-rust-surface-settings.md),
[integration transfer metadata](./progress/2027-01-02-rust-transfer-metadata.md) and
[owner state reads](./progress/2027-01-02-rust-state-quota-pack.md) and
[the agent card and ArtCraft reads](./progress/2027-01-02-rust-agent-card-artcraft.md),
[shell app session handoff](./progress/2027-01-02-rust-shell-session-groups.md),
[owner agent profile read](./progress/2027-01-03-rust-agent-profiles.md),
[owner memory read](./progress/2027-01-03-rust-owner-memory.md) and
[Camoufox session read](./progress/2027-01-03-rust-camoufox-session.md)
bring development ownership to 49 of 210 explicit pairs in 141 modules.
Rust handles 43 GETs, five OPTIONS and one DELETE. Bun retains 161 pairs. No implicit HEAD or alias
adds a pair. On Linux the optional cockpit still handles eight by default
and two more with opt-ins. Default installations still use Bun for all pairs.

The [package GET](./progress/2027-01-02-rust-package-admission.md) and
[MCP OPTIONS](./progress/2027-01-02-rust-mcp-audit.md) run in separate
Linux development pairs. Each requires Bun. Append `-- --paired --paired-preflight`
to the ledger command for separate columns outside standalone ownership.

Generate a TSV of explicit pairs, development ownership, Linux cockpit
mode and default routing from the route exports and compiled ownership table.
The ledger rejects a changed denominator. Run proxy parity separately.

```sh
node scripts/check-proxy-parity.mjs --explicit-pairs | cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger
```

### Dependencies of the remaining explicit pairs

Each pair gets one primary dependency for planning. A provider call may
also require a quota, audit and owner identity. Both conditional pairs
remain in the quota and audit row. Only explicit HEAD exports count.

| Primary review | GET | HEAD | OPTIONS | POST | PATCH | PUT | DELETE | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Shared identity or state | 35 | 1 | 0 | 9 | 1 | 0 | 4 | 50 |
| Shared quota or audit | 14 | 0 | 1 | 21 | 0 | 0 | 1 | 37 |
| External effects and streams | 16 | 1 | 0 | 46 | 2 | 2 | 5 | 72 |
| Owner decision on write recovery | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 2 |
| **Total** | **65** | **2** | **1** | **78** | **3** | **2** | **10** | **161** |

GET `/a2a/v1` and DELETE `/mcp` count only as explicit rejection
handlers, including the slash variants' document headers. Neither
dispatches a message or changes a session. GET `/api/v1/editor/exec`
returns the owner-only catalog. Command execution remains with Bun.

The [classifier](../scripts/rust-port-dependencies.mjs) emits the exact
method, path, primary dependency, paired authority and review reason. It
rejects duplicate, missing, stale and unclassified pairs. Rebuild it with
the ledger when ownership changes.

```sh
node scripts/check-proxy-parity.mjs --explicit-pairs |
  cargo run --quiet --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example route_ledger -- --paired --paired-preflight |
  node scripts/rust-port-dependencies.mjs
```

See the [reconciliation decision](progress/2027-01-02-rust-file-authority.md#read-only-reconciliation)
for the two held Files writes.

### Historical worker and changelog checkpoint

At `7874a198`, the Web Fetch router had 141 modules and 210 explicit method
pairs. The 106 implicit HEAD fallbacks are counted separately. The default
Linux cockpit has eight native read paths with Bun dependencies. Another
187 explicit pairs match a forwarding policy, including special streams.
Fifteen have no matching policy for the method. These are source classifications,
not proof of live access or permission. No registered handler is retired.

This patch adds two explicit GET handlers to the development server (9 to 11).
Its remaining 199 explicit pairs are outside that development router.
The Linux cockpit has ten native GET paths with both opt-ins and eight by default.
The changelog still needs Bun to grant each read. The alias and HEAD do not
count as extra migrations. Default Bun installs still dispatch all 210.
The worker runs browser JavaScript whichever server supplies it.

## Historical milestone score (2026-12-13)

The [hybrid plan](./RUST-SHELL-PLAN.md) recorded these weighted milestones.
The source and proxy inventory below is independent of physical device acceptance
and the current state of any deployed host.

| Track | Weight | Completion | Weighted |
|---|---|---|---|
| Svelte static UI | 60% | 94.0% | 56.4% |
| Rust shell and desktop | 40% | 100% | 40.0% |
| **Program** | **100%** |  | **96.4%** |

The Svelte track credited increments 1–4 and 60% of increment 5 for the
cutover drill, PWA manifest and runbook. The remaining 3.6 program points
require the [physical iPhone checks](./CUTOVER-RUNBOOK.md#43-ios-safari-standalone-pwa).
Verify standalone navigation, safe areas in both orientations, session persistence
through relaunch and SSE recovery after suspension on the device.

The Rust score credits R0 through R4. Bun still serves the API on `127.0.0.1:4005`.

On 2026-12-12 the Linux desktop crate was compiled and tested. Rust 1.100.1
and WebKitGTK 4.1 were used because Tauri 2.13 does not build on the Rust 1.83
that compiled the shell workspace at the time. `cargo test` in
`rust-shell/desktop-tauri` passed 13 tests, and `cargo build` produced the
debug binary.

On 2026-12-13 that debug binary opened a 1280x820 MSO window on Linux, and
`cargo tauri build` produced `MSO_0.1.0_amd64.deb` (3.20 MiB) and
`MSO_0.1.0_amd64.AppImage` (78.34 MiB). The same day, tag
`desktop-v2026-12-13-4` at `1cd5dd8d` finished green for all three runners
([run 49017423115](https://github.com/rahmanef63/mso/actions/runs/49017423115)):
`mso-desktop-linux-x86_64` (227,092,453 bytes), `mso-desktop-macos-arm64`
(7,363,154 bytes), and `mso-desktop-windows-x86_64` (2,981,385 bytes). Those
uploads are the R1 bundles, so R1 is 100%. On 2026-12-13 the production
laptop passed `node scripts/cutover-drill.mjs` (`cutoverVerified`,
`rollbackVerified`, `upstreamNativeCalls: 0`). That drill routed the public cockpit through
`mso-shell-host` on `127.0.0.1:4174` to Bun on `127.0.0.1:4005`.

## What the tree is

Audit baseline: [`f16b5dc`](https://github.com/rahmanef63/mso/commit/f16b5dc69109b95a82e83ab0b93ac1efac077008) (2026-12-23). Counts refer to tracked source at that revision, not the state of a live host.

| Surface | Count | What it measures |
|---|---:|---|
| Svelte workspace entries | 43/43 | Each [registered app slug](../frontend/svelte/src/lib/shell/shell-registry.ts) maps to a [lazy Svelte loader](../frontend/svelte/src/lib/shell/LazyWindowBody.svelte). There are 38 distinct body files because six Jellykit entries share one. This is wiring, not proof of end-to-end or device parity. |
| `frontend/svelte/src/**/*.svelte` | 299 | Svelte 5 components. Supporting TypeScript and CSS belong to the new frontend, not the retired React UI. |
| Tracked `*.tsx` / `*.jsx` | 0 | React, React DOM and Next.js are also absent from the two runtime manifests and Bun package resolutions; see the [framework regression test](../scripts/framework-migration.test.ts). |
| `next/server`, `next/headers`, or `next/dist/…` runtime imports | 0 | Handlers use [Web Fetch helpers](../lib/http/mso-fetch.ts). The `server-only` shim and unused route runtime/dynamic exports are gone. |
| `app/**/route.ts` modules | 141 | Bun Web Fetch handlers, including 98 under `app/api/v1/`. Across those modules there are 210 explicit (route module, HTTP method) pairs; implicit HEAD-to-GET fallback is not counted. |
| `rust-shell/crates/**/*.rs` | 107 | Source **and tests** in the Rust crates; not 107 migrated routes. Desktop Tauri sits outside this glob. |

`/api/v1` stays. The deleted v1 frontend was the `frontend/slices` React tree, not the host API for Files, Terminal or MCP. Some non-workspace documents are still HTML: the Integrations manager can mount shared Svelte navigation and fall back to DOM, and the OAuth consent page and MCP widgets are not Svelte workspace windows.

For example, the [November feature ledger](https://github.com/rahmanef63/mso/blob/f16b5dc69109b95a82e83ab0b93ac1efac077008/docs/SVELTE-IMPLEMENTATION.md#L140-L144) distinguished a saved auto-lock preference from actual idle-timer enforcement, allowed service actions from unrestricted control, and a package-cache viewer from a package installer. Wiring those windows does not by itself close those gaps.

## What a default install runs

| Layer | Default (`bun run start`) | Optional or development Rust path |
|---|---|---|
| HTTP and UI | [Bun entry](../scripts/server.mjs) serves the static SvelteKit build and dispatches API requests via the [Web Fetch router](../lib/http/router.ts). | [`mso-shell-host`](./RUST-SHELL-PLAN.md#run-the-rust-host) serves the same UI and proxies allowed requests to Bun. |
| Existing application handlers | All 141 route modules remain on the default Bun path. None of those modules has been deleted. | On Linux the cockpit answers 8 of them in Rust by default: `GET /api/v1/sys/stats` and `GET /api/v1/sys/processes` ([comparison](./progress/2026-12-24-rust-port-host-metrics.md)), and `GET /api/auth/me` ([comparison](./progress/2026-12-24-rust-port-auth-me.md)), where some cookies still go to Bun, `GET /api/v1/fs/read` and `GET /api/v1/fs/usage` ([comparison](./progress/2026-12-28-rust-port-file-reads.md)), and `GET /api/v1/fs/list`, `search` and `raw`, whose thumbnails still come from Bun ([comparison](./progress/2026-12-28-rust-port-folders-and-media.md)). The [ownership table](../rust-shell/crates/mso-shell-core/src/ownership.rs) lists them; unlisted paths belong to Bun. The development binary `mso-server` serves the same eight, the public service worker, a conditional changelog read and its own `GET /api/health`. |
| Native cockpit features | Standalone Bun does not provide the cockpit-only peer adapter. | The Rust cockpit has its own `/healthz` and [Alfa peer listing / typed actions](./progress/2026-12-23-alfa-control-room.md) (`GET`/`POST /api/v1/alfa/peers`). These are not migrated Bun route files. |

The [shell's API flags](../rust-shell/crates/mso-shell-core/src/server.rs) cover two metrics paths after Bun authorization (on by default on Linux, off with `--no-native-metrics`: `/api/v1/sys/stats`, `/api/v1/sys/processes`), the session answer `/api/auth/me` (on by default on Linux, off with `--no-native-session`), five file reads (on by default on Linux, off with `--no-native-files`: `/api/v1/fs/read`, `usage`, `list`, `search`, `raw`) and four filesystem paths for fixtures (`--native-fs-root`: `/api/v1/fs/list`, `/api/v1/fs/read`, `/api/v1/fs/search` and `/api/v1/fs/usage`). Keep `--native-fs-root` disabled on real hosts: see the [cutover guide](./CUTOVER-RUNBOOK.md#3-native-handlers). Writes, uploads, exec, terminal, auth and MCP still depend on Bun. Running the optional cockpit does not eliminate that process.

The [proxy parity check](../scripts/check-proxy-parity.mjs) finds 122 Rust allowlist policies, of which 113 match the Svelte development proxy. The other nine are six protocol paths and three Integrations documents. These are forwarding policies, not native route implementations. The cockpit policy still leaves `/api/internal/socket-policy`, `/api/v1/exec/run`, `/api/v1/editor/exec` and the [ArtCraft viewer](./ARTCRAFT.md) routes `/api/v1/artcraft`, `/api/v1/artcraft/capabilities`, `/api/v1/artcraft/install` and `/api/v1/artcraft/jobs` unforwarded. The development server serves the ArtCraft catalog and job reads natively; capabilities, preview generation, install and write methods stay with Bun.

## Core source composition

| Source area | Files | Nonblank lines |
|---|---:|---:|
| Svelte UI source | 679 | 94,633 |
| Bun API source | 1,179 | 84,891 |
| Rust workspace source, including the development port and desktop | 73 | 11,065 |
| CLI entrypoints and commands | 34 | 3,158 |
| **Core sample** | **1,965** | **193,747** |

Within this sample, `.svelte` is **52,925 lines (27.32%)** and Rust is **11,065 (5.71%)**: **33.03% combined**, not “33.03% migrated.” The rest is TypeScript 114,613 (59.16%), CSS 10,540 (5.44%), shell 2,766 (1.43%), JavaScript 1,817 (0.94%), and HTML 21 (0.01%). A TypeScript client inside a Svelte app does not need a Rust rewrite.

**Counting rules:** Start with `git ls-files` at the audited revision. Include program source in `frontend/svelte/src/`; `app/`, `lib/`, `proxy.ts`, `scripts/server.mjs` and its six directly imported `server-*.mjs` helpers plus `scripts/lib/ts-alias-loader.mjs`; Rust crate and desktop `src/` directories; and `bin/` and `scripts/cli/`. Count nonblank physical lines, including comments, by the file's language (an entire Svelte component counts as Svelte). Exclude dedicated tests, specs, fixtures and benchmarks, Rust build scripts, docs, assets, locks, generated files and other tooling. Remove 5,554 nonblank lines of inline Rust `#[cfg(test)]` modules and one test-only static (included in that subtotal). The percentages describe code size, not features, traffic, correctness, adoption, or production cutover.

A shipped demo fixture such as `frontend/svelte/src/lib/demo/demo-fixtures.ts` stays in the UI bucket; a Vitest-only helper such as `app/api/v1/a2a/route-fixture.ts` does not. These folders are a bounded sample, not the complete runtime dependency tree: for example, interactive terminals also use the Node helper `scripts/pty-host.mjs`, outside this sample.

## How to recount

```sh
git ls-files 'frontend/svelte/src/**/*.svelte' | wc -l
git ls-files '*.tsx' '*.jsx' | wc -l
git ls-files 'app/**/route.ts' | wc -l
git ls-files 'app/api/v1/**/route.ts' | wc -l
git ls-files 'rust-shell/crates/**/*.rs' | wc -l
node scripts/check-proxy-parity.mjs --verbose
bun run test scripts/framework-migration.test.ts
```

<details>
<summary>Reproduce the exact core sample with Git and Python 3</summary>

Run from the repository root at the audited commit. The assertions intentionally fail if the sample drifts; classify new files before quoting a later revision.

```sh
python3 - <<'PY'
from collections import Counter
from pathlib import Path
from subprocess import check_output

scope = ["frontend/svelte/src", "app", "lib", "proxy.ts", "bin", "scripts/cli",
         ":(glob)scripts/server*.mjs", "scripts/lib/ts-alias-loader.mjs",
         ":(glob)rust-shell/**/src/**/*.rs"]
skip = {"local-agent-standby-test-fixture.ts", "_mcp-oauth-fixture.ts",
        "persistence-test-fixtures.ts", "test-fixtures.ts", "fixture.rs", "route-fixture.ts",
        "fixture_home.rs", "memory-backup-test.sh", "passwd-pty-test.py"}
language = {".ts":"TS", ".mts":"TS", ".cts":"TS", ".svelte":"Svelte", ".css":"CSS", ".html":"HTML",
            ".mjs":"JS", ".js":"JS", ".cjs":"JS", ".rs":"Rust", ".sh":"Shell"}
files, lines = Counter(), Counter()
inline = 0
for name in check_output(["git", "ls-files", "--", *scope], text=True).splitlines():
    path = Path(name)
    lang = "Shell" if name == "bin/mso" else language.get(path.suffix)
    if not lang or path.name in skip or any(s in path.name for s in (".test.", ".spec.")):
        continue
    body = path.read_bytes().splitlines()
    count = sum(bool(line.strip()) for line in body)
    if lang == "Rust":
        for i, line in enumerate(body[:-1]):
            if line.strip() != b"#[cfg(test)]":
                continue
            # At this revision all such test modules are the last item in their file.
            if body[i+1].strip() == b"mod tests {":
                removed = sum(bool(line.strip()) for line in body[i:])
            else:
                assert b"WS_TEST_LOCK" in body[i+1] and body[i+1].rstrip().endswith(b";")
                removed = 2
            count -= removed
            inline += removed
    files[lang] += 1
    lines[lang] += count
assert (sum(files.values()), sum(lines.values()), inline) == (1965, 193747, 5554)
print("files, nonblank code lines, excluded inline Rust test lines:", sum(files.values()), sum(lines.values()), inline)
print({lang: (files[lang], lines[lang]) for lang in sorted(lines)})
PY
```

</details>
