# 2026-12-31 · First-turn tool selection and isolated integration

## Scope

The UI comes from the typography draft at acf76d1cdf0d. The four execution bounds and the directory reader from the earlier private candidate stay separate from the frontend. Keep the native bootstrap update to tar 8.2.3 independent of the root minimatch fix. Frozen installs used Bun 1.4.4 for both application locks and npm ci for the bootstrap. Linux needed a local native rebuild of node-pty with the pinned node-gyp and installed headers.

## Routing invariant

Only a single short user turn without an active skill or a named tool can take the shortcut. Explanations and conversational turns can suppress incidental matches. A direct read requires a matching tool in the current read catalog. Mixed actions, continuations and unresolved cases retain the ordinary catalog path. Server validation and action-specific approvals still apply. This is a lexical heuristic. It makes no inference about authorization.

## Offline checks

- Run the catalog, router, approval, A2A, workflow, host and resource tests. Confirm both catalog modes, disabled actions, explicit tools, continuation and a mixed read/action. A broad catalog can legitimately match file-read before refinement. Test identity against the incoming route rather than forbidding that catalog hit.
- Replay the private 64-prompt regression fixture through a read-only CLI session. Mock authentication, session lookup and dispatch at the boundary. A successful selection contains the expected allowed aliases. Log excess aliases separately. Score the four scope-restricted prompts separately.
- Baseline c470bc2b00e4 had 42 of 44 eligible reads in both modes. It made unwanted suggestions in 3 of 16 neutral V3 turns and 8 of 16 legacy turns. This change covers 44 of 44 and abstains on 16 of 16 in each mode. These prompts informed development. Further informal examples still produce false suggestions, especially with the legacy fallback.
- Keep previously seen prompts apart from the final untouched evaluation. Record all misses. Tool routing does not measure answer quality. Files timings refer to the TypeScript host and Svelte projections, with separate coverage of the 1,001-entry limit. No live provider or device measurements.
