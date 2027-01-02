# Integration transfer metadata and temporary share authority

| Method and path | Development authority | Verified behavior |
| --- | --- | --- |
| GET `/api/v1/integrations/transfer` | Rust | The live owner receives the startup public origin plus `/integrations?transfer=1`, format `integration-bundle` and version 1. Anonymous, demo and non-owner requests receive 403 with `owner_required`. Both responses keep the same private cache and referrer headers. |
| POST on that path | Bun | Only Bun handles grants, credential transfer, rate limits and audit. The Rust listener returns `not_ported`. |
| HEAD `/api/v1/temp-share/[id]` | Bun | Viewer or higher. Inspection preserves the requested download count but removes expired and exhausted peers, repairs a missing file entry and persists those changes. |
| GET on that share | Bun | The last permitted download returns zero remaining and removes the file and index entry. A valid missing ID still rewrites the index. |

Transfer metadata reuses the setup origin sanitizer and the device snapshot.
The Host and forwarded headers cannot select the returned link. The session
authority accepts loopback or the configured cockpit. Ambiguous authority
or unreadable device state fails closed with an unmarked 502. Production
routing is unchanged.

Both share methods use the same process-local promise chain as creation
and revocation in `lib/host/temp-share.ts`. A separate inspector could
overwrite a consumed allowance with its earlier snapshot. Keep these
operations together until one authority can serialize the entire lifecycle.

## Reproduce with synthetic state

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-check-temp-share.mjs
node scripts/rust-port-compare-transfer.mjs
node scripts/rust-port-compare-surfaces.mjs
```

The share fixture checks 15 HEAD and 10 GET requests including concurrent
last use, plus two unported requests after Bun stops. The transfer fixture
compares 60 responses over 11 origin or demo configurations after stopping
Bun and checks three unported requests. The shared settings fixture also
checks live role changes, revocation, replacement of the unrelated registry
and refusal of ambiguous hosts, signatures and device stores with a proxy
trap. No transfer POST reaches Bun.
