# Rust port step 0

MSO now targets two runtimes: Svelte 5 for the UI and Rust for the server. This
change starts the port without changing what an install runs.

- `rust-shell/crates/mso-server` is a new axum crate with one ported route,
  `GET /api/health`. Its body keeps Bun's keys and order, empty build variables fall
  back like Bun's `||`, and demo builds hide uptime. Unported paths answer
  `404 not_ported`. The binary listens on loopback port 4006 for comparison runs only.
- `routes.rs` records which runtime owns each path. Only `/api/health` is Rust.
- `rust-shell/fixtures/mso-home` holds a synthetic `~/.mso` with placeholder values.
  `mso-fixture-home <dir>` writes it with 0700 directories and 0600 files, and refuses
  a non-empty directory.
- `rust-shell/deny.toml` and `.github/workflows/rust.yml` enforce the crate policy
  decided on 2026-12-21 and run format, clippy and workspace tests on Linux.
- [`RUST-PORT.md`](../RUST-PORT.md) describes the steps and how one route group moves.

Checked on the MSO host with Rust 1.99.1: `cargo test --workspace --locked` passed,
including 10 new tests, and clippy with `-D warnings` was clean for `mso-server`.
A loopback comparison returned the same health keys, order, `Cache-Control: no-store`
and `Content-Type: application/json` from Bun on 4005 and `mso-server` on 4016; only
uptime differed. `cargo deny` was not run locally because it is not installed there.
