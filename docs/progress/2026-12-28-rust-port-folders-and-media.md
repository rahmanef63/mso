# Rust port: folders, search and media

The second half of the file reads in step 1 of [`RUST-PORT.md`](../RUST-PORT.md), after
[file contents and disk usage](./2026-12-28-rust-port-file-reads.md). On Linux, `mso-shell-host` now
also answers `GET /api/v1/fs/list`, `search` and `raw` in Rust by default, and `mso-server` uses the
same code (`fs_files.rs` and `fs_files/` in `mso-shell-core`). Bun still decides on each request, as
in the first half; Rust reads.

- **The owner's setting for sensitive files is ported.** With `OS_FS_ALLOW_SENSITIVE=1`, every file
  read used to go back to Bun. Rust now applies it as Bun does: it opens the owner's keys, shell files
  and tool logins, and MSO's store, `.env*`, `*.pem`, `.npmrc` and the like stay refused. The default is
  unchanged and refuses all of them. Bun sends the setting with each request under a name that an older
  host does not know, so that host leaves the request to Bun.
- **Folders** come in the order of `localeCompare`. That is the root order of Unicode, from
  `icu_collator`, which belongs to the ICU4X crates that the workspace already had. Bun keeps the
  listing when its locale sorts in another way.
- **Search** keeps the known project names, the depth, the skipped folders and the 30 results.
- **Media** now plays and seeks above 4 MB in the cockpit. The host used to drop `Range` and refuse
  larger answers from Bun; Rust sends up to 32 MB or the part that was asked for, as Bun does when it
  is reached directly. Bun still makes thumbnails, because its image library decides every byte of them.

**Comparison.** `bun scripts/rust-port-compare-files.mjs`, on Linux x86_64 under WSL on 2026-12-28,
with made-up files only, under eight settings (the first half's six, plus sensitive files allowed
with the default roots, and the setting misspelled):

- 5,335 of 5,335 requests had the same status, headers and body. Rust answered 4,747 and passed 588 to
  Bun, most of them under the relocated store.
- `raw` is held against Bun itself, since the forwarding host cannot answer ranges: status, body, type,
  length, range and sandbox headers. Its refusals are also held against the forwarding host.
- The cases add 5,600 names in many scripts, 900 times down to the nanosecond, links that are broken
  or lead outside, folders over 1,000 and 10,000 entries, answers over 256 KB, 34 forms of `Range`,
  files of 0 bytes, 32 MB and one byte more, four open files for one device, and the shared 30 scans a
  minute.

**Different on purpose.**

- Two scans may run in each process, not two in all: those that MCP starts in Bun no longer block the
  cockpit. The 30 a minute for each device are still counted together.
- Rust walks folders faster, so a search of a very large tree can report a used-up budget (413) where
  Bun ran out of its five seconds (408).
- `Cache-Control` of media stays `no-store`, which the host has always sent, instead of Bun's minute.

**Not covered.** No real home, login or browser was used, and macOS was only compiled. macOS and Windows
keep the Bun path.

**Rollback.** Add `--no-native-files` to the host and restart it, or revert the change.
