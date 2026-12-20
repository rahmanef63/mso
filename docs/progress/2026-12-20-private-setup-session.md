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
