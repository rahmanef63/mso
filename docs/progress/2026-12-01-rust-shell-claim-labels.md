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

## Verification

```sh
node scripts/check-docs.mjs   # exit 0, 199 markdown files
node scripts/gen-changelog.mjs
```

Progress notes under `docs/progress/` from 2026-11-22 keep their original 2.6 MiB and 139.6 KiB
figures: they are dated evidence of what was measured then, not current product claims.
