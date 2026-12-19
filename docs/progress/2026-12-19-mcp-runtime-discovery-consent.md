# Verify the native MCP path and narrow discovery and consent

A backend SHA can be current while a separately supervised Rust process still
serves an older image. The [operator checks](../TROUBLESHOOTING.md#check-the-running-rust-host)
separate native identity from Bun health. Keep the routing and strict validation
contract from [the previous fix](./2026-12-19-mcp-routing-headers.md).

The [project broker](../PROJECT-MCP-CONNECTIONS.md#finding-one-downstream-tool)
adapts VEA's [exact lookup](https://github.com/rahmanef63/vea/blob/62c1e9ac3f6abcb9c2b65c82680826c7d9690f8e/vea_engine.py#L79-L86),
[abstention](https://github.com/rahmanef63/vea/blob/62c1e9ac3f6abcb9c2b65c82680826c7d9690f8e/vea_rank.py#L210-L234)
and [staged results](https://github.com/rahmanef63/vea/blob/62c1e9ac3f6abcb9c2b65c82680826c7d9690f8e/vea_mcp.py#L43-L71).
Only authorized descriptors participate. Selection never executes a tool.
Refresh the client's action snapshot for the new query schema. Count model
calls separately from upstream requests, including protocol negotiation.
Only compare successful runs with the same target, permissions and result.
Synthetic fixtures cannot prove production latency or connector health.

[Session consent](../MCP.md#limited-session-consent) restricts repeated approvals
to a short-lived set of metadata operations. Test expiry, denial, revocation,
permission changes and account isolation. Revoke temporary grants before
rolling back to an older authorization handler. Preserve private state and
restore the matching native and backend builds together.
