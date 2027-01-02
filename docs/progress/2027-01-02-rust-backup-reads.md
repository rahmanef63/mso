# Backup reads remain with Bun

| GET | Authority and measured constraint |
| --- | --- |
| `/api/v1/sys/memory-backup` | Owner only. Preview and history share one method and path. Preview uses the project discovery process's five-second cache of private directory aliases. |
| `/api/v1/managed-apps/[id]/backups` | Operator or owner. The existing reader follows a manifest link outside the app directory and projects the named application. A confined reader cannot silently replace that result with the timestamp fallback. |

In a disposable home the configured profile alias pointed to a project.
After its removal the warm listener still counted seven sources. A new
listener with the same settings and files counted nine. The first listener
returned nine after cache expiry. A second cache would have its own clock.
Keep preview on the same discovery authority. Decide how linked manifests
should be handled before moving the adjacent read.

The [HTTP fixture](../../scripts/rust-port-check-backup-reads.mjs) checks
41 memory and five app reads or method checks, file metadata and absence
of audit events. Six checks confirm both routes remain unported offline.
Malformed offsets return 400. Stale revisions and out-of-range numeric
cursors reach the real error mapper and return a generic 500. An absent
root is empty at offset zero and returns 404 on valid continuation.
Adding a receipt changes the integrity field without changing the root
revision. Recorded verification can coexist with a partial snapshot.

The [Linux example](../../rust-shell/crates/mso-server/examples/backup_cursor.rs)
compares a digest of ordered IDs, next offset, revision and raw entry count.
Eight pages matched and four invalid inputs were refused. It receives a
private directory descriptor and reads no manifests or file contents.
This covers stable directory order, the 200-entry and 12-item boundaries
and fractional timestamps in the fixture range. It provides no HTTP
handler, preview authority or guarantee under concurrent mutation.

```sh
umask 077
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example backup_cursor
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins --example backup_cursor
node scripts/rust-port-check-backup-reads.mjs
```
