# Deterministic Skill Market version lock

`GET /api/v1/skill-market` and the locked POST keep the public response shape,
status codes and owner checks. No frontend, Rust shell, contract or revision
projection file changed. The nine frozen revision vectors stay identical.

## Races fixed

- `listSkillMarket()` no longer runs the list CLI and then rereads
  `skill-market/catalog.json`. `readMarketSnapshot()` reads the catalog once
  under the pinned store root, validates the catalog entries, computes
  installed state from the same installation capture and projects every row
  with that single catalog buffer.
- `manageSkillMarket()` validates the requested revision under
  `withSecurityStoreLock`, then passes `--expect-catalog-sha256`,
  `--expect-sha256` and `--expect-version` to `scripts/skill-market.mjs`. A
  removal also passes `--expect-marker-sha256` from the validated local marker.
- The CLI checks the raw catalog digest before parsing or mutating, verifies
  the pinned content digest and source version before creating temporary
  files, and rejects marker drift on removal. Any mismatch fails closed with
  `Skill revision changed; refresh before retrying`.
- Install updates stage into a temporary directory, move the previous target
  to a sibling backup, restore it if the final rename fails and remove the
  backup only after success. Removal trusts the local `.mso-market.json`
  marker and no longer rereads the catalog skill file.
- The POST postcondition verifies the on-disk marker sha256, source version
  and installed body against the validated entry, so a catalog swap after CLI
  execution cannot hide a version change.

## Reproduce

From a Linux checkout with dependencies installed, use a private umask.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bin mso-fixture-home
VITEST_MAX_WORKERS=2 bun run test lib/host/skill-market-revision.test.ts lib/host/skill-market-api.test.ts
VITEST_MAX_WORKERS=2 bun run test lib/skill-market.test.ts
node scripts/rust-port-check-skill-market.mjs
bun run check:features
```

The revision and API run passed 2 test files and 21 tests, including all nine
frozen vectors, single-capture parity, a validated v1 request whose catalog
and skill file swap to v2 at CLI install time, competing installs, update
rollback and pinned remove drift. The CLI contract test passed 4 tests.

The isolated fixture printed:

```text
Skill Market Bun: 8 denials, 3 reads, 1 CLI catalog race rejected, 2 competing installs, 3 audit events
```

It asserts the CLI swap returns HTTP 400 with
`Skill revision changed; refresh before retrying`, leaves the install root
empty and records an audit event with `ok: false`. Feature contract health
passed within its ratchets.
