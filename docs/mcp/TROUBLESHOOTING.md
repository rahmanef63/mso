# MCP Troubleshooting: Protocol, Headers, CORS, Cache

Root-cause notes for the MCP Streamable HTTP and modern protocol boundary in MSO. Related: [`BENCHMARK.md`](./BENCHMARK.md), [`../MCP.md`](../MCP.md).

## `-32020` diagnostic mismatch

**Symptom:** HTTP `400` with JSON-RPC error `code: -32020`, one of:

- `MCP protocol version header does not match the request body`
- `Mcp-Method header does not match the request body`
- `Mcp-Name header does not match the request body`

**Cause:** `validateMcpRequest` in `lib/mcp/modern-http.ts` classifies a request as modern when `params._meta["io.modelcontextprotocol/protocolVersion"] === "2026-07-28"`, or when `MCP-Protocol-Version: 2026-07-28` is sent on a non-`initialize` request. For modern requests the HTTP routing headers are a hard contract with the JSON-RPC body:

- `MCP-Protocol-Version` must equal the body `_meta` protocol version.
- `Mcp-Method` must equal the body `method`.
- `Mcp-Name` must equal the body tool name (`tools/call`), prompt name (`prompts/get`), or resource URI (`resources/read`). Header values are trimmed; `=?base64?<base64>?=` encoding is decoded first, and malformed base64 fails matching.

Errors include `error.data = { mismatch: "protocol_version" | "method" | "name", header, body }` so the mismatch is explicit. Validation runs before dispatch; rejected requests never execute a tool, and the response is `Cache-Control: no-store`.

**Fix:** send the matching headers for every modern request. For `tools/call` include `Mcp-Method: tools/call` and either `Mcp-Name: <tool>` or a valid base64-encoded `Mcp-Name`. Do not send modern `_meta` while omitting the headers. Legacy requests (`_meta` without a modern protocolVersion) do not require these headers.

### Check the proxy path

If a valid call succeeds directly on Bun and fails through the shell with
`error.data.header` set to `null`, compare the routing headers at each hop.
The Rust shell forwards `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name`
only to the cockpit's exact `/mcp` route, including requests with a query string.
It rejects duplicate routing headers. Bun still checks the original header values
against the JSON-RPC body. Keep credentials and session identifiers out of diagnostics.

Run `cargo test --locked --offline -p mso-shell-core --test mcp_routing` in
`rust-shell/` to check the proxy with a loopback upstream. Check the running
host revision before attributing a live mismatch to this path.

## `initialize` handshake

**Modern era:** stateless per-request protocol. `initialize` is rejected in the modern era with `-32601` (`initialize is only supported in the legacy MCP era`), returned as HTTP `404` with `Cache-Control: no-store`. Modern clients use `server/discover` and must send per-request `params._meta` with both `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities`; missing either returns `-32602` and HTTP `400`.

**Legacy era:** `initialize` is supported and negotiates a legacy protocol version (`2025-06-18` or older supported values; requesting `2026-07-28` falls back to `2025-06-18`). A legacy `initialize` that happens to carry `MCP-Protocol-Version: 2026-07-28` but lacks modern `_meta` is intentionally treated as legacy, not modern. The server returns `Mcp-Session-Id` for legacy requests, and `notifications/initialized` returns HTTP `202` with `Cache-Control: no-store`. Modern responses do not return `Mcp-Session-Id`; ChatGPT conversation binding uses `_meta["openai/session"]`.

**Unsupported version:** a non-`initialize` request with an unknown `MCP-Protocol-Version`, or a body `_meta` protocolVersion outside the supported list, returns `-32022` before dispatch.

## Modern vs legacy headers

