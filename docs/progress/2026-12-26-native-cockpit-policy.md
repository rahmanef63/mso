# Native cockpit Permissions-Policy

The Bun baseline supplies a policy for first-party responses that have no
explicit value. The native shell now applies the same default to the document
and asset handlers, their error replies, health checks and explicit native
API responses. A valid field takes precedence. Header names are matched
case-insensitively, repeated fields retain their order, and a field dropped
by the existing CR/LF filter cannot suppress the default.

The distinction between native and forwarded replies matters. Applying a
default in the common HTTP writer also changed responses from upstreams that
intentionally omitted the policy. The existing hybrid boundary regression
caught that change. Native handlers now opt in explicitly. The forwarding
allowlist, managed writer, websocket and event streams are unchanged.

## Verification and rollback

Run the core test suite with
`cargo test --manifest-path rust-shell/Cargo.toml --locked -p mso-shell-core`.
The loopback cases cover GET and HEAD, nonce-bearing HTML, static and PWA
files, partial reads, cache revalidation, errors and managed responses. The
unchanged hybrid tests cover explicit and missing upstream fields.

This change does not establish which component served a scheduled scan
target or which build is running. HTTP Strict Transport Security remains a
separate HTTPS operator decision. Revert the native policy commit and its
tests together to restore the previous behavior. No configuration or data
migration is needed.
