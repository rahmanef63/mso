# Rust port: file reads

The third route group of step 1 in [`RUST-PORT.md`](../RUST-PORT.md), first half. On Linux,
`mso-shell-host` now answers `GET /api/v1/fs/read` and `GET /api/v1/fs/usage` in Rust by default. The
handler is `fs_files.rs` in `mso-shell-core`, and `mso-server` uses the same one.

**Bun decides, Rust reads.** For each request Rust asks Bun one question over loopback
(`lib/host/native-file-grant.ts`). Bun checks the session, counts the read against the device's 60 a
minute, writes the audit line when that is used up, and names the home, the working directory and the
read roots. Rust applies the path rules to that one request. So the two runtimes share one budget and
one set of settings, and neither can drift from the other.

| Goes to Bun | Why |
|---|---|
| `OS_FS_ALLOW_SENSITIVE=1`, `OS_AGENT_PROFILES_DIR` or `OS_INFRA_STORE` set | Rust only knows the strict credential rule |
| A host that runs as another user or in another mount namespace | It would see other files |
| Paths that contain `proc` | `/proc/self` means the process that reads it |
| Any method but `GET`, a target with `#`, an answer from an older Bun | Nothing to gain, or nothing to rely on |

**Comparison.** `bun scripts/rust-port-compare-files.mjs` starts Bun on a synthetic home, one shell
host that forwards and one that reads in Rust, plus `mso-server`, under six settings: the default
roots, home, the whole disk, a linked root, sensitive files allowed and a relocated store. On
2026-12-28, on Linux x86_64 under WSL:

- 1,495 of 1,495 requests had the same status, headers and body. Rust answered 1,002 and passed 493 to
  Bun, most of them under the two settings that Rust hands back whole. Disk usage may move by under
  1 GB between two answers.
- The refusals cover paths outside the roots, `..`, links that leave a root or lead to a credential,
  credential names at any depth, a protected directory that is itself a link, NUL bytes, long paths,
  directories, a pipe, a socket, a device, unreadable files, files over 5 MB, and each way a session
  can be invalid.
- After 60 reads spread over both runtimes, all of them refuse the next one, with one audit line each.
- The median 200 KB read took 13 ms in Rust and 21 ms through Bun, on the synthetic home.

**Kept on purpose.** A root that is itself a link lists nothing readable through `fs/read`, a link
loop answers 500, and the shell host still refuses an answer over 4 MiB with 502
`upstream_response_too_large`. These are Bun's answers today; changing one is a separate decision.
That last limit counts the body only, where the proxy also counted the header lines.

**What did not move.** `fs/list` sorts names with the ICU rules of `localeCompare` and shares its two
scan slots with MCP, `fs/search` knows project aliases, and `fs/raw` makes thumbnails. They come next,
one at a time. `GET /api/health` stays with Bun in the shell host by design: the answer names the Bun
process, and the installer uses it to prove that Bun restarted.

**Not covered.** rust-anything was not installed, so the script took the place of its record, diff and
gate. macOS and Windows keep the Bun path. No real home or login was used.

**Rollback.** Add `--no-native-files` to the host and restart it, or revert the change.
