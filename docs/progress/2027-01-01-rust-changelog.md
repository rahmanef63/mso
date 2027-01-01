# Changelog read on Linux loopback

Settings and Docs use the authenticated GET on `/api/changelog`. The optional
Linux cockpit read needs `--native-changelog`. The development server also
tries this read. Both ask Bun to verify the current viewer session and the
same effective user, mount namespace, checkout device and directory inode.
They accept only a route-specific approval for that request. No approval is
cached. No client path selects the source.

Rust reads the fixed `docs/CHANGELOG.md` under the opened checkout descriptor.
Both components reject symlinks in the native path. If the native read cannot
answer, the existing Bun handler remains authoritative with its existing file
semantics. Missing documents, a UTF-16 cap splitting a surrogate and different
checkout roots exercise that fallback. The original API returns an empty,
ungenerated document for a missing file. A missing upstream cannot grant access.

Run from the checkout using disposable state only.

```sh
(cd rust-shell && cargo build --locked -p mso-shell-host -p mso-server)
node scripts/rust-port-compare-changelog.mjs
```

The comparison runs the real Bun router, a forwarding cockpit, an opted-in
cockpit, another cockpit with a different working directory and the development
server. It checks role and session behavior, origin and method refusal, Unicode
truncation, rollback and loss of the authorization service. No service config
is changed. See [migration status](../MIGRATION-STATUS.md).
