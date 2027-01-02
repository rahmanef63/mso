# Owner device listing on the standalone development server

`GET /api/auth/devices` uses the existing Rust session verifier with a single
read of the device store per request. The standalone server opts into the
`device-list` feature of `mso-session`. The shell host, default installation
and POST handler keep their existing dispatch. No additional process,
database, credential copy or migration is required.

## Contract

The verifier checks the cookie epoch, scope, expiry, approval time,
revocation boundary and current role against the same snapshot used to
build the response. A legacy row without a role is an owner. An unknown
role becomes a viewer. A known non-owner, anonymous request or demo gets
403 with `{"error":"Owner role required"}`. Only the 200 sets `no-store`.

The public types enumerate the approved, pending and session policy fields.
They exclude secret hashes and unknown fields. The serializer preserves
device insertion order and handles label cleaning, UTF-16 IP truncation,
pending attempt counts and timestamp defaults. A read never prunes pending
devices. An atomic replacement is visible on the next request.

## Boundary

Bun can initialize or rotate session policy under a write lock. A corrupt
store can also trigger its framework error audit. This development route
neither mutates the store nor forwards credentials to a fallback. Ambiguity
returns 502 without a native marker. Examples include missing or mismatched
policy, unreadable or oversized stores (over 4 MiB), duplicate device IDs,
unverifiable signatures, ephemeral viewers, mismatched homes and ambiguous
hosts. The Linux reader also refuses final symlinks and non-regular files.
Unsafe numeric ranges and unsupported JSON representations likewise fail
closed. These cases remain with Bun on installed systems.

## Evidence

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-shell-core -p mso-session -p mso-server
node scripts/rust-port-compare-devices.mjs
node scripts/rust-port-check-config.mjs
```

The synthetic comparator records Bun, stops it and compares 39 requests
against Rust, including HEAD, slash, query, authorization and method errors.
It checks bytes, response policy, redaction and file metadata. Three
unported requests stay outside dispatch. A second run tests live role and
revocation changes, timestamp defaults and 12 refusals on Linux with zero
requests to a listening fallback trap.

## Deferred and rollback

Two Bun processes reading identical synthetic config produced different
Alfa revisions. Repeated reads in one process kept the same revision.
`GET /api/config` must retain the authority behind verification and preference
updates. The fixture checks stored key masking, environment-only presence,
401 and 503 without printing values. The account icon also stays with Bun
until Sharp rendering, ICO assembly and brand fallback have byte parity.

To roll back, revert the device listing, feature opt-in, dispatch and
ownership together. No persisted data changes are involved.
