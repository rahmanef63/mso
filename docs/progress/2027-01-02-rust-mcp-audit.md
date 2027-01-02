# MCP preflight with the Bun error hook

The Linux development pair handles only `OPTIONS /mcp` and its trailing
slash spelling. Run the comparison from the repository root with Bun, Node
and the Rust toolchain available.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-mcp.mjs
node scripts/rust-port-compare-packages.mjs
node scripts/rust-port-compare-preflight.mjs
```

The comparator starts a real Bun baseline in a disposable HOME, stops it,
then launches `scripts/rust-port-mcp-dev.mjs` with a separate absolute
`OS_AUDIT_LOG` in that fixture. Only the Rust child listens on loopback.
The Bun parent owns policy and audit. Use a trusted development checkout
and launcher. Never point this comparison at an installed service.

## Decision and effects

- Rust passes one bounded frame with sequence number, fixed method, path,
  Host, Origin and X-Forwarded-Proto over inherited Linux sockets. No cookie,
  token, audit fields, query, body or operation selector crosses the boundary.
- Bun applies the proxy gate and middleware overrides. It rejects rewrites,
  evaluates the real feature switch and origin policy, and returns the
  decision, normalized allowed origin and any slash-specific document policy.
  Rust constructs the status, body, Allow, CORS and baseline security headers.
  The parent never dispatches an MCP transport handler.
- An invalid forwarded scheme can produce an opaque origin. For a different
  valid browser origin the policy then throws. The parent awaits the original
  router error hook once with the actual exception and pathname. The 500 omits
  proxy document headers. A regular 403 never reaches the audit hook.
- Audit remains best effort. A lost reply cannot trigger a second submission.
  There is no deduplication across independent HTTP requests. Wrong IDs,
  quota replies, timeouts and cancellation after sending close the channel.
  Missing authority prevents startup or returns 502 without a native marker.
  Repeated or out-of-bounds authority headers and non-cockpit targets are
  outside this comparison and refused. This harness tests ordinary OPTIONS
  requests, not streaming uploads or the installed transport.

## Evidence and rollback

36 comparisons matched status, body bytes and application headers (only CSP
nonces normalized). The three 500s matched the entire audit record after
timestamp normalization. A burst of 18 requests yielded six events for six
exceptions. A lost reply yielded one event. A directory in place of the log
preserved the error response. 51 refusals covered unrelated requests, reserved
hosts and ambiguous inputs. The standalone preflight comparator still passed
550 comparisons and 165 refusals. All 65 package comparisons also passed.

The two development launchers share framing and connection lifetime code,
but each exposes a separate capability. Neither increments standalone
ownership. Omit the MCP launcher to roll back. No configuration, store
migration, installed routing or package quota changes are needed.
