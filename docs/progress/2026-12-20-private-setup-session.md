# Private setup session recovery

The MCP Page used host metadata after processing a tool result. If the host
still held a closed session, that session could replace a fresh one and cause
a 401 on the first save. Reproduced in a browser with synthetic credentials.

Each new Page now pairs the form and its private authorization before mounting
editable fields. Reopening sends only the original connection identity and
method. Credentials stay in the form and the MSO HTTPS request. Existing expiry,
quota, verification, origin checks and one-use semantics still apply.

This complements the Rust forwarding fix in #527. Cloudflare MCP stays
client-owned and separate from direct API token setup. Google OAuth app setup distinguishes saving
configuration from authorizing a Google account.

Reproduce with `node scripts/e2e/mcp-page.mjs` and
`bun run test app/api/integrations/setup/`. Provider checks in the
catalog test use synthetic values and a stubbed network boundary.

## Hybrid shell and sibling UI origin

The browser preflight from the configured sibling widget origin returned
204 at Bun and 405 at the Rust listener. Both proxies now allow OPTIONS
on the exact private setup route. Before sending any same-site widget
submission upstream, Rust checks that Bun approves that exact HTTPS origin
using a bodyless, credential-free OPTIONS request. The submitted request
must be cookie-free JSON with a setup bearer. Bun still checks the origin,
grant, identity, expiry, attempts and connection revision on the POST.
Cross-site mutations and unrelated endpoints retain their previous policy.

Ten Chromium journeys passed through local HTTPS, the Rust host and the
Bun router with separate widget and API origins. Provider transport and
account data were synthetic. Tests include a consumed grant, expiry in a
suspended tab, mismatched metadata, and recovery from provider rejection.
