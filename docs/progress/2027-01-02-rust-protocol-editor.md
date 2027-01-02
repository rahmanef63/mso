# Editor catalog and protocol rejections in development

[Migration status](../MIGRATION-STATUS.md) tracks ownership. These handlers
run only on the standalone development server. Installed routing, optional
cockpit routes and the separate paired MCP preflight stay unchanged.

| Explicit method | Bun contract on the cockpit host |
| --- | --- |
| GET `/api/v1/editor/exec` | `handleGetEditorExec` uses `verifyAuth` with the owner-only editor prefix. Success returns the ordered 32-tool JSON catalog. Demo, missing or insufficient credentials return 401 with `{"error":"unauthorized"}`. |
| GET `/a2a/v1` | `app/a2a/v1/route.ts` returns 405 with `{"error":"method_not_allowed"}` and `Allow: POST`. |
| DELETE `/mcp` | `handleDeleteMcp()` in `app/mcp/handler.ts` takes no request. It returns an empty 405 with `Allow: POST, GET` and `Cache-Control: no-store` only for `OS_MCP_ENABLED=1` outside demo. Otherwise it returns 404 with `Not Found`. |

The MCP handler reads only the enable switch. It never consumes a token,
deletes a session, calls a tool or records an audit event. Keep DELETE in
Bun if that assumption changes. All three POSTs remain outside the port.
The editor GET checks the current signed cookie and live device snapshot
using the same bounded read as the device listing. It builds no device
projection and runs no editor commands. Ambiguous auth state, reserved
hosts, upgrades and transfer-encoded requests fail closed with an unmarked
502. A declared body over 1 MiB receives 413. Viewer hosts retain their
own 404 policy.

Only the slash spellings of the two protocol paths enter document policy
in `proxy.ts`. Compare nonce-bearing CSP, frame ancestry and frame denial,
plus private cache and Vary headers for HTML and router GET/HEAD requests
under `lib/auth/page-cache.ts`. Implicit HEAD and slash variants add no
ownership. No browser code changes are needed.

## Repeat the comparison

From the repository root with dependencies installed, run

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-boundaries.mjs
bun run test scripts/rust-port-editor.test.ts
```

The comparator starts Bun in a disposable home, records the responses,
stops Bun, then points Rust at the stopped origin. Five configurations
exercise MCP switches, demo and development settings. Compare status,
body bytes and policy headers, checking the native marker separately.
Exclude Date, connection management and transfer length/framing. Validate
each CSP nonce as a unique encoded UUIDv4 before normalizing it.

The fixture matched 130 A2A, 75 MCP and 130 editor cases. It checked 60
adjacent requests for `not_ported`, nine ambiguous cases for refusal, live
demotion and revocation, zero calls to a trap upstream and unchanged
synthetic snapshots. These checks cover the recorded inputs only.

If the backend tool definitions change, regenerate the exact wire bytes
and rerun the comparison and drift test.

```sh
bun --no-env-file -e 'import {HEADLESS_TOOLS as tools} from "./lib/image-editor/lib/headless/run.ts"; process.stdout.write(JSON.stringify({tools}))' >rust-shell/crates/mso-server/src/editor-tools.json
```

To roll back this batch, revert its handler, ownership, classifier and
tests together and restore the preceding migration status. No stored
data, grants or runtime settings need reconciliation.
