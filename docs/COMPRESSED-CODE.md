# Compressed code in `lib/`

Status on 2026-12-21. `scripts/check-features.mjs` counts production `.ts` and `.svelte` files with a
line over 400 characters as `minifiedProductionFiles` (ceiling 70 in `feature.boundaries.json`).
On `main` at `a38deabd` there are 60 such files, all in `lib/`; none in `app/` or the Svelte frontend.

Where they come from: most were written in August and September 2026 (52 of 60 first committed
under the name Rahman, 8 under Abdurrahman Fakhrul) and packed onto long lines so each file stays
under the 220-line limit counted as `filesOver220` by `scripts/check-architecture.mjs`.

The plan in [`RUST-PORT.md`](./RUST-PORT.md) moves the server to Rust and the UI to Svelte, so this
code is not reformatted in TypeScript. Each group below says where it goes. A file leaves this list
when its replacement serves the route and the TypeScript file is deleted.

Columns: size in bytes, number of lines over 400 characters, longest line, share of the file on
those lines, first commit.

## Browser code kept as strings in TypeScript (13)

These modules build HTML, CSS and browser JavaScript as template strings for the integrations page (`/integrations/manager`) and the ChatGPT/Claude widgets. They become Svelte 5 components. The shell already has a Svelte integrations view in `frontend/svelte/src/lib/integrations/`, so the standalone page and the widgets can be built from it instead of keeping a second UI.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/infra/connection-ui.ts` | 54,681 | 32 | 4,500 | 53% | 2026-09-05 `33d60528` |
| `lib/mcp/ui-block.ts` | 15,412 | 5 | 5,191 | 55% | 2026-09-04 `2a66c0c6` |
| `lib/infra/provider-icons.ts` | 10,785 | 11 | 1,279 | 78% | 2026-09-09 `4c033c2e` |
| `lib/mcp/ui-list.ts` | 10,297 | 3 | 4,077 | 61% | 2026-09-16 `ca8aff2e` |
| `lib/infra/portable/ui.ts` | 15,874 | 11 | 785 | 37% | 2026-09-05 `db292708` |
| `lib/infra/connection-ui-style.ts` | 20,917 | 9 | 1,247 | 28% | 2026-09-07 `ab97db6b` |
| `lib/mcp/ui-surface-script.ts` | 19,149 | 7 | 1,344 | 26% | 2026-09-03 `5ac14bc9` |
| `lib/infra/connection-ui-actions.ts` | 7,269 | 2 | 2,710 | 43% | 2026-11-03 `fc2750b0` |
| `lib/infra/setup-ui.ts` | 15,466 | 3 | 719 | 11% | 2026-09-05 `c164dbe2` |
| `lib/infra/setup-browser.ts` | 6,304 | 3 | 622 | 25% | 2026-09-05 `dc3d16a4` |
| `lib/infra/google-connection-ui.ts` | 6,220 | 2 | 1,038 | 23% | 2026-09-25 `471ddfc9` |
| `lib/infra/setup-page.ts` | 4,507 | 1 | 1,175 | 26% | 2026-09-05 `c164dbe2` |
| `lib/mcp/ui-navigation.ts` | 3,074 | 1 | 564 | 18% | 2026-09-03 `a3ba5b34` |

## Catalog data (4)

Provider definitions, setup methods, guidance and Google operations. Moved to readable TOML and JSON in `rust-shell/crates/mso-integrations/catalog/`, checked against the TypeScript output. The TypeScript files are deleted when step 4 moves the integrations routes to Rust.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/infra/additional-providers.ts` (done) | 22,277 | 16 | 827 | 42% | 2026-09-05 `dc3d16a4` |
| `lib/infra/connection-registry.ts` (catalog part done) | 7,988 | 4 | 629 | 29% | 2026-09-05 `33d60528` |
| `lib/infra/setup-guidance.ts` (done) | 9,800 | 2 | 1,232 | 18% | 2026-09-05 `c164dbe2` |
| `lib/infra/google-api-catalog.ts` (done) | 2,928 | 1 | 404 | 14% | 2026-09-25 `471ddfc9` |

## Dokploy client (1)

