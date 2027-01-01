# Registration and integration setup preflights

The standalone development server answers OPTIONS on two exact paths.
The existing 404 for unported methods is unchanged, including the absence
of an Allow header. The installed server and optional cockpit stay on Bun.

- `/oauth/register` returns 204 with wildcard CORS when MCP is enabled
  outside demo mode. Otherwise it returns 404 without CORS headers.
- `/api/integrations/setup` returns 204 for an exact match with the
  configured public origin, setup origin or canonical loopback listener.
  It returns 403 for missing or disallowed origins. Both responses carry
  the same private cache and referrer policies as Bun. A custom Host
  cannot substitute for the canonical listener origin.

Neither check processes credentials, issues grants, runs a provider or
serves the setup page. The development server keeps the reserved host
restrictions described in [discovery](./2027-01-02-rust-discovery.md).

## Verification

Run from the repository root on Linux.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-preflight.mjs
node scripts/rust-port-compare-discovery.mjs
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-shell-core -p mso-server
bun run test app/oauth/register/route.test.ts app/api/integrations/setup/route.test.ts lib/mcp/origin.test.ts app/.well-known/oauth-discovery-security.test.ts lib/auth/route-authority.test.ts
node scripts/check-proxy-parity.mjs
```

The first comparator starts Bun with a synthetic home, records each
response, stops Bun and repeats against Rust. It compares 275 responses
per path across 11 configurations, including anonymous, invalid, revoked
and role-specific cookies. It checks the native marker, status, body,
CORS, caching, security headers and unchanged home file metadata.
Another 165 offline checks verify unported methods and adjacent paths.

## Held routes and rollback

OPTIONS on `/mcp` stays with Bun. With an invalid forwarded scheme and a
different browser origin, Bun returned 500 and wrote a framework error
to the synthetic audit log. A read-only implementation would lose that event.
GET on `/api/v1/sys/packages` still needs the same process-local per-actor
quota as Bun. Independent counters would double the available requests.

To roll back, remove the preflight-only dispatch and ownership entries
together and restore the previous ledger assertion. No stored data changes.
