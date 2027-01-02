# Owner registry settings on the Linux development listener

[Migration status](../MIGRATION-STATUS.md) tracks explicit pairs. Each GET
also supports implicit HEAD and a trailing slash. Installed routing stays
unchanged.

| Decision | Authority |
| --- | --- |
| Identity | Bun issues sessions and owns device policy. Rust verifies the cookie and reads one current device snapshot. Anonymous or demo returns 401. A signed-in non-owner gets 403. Uncertain authority fails closed before reading settings. |
| Registry | The defined `MSO_SURFACE_APPS_JSON` wins, including an empty string. Otherwise read the configured owner file with no final symlink, file-owner and 16 KiB checks. Missing means `[]`. Unsafe storage returns 503. Hash the original UTF-8 text for the revision. Admit only valid entries among the first 16. |
| GET `/api/v1/shell-apps` | Rust returns shell definitions. The first raw matching ID supplies the manifest through the existing catalog validator. Session upstream addresses stay private. Exact cockpit and shared-cookie origins both block framing. |
| GET `/api/v1/workflow-embeds` | Rust returns workflow and n8n entries. Exact cockpit origins open separately. Shared-cookie origins omit both links. A configured n8n ID or title suppresses the HTTPS environment fallback before placement filtering. |
| Writes and grants | Both POSTs, quota, audit, session issuance and Files writes stay with Bun. No retry or new storage. |

The reference handlers are `lib/surfaces/shell-apps-service.ts` and
`lib/host/workflow-embeds-service.ts`. The origin set uses the local request
URL plus the two configured cockpit origins. Client-supplied forwarded
hosts cannot grant framing. Both responses use `Cache-Control: no-store, private`.

## Reproduce

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-surfaces.mjs
```

The comparator records 67 responses per path in disposable homes, stops
Bun and checks status, body bytes, policy headers, markers and unchanged
file metadata against Rust. It checks six unported neighbors, then repeats
12 role, revocation and registry transitions with a trap upstream. Fourteen
uncertain requests return unmarked 502 with zero trap hits. No remote
app, provider or real device is contacted. The evidence covers these
fixtures on Linux. File-backed reads refuse unsupported platforms.

Rollback restores the preceding ownership table, classifier, dispatcher,
session helper and tests together. No state migration is needed.
