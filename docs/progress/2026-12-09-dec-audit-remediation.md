# 2026-12-09 December audit remediation

Branch `integrate/dec-audit-2026-12`, worktree `~/.cache/mso-worktrees/mso-dec-integration`,
based on `873ae77a` with ten lane branches merged.

## Context

A read-only audit of commit `95d62d11` (the VPS shell batch) produced findings across ten
areas: seven realistic paths to shell execution and six performance ceilings. Each area was
fixed on its own lane branch, seeded from prior local work where that work existed, so the
lanes could be reviewed independently and merged in one integration branch.

- Lane 01 `lane/dec-01-vps`: the 15 VPS shell commits, re-applied on `origin/main`.
- Lane 02 `lane/dec-02-auth`: H2, M8, M14, L7.
- Lane 03 `lane/dec-03-edge-runtime`: H1, H3, M9, M10, PH1, PH2, PH3, PM4.
- Lane 04 `lane/dec-04-fs-security`: H6, H7, M5, M13, L2, PH4.
- Lane 05 `lane/dec-05-exec-apps`: H4, M6, M7, M12, L1, L3, L8, L9.
- Lane 06 `lane/dec-06-mcp-oauth`: M1, M4, M11, L4, PM2, PM7, profile tool filter.
- Lane 07 `lane/dec-07-data-io`: PH6, PM1, PM3, PM8, PL2.
- Lane 08 `lane/dec-08-frontend-modular`: H5, PH5, PL1 backend half.
- Lane 09 `lane/dec-09-frontend-ui-perf`: PM5, PM6, PL1 frontend half.
- Lane 10 `lane/dec-10-supply-docs`: M2, M3, L5, L6, PH5 CI half, H3 service half, docs parity.

## Integration decisions

- `proxy.ts` carried the same `__Host-session` check from lanes 02 and 03. Merged to one
  guard that accepts neither legacy cookie name when both are absent.
- `app/oauth/authorize/route.ts` was rewritten by lane 03 (bounded body) and lane 06 (consent
  defaults, trust label, redirect host). Lane 06's parser is a superset of lane 03's, so the
  lane 06 implementation is kept; the same-origin gate that fixes H1 lives in `proxy.ts` and
  is merged independently.
- `WorkspaceRoot.svelte` was restructured by lane 08 (lazy chrome) while lane 01 had removed
  the floating Apple device switcher. The lazy loader is kept, the switcher entry is dropped
  because the component no longer exists, and the lazy key assertion follows.

## Bundle budget

`bundle:check` had never been wired into CI. After wiring, `initial` and `css` pass with
room (95.4 KiB and 11.2 KiB gzip against 107.8 KiB and 24.7 KiB). The `entry` ceiling of
38,336 B predates the Svelte 5.59 client runtime: `main` at `873ae77a` alone measured
41,915 B before any audit commit, of which 37,565 B is the Svelte and SvelteKit runtime. The
ceiling is re-baselined to 42,853 B (measured 42,013 B plus the same 2.0% headroom), with the
measurement recorded in `scripts/bundle-budget.json`. This is a deliberate budget decision,
not a silent pass: the old number was unreachable by any tree.

## Verification

| Check | Result |
|---|---|
| `bun run typecheck` | clean |
| `bun run lint` | clean, 0 warnings |
| `bunx vitest run` (full unit suite) | see PR checks |
| `bun run check` in `frontend/svelte` | 0 errors, 0 warnings |
| `bun run svelte:build` | success |
| `bun run bundle:check` | passes with the re-baselined entry ceiling |
| `node scripts/check-architecture.mjs` | healthy, all ratchets |
| `bun run check:features` | healthy |
| `node scripts/check-docs.mjs` | current |
| `node scripts/check-contrast.mjs` | 0 failures light and dark |
| Node shell tests (`shell-lazy-chrome`, `catalog-refactor`) | 18 pass |

## Limits

- Browser journeys (`svelte:e2e`) and Docker security scans were not run in this worktree.
  CI owns those; the PR stays draft until they report.
- The entry budget re-baseline is the one policy change in this PR and is called out in the
  PR body for an explicit architecture decision.
