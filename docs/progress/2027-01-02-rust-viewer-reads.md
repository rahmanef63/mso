# Preferences and feature registry reads

The development server checks the current device before opening either
store. A revoked or expired session receives the same 401 as in Bun.
The shared preferences read returns the complete object, including unknown
keys. Missing, malformed, unreadable and non-object documents yield an
empty object. POST still belongs to Bun and returns the existing
`not_ported` response on the standalone development server.

The Linux feature list filters each manifest by role, validates its file
map, checks containment of the entry and returns only summary fields.
Demo mode always returns the empty list. Feature content remains on Bun.

Both reads retain the existing fallback for uncertain sessions or a
mismatch between HOME and the MSO session directory. Relative overrides,
symlinked preference files, preferences above 4 MiB and documents needing
JavaScript-specific normalization also use Bun. The loopback proxy has its
own response size limit. Dynamic feature timestamps and descriptions cut
through a UTF-16 surrogate pair use Bun. If fallback is unavailable these
cases fail closed. No installed dispatcher or cockpit policy changed.

## Reproduce

Run from the repository root on Linux as an unprivileged user.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-prefs.mjs
node scripts/rust-port-compare-prefs.mjs --default-path
node scripts/rust-port-compare-features.mjs
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-shell-core -p mso-server
bun run test app/api/prefs/route.test.ts lib/prefs/store.test.ts app/api/v1/features/route.test.ts lib/features/registry.test.ts
node scripts/check-proxy-parity.mjs
```

The comparisons use disposable homes, first with the real Bun router and
then with Bun stopped. They check the native marker, status, body,
Cache-Control, Content-Type, Allow and nosniff. Each preference path has
23 native cases, including file metadata and directory checks. The registry
has 14 native cases. Separate probes check fallback and offline refusal.

To roll back, remove the corresponding development routes together with
their ownership entries. The installed handlers and data require no change.
