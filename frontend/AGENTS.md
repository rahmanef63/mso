# Frontend agent instructions

Root `AGENTS.md` and `CLAUDE.md` remain authoritative. Before editing any frontend surface,
read [the frontend implementation contract](../docs/FRONTEND-CONTRACT.md),
[DESIGN.md](../DESIGN.md) and the affected shell/feature contracts linked there.

## Stack

Svelte 5 + SvelteKit static adapter (`adapter-static`, `ssr = false`) under `frontend/svelte/`.
Production output is `frontend/svelte/build/` with `build-meta.json`. Shared tokens live in
`frontend/svelte/src/styles.css`; the shell registry is `frontend/svelte/src/lib/shell/shell-registry.ts`
and window loading goes through `frontend/svelte/src/lib/shell/LazyWindowBody.svelte`.
React, Next.js and the archived `frontend/slices/` tree no longer exist on `main`.

## Commands

```bash
bun run svelte:install   # frontend/svelte dependency install (frozen lockfile)
bun run svelte:check     # svelte-check + node --test suite
bun run svelte:build     # static build into frontend/svelte/build
bun run svelte:e2e       # browser suites
bun run dev              # vite dev on :3000
```

## Ownership and ratchets

Apply the shared shell → feature → UI-kit ownership, state lifetime, responsiveness,
accessibility and verification rules. Do not treat Integrations as the only consumer or claim
all features are complete from one panel's evidence. Whole-product work requires a result
and limit for every catalog feature. The same contract covers native DOM UI in `lib/`.

Every module directory under `frontend/svelte/src/lib/` needs an entry in
`frontend/svelte/src/lib/feature-contracts.ts`, at least one colocated unit test, and a
passing `bun run check:features` (`feature.boundaries.json`). Use the existing shared seams
instead of new ones: `useFeatureState` from `frontend/svelte/src/lib/shell/window-feature-state.ts`
for exact-window ephemeral state, and `resolveApiUrl`/`detectShellBridge` from
`frontend/svelte/src/lib/shell-bridge.ts` plus `ApiError` from
`frontend/svelte/src/lib/host-api.ts` for normalized 401/403/JSON handling. Avoid raw
`window.confirm/alert/prompt`, direct `localStorage`, and single-line minification
(>400 chars/line).

For independently updatable features outside the core build, see
[`docs/MODULAR-FEATURES.md`](../docs/MODULAR-FEATURES.md).
