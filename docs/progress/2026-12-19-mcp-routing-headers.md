# Preserve MCP routing headers through the Rust shell

A valid modern `tools/call` reached Bun directly. Through the Rust host the
same request lost its protocol header and failed with HTTP 400 and JSON-RPC
`-32020` before dispatch. The controlled comparison used the real HTTP route
with simulated authentication and dispatch on loopback.

The Rust parser and proxy now carry the three routing headers on the cockpit
`/mcp` path. The proxy leaves absent or mismatched values for Bun to validate.
Duplicate values fail at the proxy. Managed app, OAuth and login requests do
not receive these headers. Tool schemas, scopes and persistent state are unchanged.

The Rust `mcp_routing` integration tests cover the proxy boundary. Retain the
version, method and name rejection cases in the Bun route tests. Confirm any
external connector on its actual serving revision separately. Reverting the
Rust change restores the previous forwarding behavior without a data migration.
