# Remove dead code and stale evidence docs

An import-graph scan of every tracked `.ts`, `.mjs`, `.js` and `.svelte`
file found four source files that no production entry point reaches:

- `frontend/svelte/src/lib/catalog/RegisteredAppsList.svelte` had no importer.
- `lib/platform-support.ts` and `lib/platform-install-guides.ts` were read
  only by their own test, `lib/platform-support.test.ts`.
- `frontend/svelte/src/lib/integrations/integrations-mobile-state.ts` was read
  only by its own test.

All four are removed, with the test that only exercised the integrations state.
`lib/platform-support.test.ts` also held the installer contract (pinned payload
digests, dispatcher routing, WSL2 guards). Those checks stay, now in
`lib/platform-installers.test.ts`; only its assertions on the removed data are gone.
`lib/tenancy/memory-write.ts` is also reached only from a test, but it is
kept: its header marks it as an internal seam waiting for the tenant write
contract.

The nine dated frontend audit reports in `docs/evidence/2026-11-04-*.md` were
linked only from one historical `PROGRESS.md` entry, which now names the commit
that still holds them. The cited cognitive-runtime JSON stays.

`docs/ARCHITECTURE.md` and `.mso/KNOWLEDGE.md` now state the target set on
2026-12-21: Svelte 5 for the UI and Rust for the server, with the Bun API
retiring route group by route group. `RUST-SHELL-PLAN.md` and
`MIGRATION-STATUS.md` are left to the Rust port step 0 PR, which already
rewrites them.

`docs/progress/` stays because the changelog is generated from it, and
`docs/archive/` plus the dated audits stay because source comments and docs
still cite their measurements and findings.
