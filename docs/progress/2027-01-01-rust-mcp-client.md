# Public MCP client metadata on the development server

The development server now handles 12 of the 210 explicit method and route pairs in the
7874a198 inventory. The extra pair is GET /api/integrations/mcp/client-metadata.
It returns only public registration metadata. The existing mso-integrations validator
resolves OS_PUBLIC_ORIGIN using the workspace URL library. No new package is pinned.
Host, forwarded host, cookies and query parameters cannot set the callback.
Invalid settings return 404 with no-store. GET and HEAD share the existing read-only
method policy. The cockpit still forwards to the installed Bun service so there is
one origin for both client discovery and registration on that entry point.

## Isolated verification

Build mso-server with cargo build --locked -p mso-server from rust-shell. In the
repository root run node scripts/rust-port-compare-mcp-metadata.mjs. The test uses
a synthetic fixture home and loopback ports. For each configuration it stops the
fixture Bun process before starting Rust. It compares HTTP status, body bytes,
media type, cache policy, nosniff and allowed methods. Only native GET responses
are accepted from Rust. Two valid origins include a default port and an international
domain, four rejected settings cover a missing value, HTTP, a path and a query.
Seven requests per setting include HEAD, trailing slash, host override and POST.
The comparison prints a SHA-256 digest of each UTF-8 body and the four reviewed
response headers. Pair each receipt with the same origin and zero-based case
index in the JSON lines from the script's `--baseline` run.

## Limits and rollback

This only proves the public document on the development server. Authorization,
callbacks, registration and token handling remain in Bun. The cockpit has no new
native default or flags. To undo the development route, revert the document change
together with its ownership entry. There is no installed service change.