Replaced by the Rust client in `mso-infra` (draft PR #537); deleted when step 4 moves the route.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/infra/dokploy.ts` | 20,878 | 6 | 2,746 | 35% | 2026-08-31 `cc637831` |

## Server code for step 4 (infra and integrations) (10)

Ported to Rust in step 4.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/infra/connection-manage.ts` | 13,844 | 6 | 492 | 19% | 2026-09-05 `33d60528` |
| `lib/infra/connection-storage.ts` | 6,854 | 2 | 752 | 18% | 2026-09-05 `33d60528` |
| `lib/infra/connection-external.ts` | 9,211 | 2 | 482 | 10% | 2026-09-05 `33d60528` |
| `lib/infra/store.ts` | 7,264 | 1 | 658 | 9% | 2026-08-31 `cc637831` |
| `lib/infra/connection-dispatch.ts` | 17,555 | 1 | 585 | 3% | 2026-09-05 `33d60528` |
| `lib/infra/connection-service.ts` | 12,511 | 1 | 474 | 4% | 2026-09-05 `33d60528` |
| `lib/infra/clients.ts` | 3,649 | 1 | 476 | 13% | 2026-08-31 `cc637831` |
| `lib/infra/portable/mapping.ts` | 3,630 | 1 | 473 | 13% | 2026-09-05 `db292708` |
| `lib/infra/google-native-state.ts` | 5,217 | 1 | 471 | 9% | 2026-09-25 `471ddfc9` |
| `lib/infra/portable/raw-export.ts` | 3,823 | 1 | 457 | 12% | 2026-09-14 `f54e61d9` |

## Server code for step 2 (auth, MCP v3) (6)

Ported to Rust in step 2.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/auth/account-icon-image.ts` | 7,932 | 1 | 815 | 10% | 2026-10-22 `f1f69608` |
| `lib/surfaces/session-gate.ts` | 3,613 | 1 | 639 | 18% | 2026-10-09 `5c2c7e8f` |
| `lib/mcp/v3/tools-v3-terminal.ts` | 3,450 | 1 | 467 | 14% | 2026-12-15 `f5f6c44d` |
| `lib/mcp/v3/tools-v3-agent.ts` | 7,458 | 1 | 422 | 6% | 2026-12-15 `f5f6c44d` |
| `lib/mcp/v3/tools-v3-system.ts` | 4,109 | 1 | 424 | 10% | 2026-12-15 `f5f6c44d` |
| `lib/capabilities/actors.ts` | 1,050 | 1 | 414 | 39% | 2026-09-02 `b30acc92` |

## Server code for step 5 (managed apps) (1)

Ported to Rust in step 5.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/managed-apps/session.ts` | 5,711 | 1 | 651 | 11% | 2026-10-09 `9d6d4f58` |

## Server code for step 6 (agents, workflows, memory) (14)

Ported to Rust in step 6.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/workflow/graph-engine.ts` | 16,011 | 7 | 2,415 | 39% | 2026-09-15 `966a8247` |
| `lib/workflow/jev-session-optimizer.ts` | 7,280 | 6 | 858 | 43% | 2026-09-26 `8a854f90` |
| `lib/workflow/templates.ts` | 3,071 | 3 | 906 | 82% | 2026-09-15 `cb722a7c` |
| `lib/agent/organization-store.ts` | 8,677 | 4 | 700 | 26% | 2026-09-15 `beabb800` |
| `lib/workflow/graph-runtime.ts` | 20,773 | 4 | 515 | 9% | 2026-09-15 `966a8247` |
| `lib/workflow/graph-flow-nodes.ts` | 3,178 | 3 | 594 | 50% | 2026-09-15 `cb722a7c` |
| `lib/agent/session-jev-preservation.ts` | 9,942 | 2 | 712 | 12% | 2026-09-26 `8a854f90` |
| `lib/workflow/jev-action-layer.ts` | 9,195 | 2 | 703 | 12% | 2026-09-26 `446860bf` |
| `lib/workflow/jev-decision-plane.ts` | 11,244 | 2 | 498 | 9% | 2026-09-26 `adc2b837` |
| `lib/workflow/ai-assist.ts` | 2,547 | 1 | 993 | 39% | 2026-09-15 `cb722a7c` |
| `lib/workflow/variables.ts` | 3,720 | 1 | 669 | 18% | 2026-09-15 `cb722a7c` |
| `lib/forge/proposal.ts` | 7,930 | 1 | 620 | 8% | 2026-09-02 `86078f59` |
| `lib/agent-vault/service.ts` | 5,091 | 1 | 478 | 9% | 2026-10-09 `4c9ea47d` |
| `lib/agent/organization-runtime.ts` | 3,026 | 1 | 464 | 15% | 2026-09-15 `beabb800` |

## Legacy MCP tools (11)

Not ported. Step 2 keeps only the 20 v3 tools, so these files are deleted with the legacy catalog.

| File | Bytes | Long lines | Longest | Share | First commit |
|---|---:|---:|---:|---:|---|
| `lib/mcp/tools-flows.ts` | 16,741 | 5 | 1,013 | 23% | 2026-09-12 `a75b76de` |
| `lib/mcp/tools-integrations.ts` | 6,902 | 5 | 1,271 | 54% | 2026-09-05 `33d60528` |
| `lib/mcp/tools-mutate.ts` | 13,973 | 5 | 552 | 17% | 2026-08-10 `78c9ea10` |
| `lib/mcp/tools-jev.ts` | 2,596 | 1 | 1,972 | 76% | 2026-09-26 `446860bf` |
| `lib/mcp/tools-organization.ts` | 4,697 | 2 | 936 | 36% | 2026-09-15 `beabb800` |
| `lib/mcp/tools-surface.ts` | 10,323 | 3 | 708 | 16% | 2026-09-03 `5ac14bc9` |
| `lib/mcp/tools-list.ts` | 4,560 | 3 | 656 | 36% | 2026-09-16 `ca8aff2e` |
| `lib/mcp/tools-local-agents.ts` | 13,873 | 3 | 449 | 9% | 2026-09-02 `56637212` |
| `lib/mcp/tools-subagents.ts` | 7,839 | 2 | 579 | 14% | 2026-09-02 `08608612` |
| `lib/mcp/tools.ts` | 2,463 | 1 | 770 | 31% | 2026-08-10 `78c9ea10` |
| `lib/mcp/tools-project-mcp-manage.ts` | 3,578 | 1 | 484 | 14% | 2026-09-12 `a75b76de` |

The list is made by counting lines over 400 characters with the same rule as `scripts/check-features.mjs`.
