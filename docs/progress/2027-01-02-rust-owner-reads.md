# Owner memory and thread reads remain with Bun

Both GETs call `requireSession("owner")` before touching storage. Anonymous,
viewer, operator and revoked sessions all receive 401 with `Unauthorized`.
An uncaught exception becomes a generic 500 only after the router awaits
`onRequestError`. The event includes the original path without the query,
exception detail and route metadata. HEAD can emit this event too.

| Authority | Evidence and condition for moving |
| --- | --- |
| Memory | `lib/agent/legacy-owner-memory.ts` opens a private, single-link owner file. Missing files yield an empty list. Pinning a missing parent creates it on an authorized GET. Corrupt or unsafe state reaches the error hook. A native reader needs equivalent parent handling and audit. |
| Threads | `lib/ai/threads.ts` uses the JS `yaml` package. Lists silently skip malformed files. Detail reads return parsed truthy values verbatim, including scalars, and 404 for missing, malformed or null content. Invalid IDs throw before the file catch, yielding an audited 500. Preserve aliases, multiline text, ordering, number and key handling before moving either query mode. |
| Error trail | `lib/host/audit.ts` owns redaction, ordered append and rotation through a process-local promise chain. An independent writer would bypass that ordering. The existing MCP preflight authority cannot accept these reads. |

## Reproduce on Linux

```sh
umask 077
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-server --example owner_memory
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins --example owner_memory
node scripts/rust-port-check-owner-reads.mjs
```

The fixture made 29 memory and 21 thread requests to Bun in disposable
homes and checked 17 error events. It confirmed that nine requests to the
standalone server remain unported after Bun stops.

The Rust example accepts a directory descriptor supplied by the fixture.
It opens only `memory.json`, checks owner, permissions, links, size and
generation, and emits a digest of the projected response or a refusal.
Seven response digests matched Bun, including a split UTF-16 character at
the 500-unit boundary. Twelve unsafe or malformed snapshots were refused.
The fixture supplies the parent, bypassing path resolution and creation.
It has no session, YAML decoder, audit writer or HTTP route. Keep the
[ownership ledger](../MIGRATION-STATUS.md) unchanged until both success
and failure paths have a single authority.
