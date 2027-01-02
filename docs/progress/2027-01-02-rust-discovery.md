# Public OAuth discovery on the development server

The loopback server handles GET and OPTIONS on these exact paths.

- `/.well-known/oauth-authorization-server`
- `/.well-known/oauth-protected-resource`
- `/.well-known/oauth-protected-resource/mcp`

GET includes implicit HEAD. Both methods accept the trailing slash.
Discovery requires `OS_MCP_ENABLED=1` and stays hidden in demo mode.
It is public for all roles. It never issues credentials or opens a session.
Discovery follows the public origin settings in `lib/mcp/origin.ts`.
An invalid first setting falls back to request authority. Forwarded host
cannot replace Host. Both resource documents advertise the same MCP URL.

Managed upstreams stay outside this listener. Reserved viewer hosts and
unclaimed app names return 404. When a surface registry may exist and
the configured HTTPS cockpit authority differs from Host, the listener
conservatively refuses discovery on that alternate host. Only Bun resolves
the session app registry. This limits testing on alternate hosts.

## Reproduce

Run from the repository root with synthetic homes on Linux.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-discovery.mjs
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-shell-core -p mso-server
bun run test app/.well-known/oauth-authorization-server/route.test.ts app/.well-known/oauth-protected-resource/route.test.ts app/.well-known/oauth-discovery-security.test.ts lib/mcp/origin.test.ts lib/mcp/oauth-discovery-contract.test.ts lib/auth/route-authority.test.ts
node scripts/check-proxy-parity.mjs
```

The comparator starts Bun, records responses, stops Bun, and repeats the
same requests against Rust with the upstream offline. It checks status,
raw body, the native marker, security headers, CORS, content type, cache
policy, Allow and cookie absence. Ten configurations cover 270 GET, 120
OPTIONS, 60 HEAD and 90 rejected requests. Another 12 responses cover
reserved hosts. Separate probes check that adjacent paths and app hosts
cannot reach discovery. Use `--baseline` for Bun alone or `--preflight`
to isolate OPTIONS.

Rollback removes the discovery router and both sets of ownership entries
together. No stored data, installed dispatcher or cockpit policy changed.

The package update read remains with Bun. Its ten requests per actor per
minute share a process-local counter. A separate Rust counter would allow
a second quota when requests are split across both listeners.