| Concern | Legacy | Modern (`2026-07-28`) |
|---|---|---|
| Handshake | `initialize` then `notifications/initialized` | `server/discover`, no `initialize` |
| Required `_meta` | none for basic requests | `io.modelcontextprotocol/protocolVersion` + `io.modelcontextprotocol/clientCapabilities` |
| `MCP-Protocol-Version` | optional / probe tolerated on `initialize` | must match body version |
| `Mcp-Method` | not required | must match body `method` |
| `Mcp-Name` | not required | required and must match for `tools/call`, `prompts/get`, `resources/read` |
| Session header | `Mcp-Session-Id` echoed | no `Mcp-Session-Id` |
| Result envelope | plain result | adds `resultType: "complete"`, cache hints, `_meta["io.modelcontextprotocol/serverInfo"]` |

CORS allows request headers `Content-Type, Authorization, Mso-Session-Id, Mcp-Session-Id, MCP-Protocol-Version, Mcp-Method, Mcp-Name` and exposes `Mcp-Session-Id, WWW-Authenticate`.

## CORS and Origin validation

- `OPTIONS /mcp` returns `204` with `Allow: POST, GET, OPTIONS` and the CORS headers when the Origin is allowed.
- Origin is validated **before** token validation: a rejected browser Origin returns HTTP `403` `{"error":"forbidden_origin"}` with `Cache-Control: no-store`; auth is not attempted.
- Server-to-server clients that omit `Origin` are allowed through the Origin gate.
- Default trusted browser origins are `https://chatgpt.com` and `https://chat.openai.com`. When `OS_PUBLIC_ORIGIN` is configured (and is not loopback), those trusted browser origins are allowed to call it. Additional origins can be added with the comma-separated `OS_MCP_BROWSER_ORIGINS` environment variable.
- Loopback same-origin browser requests are allowed. An arbitrary browser Origin matching an untrusted `Host` without an explicit public origin is rejected to prevent DNS rebinding.
- `Access-Control-Allow-Origin` echoes the exact allowed Origin and `Vary: Origin` is set. `Access-Control-Max-Age: 86400`.

## Cache headers

- Legacy responses are always `Cache-Control: no-store`.
- Modern cacheable methods are `server/discover`, `tools/list`, `prompts/list`, `resources/list`, `resources/read`, and `resources/templates/list`. A successful HTTP `200` without a JSON-RPC error or nested `result.error` gets `Cache-Control: private, max-age=60` and `Vary: Authorization, Origin`.
- Modern `tools/call` is **never** cached (`Cache-Control: no-store`), including all errors, auth failures, notifications, and non-200 responses.
- Modern cacheable results also carry `resultType: "complete"`; when the handler does not set `ttlMs`/`cacheScope`, the boundary adds `ttlMs: 60000` and `cacheScope: "private"`.
- If a proxy ignores `Vary: Authorization, Origin` and caches a modern `tools/list` across tokens or origins, clients can see stale or wrong-scope catalogs. Fix proxy caching rules rather than removing the headers.

## Verification matrix: local vs live client

| Check | Local automated / local runtime | Live ChatGPT client |
|---|---|---|
| Protocol boundary (`-32020`, `-32602`, `-32022`, `-32601`, notifications, cache headers, concurrent POSTs) | Verified by `app/mcp/route-protocol.test.ts` and `lib/mcp/modern-http.test.ts` | Not verified in this work package |
| CORS preflight and forbidden Origin rejection | Local route tests | Not verified; requires live connector |
| Legacy vs V3 payload, schemas, descriptions, instructions, init/list latency | Verified by `bun scripts/bench-mcp-v3-perf.mjs`; results in [`benchmark-results.json`](./benchmark-results.json) | Not verified; client-injected metadata excluded |
| Real `mso_system.snapshot` and `mso_help` calls | Verified locally by the benchmark script through dispatch | Not verified |
| OAuth discovery, TLS/proxy chain, connector publication, client tokenization | Out of scope | Requires live client verification |

Local tests and the benchmark prove server behavior and server-generated payload reductions. They do not prove a live ChatGPT connector session, client-side rendering, or client token counters. Treat live-client checks as a separate verification step before claiming end-to-end ChatGPT readiness.
