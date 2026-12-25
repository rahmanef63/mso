# Preserve the upstream Permissions-Policy on first-party Rust proxy responses

The Bun response writer fills in a default policy only when the route did not
supply one. The Rust API proxy kept Content-Security-Policy and X-Frame-Options
but discarded Permissions-Policy before writing the response to the client.

The API allowlist now forwards each Permissions-Policy field in upstream order
for either authorization mode. An absent field stays absent. The managed app
allowlist and the response writer are unchanged. The noVNC viewer has a
separate origin and policy. Its fixture checks that the viewer value survives
without adding a clipboard directive.

## Scope and verification

This is part of #584. It does not establish which component served the reported
URLs. Native cockpit, static, error and streaming responses, transport security
at the HTTPS edge, and validation of the scheduled report remain separate.
There is no new default policy or change to iframe permissions.

The Rust tests cover missing and repeated fields, mixed casing, both API modes,
managed responses, real loopback writes with CR or LF in extra fields, and
proxied GET, HEAD and 404 responses. The offline Chromium fixture uses only
intercepted test origins and a mock clipboard. Run these checks at the
repository root.

```sh
cargo test --manifest-path rust-shell/Cargo.toml --locked -p mso-shell-core
bun run test lib/camoufox/viewer-gate.test.ts scripts/server-headers.test.ts
node frontend/svelte/tests/permissions-policy.browser.mjs
```

To roll back, remove the new API allowlist entry and the related regression
tests together. No migration or configuration change is involved.
