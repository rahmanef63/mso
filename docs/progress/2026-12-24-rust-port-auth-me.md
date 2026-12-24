# Rust port: who is signed in

The second route group of step 1 in [`RUST-PORT.md`](../RUST-PORT.md). On Linux, `mso-shell-host`
now answers `GET /api/auth/me` in Rust by default. The new crate `mso-session` holds the read-only
half of `lib/auth/`: cookie parsing, the HMAC check, the approved-device store and the session policy.

**Rust answers only what it can prove.** A valid signature shows that Rust and Bun hold the same
secret, so everything decided after it is safe to answer: signed in, expired, signed out, unknown
device, older policy. A request without a session cookie needs no secret. All else goes to Bun:

| Goes to Bun | Why |
|---|---|
| Any cookie whose signature does not match, damaged and malformed ones included | The secret in `.env.local` can be newer than the one Bun started with |
| Screen-capture sessions | Bun keeps the open ones in memory |
| A device store that is missing, corrupt or without a current policy | Bun reports the error, or writes a new policy, which signs everyone out |
| Demo mode, other host names, settings that are not plain text | Bun hands other host names to apps before any route runs |

So a wrong or missing secret costs one loopback request and never signs anyone out.

**Comparison.** `bun scripts/rust-port-compare-auth-me.mjs` starts Bun on a synthetic home, one shell
host that forwards and one that checks in Rust, plus `mso-server`. On 2026-12-24, on Linux x86_64
under WSL:

- 49 of 49 requests had the same status, headers and body. Rust answered 29 and passed 20 to Bun.
  They cover the three roles, both cookie names, expired and signed-out sessions, an unknown device,
  another secret, a changed payload, a cut signature, a forged approval header, POST, HEAD and other
  host names.
- The device store changed between requests: a lowered role, a rename, a sign-out, a removed device,
  a corrupt file and a missing policy all counted from the next request.
- Changing or removing the secret in the settings file without restarting Bun signed nobody out.
- The median answer took 0.3 ms in Rust and 1.1 ms through Bun, on the synthetic home.
- `lib/auth/auth-me-parity-fixture.test.ts` and `crates/mso-session/tests/parity.rs` send the same 57
  cookies through both runtimes, so neither can drift alone.

**Known differences.** With Bun down, a signed-in browser used to get 502 `upstream_unavailable`; now
it learns that it is signed in, and the requests after it fail instead. A page opened during a
restart therefore shows the desktop without host metrics, not an error screen. Answers from Rust carry
`X-MSO-Native-Handler: session`. An `OS_DEVICE_STORE` that only Bun's service unit sets is invisible to
the host; it belongs in `.env.local` or in the host's unit as well.

**What did not move.** Sign-in, sign-out, device approval and every write are still TypeScript. The
host metrics group and all other routes still ask Bun whether a session may read them: this answer
only tells the UI who is signed in.

**New dependency edges, no new crates.** `ring` and `base64` were in `Cargo.lock` through `mso-infra`
and `mso-vault`. The shell host now builds `ring`, on Linux only.

**Not covered.** rust-anything was not installed, so the script above took the place of its record,
diff and gate. macOS and Windows keep the Bun path. A real device store was not used.

**Rollback.** Add `--no-native-session` to the host and restart it, or revert the change.
