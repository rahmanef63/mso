# Rust port: host metrics

The first route group of step 1 in [`RUST-PORT.md`](../RUST-PORT.md). On Linux, `mso-shell-host`
now answers `GET /api/v1/sys/stats` and `GET /api/v1/sys/processes` in Rust by default.

**Why this group first.** It only reads `/proc` and the root disk size: no secrets, no user files, no
writes. Bun's `/api/auth/me` can already approve exactly these two routes, so session checks stay
in one place until step 2. The System Monitor polls it, so it is real traffic.

**The old native handlers were not a port.** `--native-metrics` existed since stage R4 but gave
different answers from Bun:

| Field | Bun | Old native handler |
|---|---|---|
| `net` | bytes per second, without container interfaces | bytes since boot, all interfaces except `lo` |
| `cpu.pct` | whole percent, guest time counted once | one decimal, guest time counted twice |
| process order | 40 busiest by CPU | 100 largest by memory |
| process `cpu` | share of a core | always 0 |
| process `status` | state and flags, such as `Ssl+` | state only |

They now match, and Rust starts no `ps` or `df`.

**Comparison.** `bun scripts/rust-port-compare-sys.mjs` starts Bun on a synthetic home, one shell
host that forwards and one that answers in Rust, plus `mso-server`. On 2026-12-24, on Linux x86_64
under WSL with procps-ng 4.0.4:

- 32 of 32 refusals had the same status, headers and body: 16 cases for each route, among them no
  cookie, a wrong signature, an expired session, a signed-out device, an unknown device, an old
  cookie epoch, a bearer token alone, a forged approval header, cross-site POST and HEAD.
- 20 rounds of `sys/stats` at 50 to 52% CPU: same keys, order and totals. The largest differences
  between the simultaneous reads were 1 CPU point, 1.4 MB of memory and one second of uptime.
- 20 rounds of `sys/processes`: all 1,600 compared rows agreed on name and flags, and on CPU and
  memory within the margin for a moving value. 1,206 and 1,062 were byte-identical in the two runs
  made that day; the rest moved by a tenth of a percent or a state letter. The rows include names
  with spaces, quotes, accents and control characters, a nice level and more than 100% CPU.
- `lib/host/sys-parity-fixture.test.ts` and `crates/mso-server/tests/sys_parity.rs` check the parsers
  of both runtimes against one file, so neither can drift alone.

**Known differences.** Bun's list can contain the `ps` it just started. With Bun down, both paths
refuse, but with a different code: 503 `native_auth_unavailable` in place of 502
`upstream_unavailable`.

**Not covered.** rust-anything was not installed, so the script above took the place of its record,
diff and gate. macOS and Windows keep the Bun path. Demo mode was not compared.

**Rollback.** Add `--no-native-metrics` to the host and restart it, or revert the change.

**Next group.** `GET /api/auth/me`, with the read-only session check behind it. Every later read
route needs that check, and it removes the loopback question to Bun that this group still asks.
