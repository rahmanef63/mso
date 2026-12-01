# 2026-12-01: label the Rust shell performance claims with how they were measured

## What was wrong

`README.md` and `docs/RUST-SHELL-PLAN.md` presented Rust-shell numbers as if they described the
running product. Measured on the reference host at `main` `340d2821` (2026-12-01), they do not:

```sh
pgrep -f mso-shell-host                  # (empty) -> the Rust host is not running
echo "${MSO_RUNTIME:-<unset>}"           # <unset> -> hybrid-runtime.mjs defaults to "next"
ss -ltnp | grep 4005                     # node,pid=1149477
ps -o rss= -p 1149477                    # 217.6 MiB
```

So the README line "598 KiB Rust shell host (~2.6 MiB idle RSS)" described a process that a
default install never starts. The 2.6 MiB figure is real, but only for a standalone
`mso-shell-host`; the live service is Node at ~217 MiB RSS.

The first-load JS number had the same shape of problem. "140 KiB cold first-load JS" is one route
entry, not the app. The shipped `build/_app/immutable` tree is 67 JS chunks at 1,777 KiB raw /
548 KiB gzip.

## Change

Documentation only. No runtime code, no numbers removed, no claims deleted.

Every performance claim now carries one of three labels: **[measured live]**, **[measured in
isolation]**, or **[not enabled]**. A new section "What runs in the default deployment" in
`docs/RUST-SHELL-PLAN.md`, and a matching paragraph in `README.md`, state that the default
runtime is Node (`scripts/server.mjs`) with the Svelte 5 build, and that the Rust shell is opt-in
via `MSO_RUNTIME=hybrid`.

## Re-measured on 2026-12-01 (`main` `340d2821`)

| Claim | Measured | Command |
|---|---|---|
| Binary size | 621,976 bytes = **607.4 KiB** | `stat -c%s rust-shell/target/release/mso-shell-host` |
| Live RSS | **217.6 MiB** | `ps -o rss= -p 1149477` |
| Rust host idle RSS (isolated) | **3.47 MiB** | `ps -o rss= -p <pid>` on `--port 4199` |
| Rust host RSS after requests | **2.51 MiB** | same, after 5 HTML requests |
| Rust host TTFB p50 (isolated) | **0.903 ms** | 20 samples of `%{time_starttransfer}` |
| Immutable JS tree | 67 chunks, **1,777.1 KiB raw / 548.3 KiB gzip** | `find ... -name '*.js' -printf '%s\n'` and `gzip -6` |

The documents now say 607 KiB where they used to say 598 KiB, because that is what the current
build measures. The older figure was accurate for its build and is noted as such.

## Why the isolation numbers stay

They are reproducible and they justify the hybrid track. What was missing was the label, not the
measurement. Removing them would have hidden a real finding; presenting them unlabelled is what
made the docs misleading.

## Second finding: hybrid is a front door, not a replacement

Enabling `MSO_RUNTIME=hybrid` does not remove Node. `mso-shell-host` forwards almost everything to
the existing backend.

| Fact | Evidence |
|---|---|
| `ROUTE_POLICIES` in `rust-shell/crates/mso-shell-core/src/proxy.rs` has 97 entries, proxied over `std::net::TcpStream` to `api_origin` | `node scripts/check-proxy-parity.mjs` -> `rust policy paths 97`, `shared with matching set 91`, `rust-only protocol paths 6` |
| `app/api/v1/**` is 89 routes; `app/**/route.ts` is 128 | `find app/api/v1 -name route.ts \| wc -l` = 89 |
| Only `/api/v1/sys/stats`, `/api/v1/sys/processes` and `/api/v1/fs/*` run natively, and only with `--native-metrics` / `--native-fs-root` | native branches in `rust-shell/crates/mso-shell-core/src/server.rs`; `scripts/cutover-drill.mjs` asserts `upstreamCalls.length === 0` for them |
| A request to the Rust host for `/api/health` returns the Node payload | `curl :4201/api/health` -> `{"status":"ok","service":"mso","buildSha":"340d2821"}` |

So a hybrid deployment's RSS is the Node backend plus ~3.5 MiB for the shell, not 2.6 MiB. The
documents now say so. Measured 2026-12-01 on the same host:

| Measurement | Rust host `:4201` | Node live `:4005` |
|---|---|---|
| Idle RSS | 3,564 KiB (3.48 MiB) | 218 MiB (cgroup 235 MiB) |
| Startup to first health answer | 15-22 ms (3 runs) | n/a |
| `/healthz` warm p50 | 0.74 ms (30 samples, p95 1.99 ms) | n/a, closest is `/api/health` at 2.91 ms |
| Root TTFB p50 | 0.68 ms (20 samples) | 3.45 ms (10 samples) |

The `/healthz` row is not apples to apples: Rust answers it natively, Node has no such route. The
reviewer's host measured 10.1 ms for healthz and 1.06 ms root TTFB; both are recorded in the doc as
host-dependent rather than treated as a contradiction.

## Verification

```sh
node scripts/check-docs.mjs   # exit 0, 199 markdown files
node scripts/gen-changelog.mjs
```

Progress notes under `docs/progress/` from 2026-11-22 keep their original 2.6 MiB and 139.6 KiB
figures: they are dated evidence of what was measured then, not current product claims.
