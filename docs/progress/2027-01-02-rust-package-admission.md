# Private package admission on Linux

The [two-process test](./2027-01-02-rust-update-automation.md#shared-quota-prerequisite)
showed why separate counters would give each device extra reads. This checkpoint
implements a shared decision for `GET /api/v1/sys/packages` in an opt-in
development pair. The normal Rust listener still returns its unported response.
See [development ownership](../MIGRATION-STATUS.md#development-reads-2027-01-02)
for the ledger and its additional paired column.

## Scope and trust

`scripts/rust-port-quota-dev.mjs` starts two package-only loopback listeners.
The Bun parent uses the original HTTP router for direct requests. It registers
the normal cookie reader without starting background workers. It starts one
fixed debug binary with `--dev-shared-quota` and the same scrubbed
`childEnv()` used for package commands. The Rust child receives no session
signing secret. The authority protocol has no network endpoint or named socket.

Use an isolated development home with trusted server configuration, binaries
and device store. One pair is one Bun process lifetime. Independent Bun instances
still have their own windows. This does not coordinate multiple installations
or let Rust attach to an already running server. The launcher is absent from
the installer, production entry point and cockpit. Production routing, all
Bun handlers and both in-memory quota pools are unchanged.

## Decision contract

1. The Rust listener verifies that both inherited Unix socket peers have its
   effective UID and the launching parent's PID. Without those peers startup
   fails. Only the package path and its trailing-slash form are registered.
2. For a read, Rust sends a sequence number, method, path, original Host
   and cookies. No forwarding address, actor, quota key, capacity, shell
   command or client authorization assertion is accepted. Bun checks the
   proxy gate and refuses rewrites. It resolves the live session, device and
   required role in the request context. The exact path allows viewer, while
   the slash variant follows the stricter default role in Bun.
3. The parent calls the existing synchronous `rateLimited` in the same
   module instance as the direct Bun route. Both consume
   `sys-package-updates:<device_id>` with ten slots per 60,000 ms. The reset
   instant itself remains inside the old window. No counters are copied.
4. A successful response binds the timestamp to one in-flight sequence number.
   Rust selects the manager, runs the fixed local-cache command, parses the
   result and emits the response. Negative decisions produce 401 or 429
   without a command. The native marker identifies the Rust handler.
5. The queue admits at most 64 waiters including the active exchange.
   One exchange at a time uses a five-second deadline including queue time.
   Cancellation after submission, a mismatched or lost reply, or malformed
   framing invalidates the channel. An uncertain request cannot run a command
   or be retried through a different authority. The Rust listener refuses
   unavailable decisions with 502 and shuts down on parent loss.

## Reproduce with synthetic data

Run at the checkout root with Bun, Node and Cargo on Linux. The comparator
creates disposable homes and supplies synthetic executables for every manager.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-check-shared-quota.mjs
node scripts/rust-port-compare-packages.mjs
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-server -p mso-shell-core
```

The first script proves the original process boundary, timer expiry, privileged
eviction and untrusted pool isolation. The second checks 65 exact paired
responses including 49 manager comparisons with a frozen clock. It checks
status, bytes, cache policy, content type, Allow, nosniff, native marker,
HEAD, demo, credentials, live revocation, rejected methods and store metadata.

| Experiment | Observation |
| --- | --- |
| Alternate nine viewer reads, then race 20 reads across both listeners | One success, 19 denials, ten total viewer probes |
| Another device during exhaustion | Separate allowance |
| Elapsed time of 60,000 ms then 60,001 ms | 429 then 200 |
| Lose the tenth decision after admission | Fresh channel still sees 429 |
| Missing parent, extra policy fields, repeated sequence, wrong ID, timeout or cancellation | No second grant |
| APT, DNF, YUM, Pacman and Zypper doubles | Fixed argv, scrubbed secrets, C locale, accepted exits, malformed output, 250-row limit, diagnostics, missing and non-executable programs, 1 MiB output cap |

No actual package manager was run. Unusual platform-specific spawn errors
and real host command behavior remain unverified. The package command deadline
is 20 seconds. The tests do not establish offline package support.

## Remaining dependencies and rollback

Inventory and service logs still require their own role, quota key, command
boundary and error tests. Project candidate admission must precede query
validation, then handle index writes separately. The MCP framework audit
requirement remains independent. None of those paths accepts a package grant.

For rollback, stop using the paired development launcher. To remove the code,
revert the private admission, package reader, launcher, fixture and ledger
changes together. No persistent store or production rollback is needed.
