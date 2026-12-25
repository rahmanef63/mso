# MSO documentation map

This index separates **current reference** from **historical evidence** so a dated plan
cannot quietly become today's architecture documentation.

## Authority order

1. Current code and live descriptors (`/api/health`, `GET /mcp`).
2. Generated contracts (`CLI.md`, `CHANGELOG.md`).
3. Current reference docs below. [`../PRD.md`](../PRD.md) states product direction and cites
   those docs; when it disagrees with a gated reference doc or the code, the doc or code wins.
4. `PROGRESS.md` for why/when a change shipped.
5. Historical plans/audits for their dated context only.

Run `node scripts/check-docs.mjs` to validate relative links plus selected
machine-verifiable facts, and `node scripts/gen-comparison.mjs --check` to validate comparison
evidence and review freshness. The repository quality gate runs both automatically.

## Current reference

| Document | Contract |
|---|---|
| [`../PRD.md`](../PRD.md) | Product direction: personas, measurable objectives, definition of done, non-goals and honest status |
| [`../README.md`](../README.md) | Product overview and quickstart |
| [`QUICKSTART.md`](./QUICKSTART.md) | Canonical first-10-minutes tutorial: install → doctor → provider → project → safe first agent action → evidence |
| [`LAUNCH-READINESS.md`](./LAUNCH-READINESS.md) | 20 measurable product/launch gates, P0/P1 policy and truthful launch-label contract |
| [`LAUNCH-QA.md`](./LAUNCH-QA.md) | Concise launch answers for category, competitors, agent concepts, security, memory, recovery and readiness |
| [`SOURCE-CONCURRENCY.md`](./SOURCE-CONCURRENCY.md) | One-task-one-worktree, canonical integration authority, remote protection and concurrency acceptance tests |
| [`AGENT-SECURITY.md`](./AGENT-SECURITY.md) | Agent-specific threat model, tool risk classes, abuse cases and memory-admission security contract |
| [`DISASTER-RECOVERY.md`](./DISASTER-RECOVERY.md) | 3-2-1 target, RPO/RTO objectives, backup classes and restore-drill acceptance |
| [`RELIABILITY.md`](./RELIABILITY.md) | Initial SLIs/SLO targets, error-budget policy, disk thresholds and release reliability contract |
| [`CUTOVER-RUNBOOK.md`](./CUTOVER-RUNBOOK.md) | Shipped Svelte 5 + Rust shell preflight, automated cutover/verification drill, Stage R4 native flags, real-device PWA checklist, and private checkpoint rollback notes |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Current runtime, shell, role, host, Agent/Local Agent/subagent, MCP and deployment architecture |
| [`HANDOVER.md`](./HANDOVER.md) | Dated handover (2026-12-26, Indonesian): current state, owner decisions, open work, untested areas and next steps for a new agent |
| [`MIGRATION-STATUS.md`](./MIGRATION-STATUS.md) | Single count of Svelte, Node, and Rust cutover. README and the shell plan link here |
| [`RUST-PORT.md`](./RUST-PORT.md) | Target from 2026-12-21: Svelte 5 UI plus a Rust server, crate policy, the eight port steps and how one route group moves from Bun to Rust |
| [`DOKPLOY-IDEMPOTENCY.md`](./DOKPLOY-IDEMPOTENCY.md) | Why the Bun Dokploy client can deploy or create twice, and the retry rules of the Rust client in `mso-infra` |
| [`COMPRESSED-CODE.md`](./COMPRESSED-CODE.md) | The production files packed onto lines over 400 characters, where they came from and which Rust or Svelte step replaces each group |
| [`GATEWAY.md`](./GATEWAY.md) | Provider-neutral gateway state, health, ownership, supervisor and deployment contract |
| [`COGNITIVE-RUNTIME.md`](./COGNITIVE-RUNTIME.md) | Provider-neutral MCP/session/context/tool-routing runtime and benchmark contract |
| [`AGENT-BOOTSTRAP.md`](./AGENT-BOOTSTRAP.md) | Canonical first-call sequence and capability-parity matrix across CLI, MCP, and Alfa |
| [`AGENT-CODING-PLAN.md`](./AGENT-CODING-PLAN.md) | Audited coding-capability gaps in the MCP catalog, the four tools added to close them, and what stays out of scope |
| [`AGENT-PTY-DESIGN.md`](./AGENT-PTY-DESIGN.md) | Why an agent-driven PTY is the highest-blast-radius tool in the catalog, and the bounds that keep it equal to exec_run |
| [`AGENT-EDIT-PREVIEW.md`](./AGENT-EDIT-PREVIEW.md) | Why fs_edit returns the diff it applied, what a dry run promises, and how the TUI renders it |
| [`RASMIC.md`](./RASMIC.md) | Risk-aware orchestration, repo-local memory/evidence, collision detection and recipe/script promotion |
| [`MEMORY-GRAPH.md`](./MEMORY-GRAPH.md) | Owner Memory app: vault notes, project knowledge, agent memory, layouts and limits |
| [`AGENT-VAULT.md`](./AGENT-VAULT.md) | Separate private repository agent-progress vaults, source/data boundaries and Obsidian use |
| [`MEMORY-SAFETY.md`](./MEMORY-SAFETY.md) | Session-source preservation, owner cleanup previews, local memory backups, learning/discovery visibility and remaining limits |
| [`COMPARISON.md`](./COMPARISON.md) | Generated product comparison methodology, evidence and notes |
| [`references/README.md`](./references/README.md) | One file per upstream project MSO studies or pins: license, pin, what was used and what was not copied |
| [`LICENSE-HISTORY.md`](./LICENSE-HISTORY.md) | Current PolyForm Noncommercial license, the permanent prior MIT grant, and open contribution questions |
| [`COMPETITIVE-ROADMAP.md`](./COMPETITIVE-ROADMAP.md) | Executed comparison plan, deliberate specialist boundaries and next investments |
| [`INSTALL.md`](./INSTALL.md) | Owner installation, TLS, updates, backup and uninstall |
| [`PLATFORMS.md`](./PLATFORMS.md) | Linux/macOS/Windows/Android/iOS support modes and machine adapters |
| [`TERMUX.md`](./TERMUX.md) | Android/Termux bootstrap through Ubuntu PRoot, repair path and verification |
| [`INFRASTRUCTURE-PROVIDERS.md`](./INFRASTRUCTURE-PROVIDERS.md) | Interactive MSO Agent TUI/approval/error contract plus Dokploy/Cloudflare/Hostinger/Composio credentials, tools and deployment boundary |
| [`DEVELOPMENT.md`](./DEVELOPMENT.md) | Development and release workflow |
| [`SECURITY-ASSURANCE.md`](./SECURITY-ASSURANCE.md) | Repeatable security verification lanes, public evidence, and claim boundaries |
| [`CLI.md`](./CLI.md) | Generated `mso` CLI contract |
| [`INTEGRATION-PORTABILITY.md`](./INTEGRATION-PORTABILITY.md) | Reviewed JSON identity transfers, encrypted credentials, SC interoperability and receiver limits |
| [`INTEGRATIONS.md`](./INTEGRATIONS.md) | Native temporary credential forms, direct HTTPS secret submission, CLI and ChatGPT Page |
| [`INTEGRATIONS-NATIVE-GOOGLE.md`](./INTEGRATIONS-NATIVE-GOOGLE.md) | Native Google OAuth app/account separation, Search Console and GA4 reads, browser binding, scope and parity limits |
| [`CHANNELS.md`](./CHANNELS.md) | Provider-neutral Telegram/Discord messaging, inbound verification, outbound send and Workflow bridge |
| [`PROJECT-MCP-CONNECTIONS.md`](./PROJECT-MCP-CONNECTIONS.md) | Named private connections, endpoint binding and identity for modular project MCPs |
| [`BATONLY-FEDERATION.md`](./BATONLY-FEDERATION.md) | Pull-based Batonly capability federation worker, MSO/SI-Coder execution boundary, polling, security and acceptance contract |
| [`AUTOMATION-FLOWS.md`](./AUTOMATION-FLOWS.md) | Versioned project API/MCP flows, CLI, sessions, Add MCP, assets and limits |
| [`WORKFLOW-SCHEDULES.md`](./WORKFLOW-SCHEDULES.md) | Interval, cron and durable one-shot scheduling semantics, missed ticks and recovery limits |
| [`WORKFLOW-GRAPH.md`](./WORKFLOW-GRAPH.md) | Private server-native Workflow Graph v2 with n8n-core triggers/flow control, versions/history, variables, integrations, visual execution and automatic learning |
| [`SHARED-GRAPH-FOUNDATION.md`](./SHARED-GRAPH-FOUNDATION.md) | Canonical shared graph mechanics, feature adapters, ownership matrix and dense-graph Focus/Map interaction boundary |
| [`NAKAMA-PARITY.md`](./NAKAMA-PARITY.md) | Frozen Nakama scope, current implementation mappings and candidate evidence limits |
| [`N8N-PARITY.md`](./N8N-PARITY.md) | Core n8n capability map across native Workflows, Organization, Integrations and the dedicated external n8n workspace |
| [`TUI-PARITY-PLAN.md`](./TUI-PARITY-PLAN.md) | MSO Agent TUI parity program: per-item status, the server seam each item uses, and the items deliberately refused |
| [`TUI-RENDERER-PLAN.md`](./TUI-RENDERER-PLAN.md) | What the TUI is today, why a retained renderer is the only path to panels and tabs, and the M0 to M8 order that keeps every gate green |
| [`WORKSPACE-GUIDE.md`](./WORKSPACE-GUIDE.md) | Extended workspace reference: TUI key map, panels, tabs, navigation and the shell-level shortcuts the code implements |
| [`REA-OPENCODE-TUI.md`](./REA-OPENCODE-TUI.md) | Reverse-engineered opencode TUI study: OpenTUI engine evidence, settings/command registries, sidebar slots, tabs status, and fit for MSO |
| [`TUI-PANEL-CONTRACT.md`](./TUI-PANEL-CONTRACT.md) | The invariants a TUI change must not break, each with the failure that proved it: byte-identical defaults, no setting without a consumer, and why updatedAt is not an activity signal |
| [`AGENT-ACTIVITY-SIGNAL.md`](./AGENT-ACTIVITY-SIGNAL.md) | Why a live session activity signal cannot be derived today, the evidence per code path, and the smallest server change that would enable it |
| [`ORGANIZATION.md`](./ORGANIZATION.md) | Owner-private organization units, seats, reporting lines, live agent bindings, and workflow routing references |
| [`MCP-HOW-TO.md`](./MCP-HOW-TO.md) | Bahasa Indonesia onboarding: client connection, prompts, workflow, project MCP and troubleshooting |
| [`MCP.md`](./MCP.md) | MCP/OAuth internals and full external-tool security model |
| [`A2A.md`](./A2A.md) | A2A v1 peer discovery, delegation/task lifecycle, CLI/MCP surface and trust boundary |
| [`LOCAL-AGENTS.md`](./LOCAL-AGENTS.md) | Native same-host session presence, identity, mailbox delivery, TUI/tools/API and isolation |
| [`SUBAGENTS.md`](./SUBAGENTS.md) | Same-session foreground isolated worker lifecycle, context, tool authority and limits |
| [`AGENT-PROFILES.md`](./AGENT-PROFILES.md) | Saved Owner profiles, exact model binding, revision history and bounded read tasks |
| [`MCP-FEATURE-IMPLEMENTATION.md`](./MCP-FEATURE-IMPLEMENTATION.md) | Stepwise reverse-engineering workflow for MCP tools, trusted skills and project capabilities |
| [`CHATGPT-PLUGIN.md`](./CHATGPT-PLUGIN.md) | ChatGPT custom MCP app setup, diagrams, scopes and file bridge |
| [`PLUGIN-REFERENCE-MATRIX.md`](./PLUGIN-REFERENCE-MATRIX.md) | Living cross-plugin architecture matrix, audit decisions and candidate generic primitives |
| [`CONNECTED-APPS.md`](./CONNECTED-APPS.md) | Server-persisted external app connections, dynamic shell windows and lifecycle boundaries |
| [`MANAGED-APPS.md`](./MANAGED-APPS.md) | Hermes/OpenClaw/9Router/Orca/T3/n8n lifecycle, jobs, backup/restore and dashboard access boundary |
| [`ARTCRAFT.md`](./ARTCRAFT.md) | Local 20-CLI ArtCraft Complete installer, VEA pure-code router, single-job cgroup v2 RAM guard, and Universal Preview contract |
| [`JELLYKIT-EMBED.md`](./JELLYKIT-EMBED.md) | Per-category Jellykit tool directory architecture, curated snapshot policy, X-Frame-Options limits, and future official embed switchover |
| [`APPDECK.md`](./APPDECK.md) | AppDeck unified transactional lifecycle engine (preflight, auto-quiesce, backup, pinned updates, auto-recovery) for all external OSS apps |
| [`MANAGED-DOMAINS.md`](./MANAGED-DOMAINS.md) | Automatic app DNS/tunnel routes, named Integrations, HTTPS verification and durable setup recovery |
| [`HERMES-INTEGRATION.md`](./HERMES-INTEGRATION.md) | Hermes-specific integration behaviour |
| [`OPENCLAW-INTEGRATION.md`](./OPENCLAW-INTEGRATION.md) | OpenClaw-specific integration behaviour |
| [`9ROUTER-INTEGRATION.md`](./9ROUTER-INTEGRATION.md) | 9Router immutable Docker ownership, loopback default and explicit dashboard exposure |
| [`ORCA-INTEGRATION.md`](./ORCA-INTEGRATION.md) | Orca web bridge readiness/identity contract, private state root and shared-runtime operator limits |
| [`T3-INTEGRATION.md`](./T3-INTEGRATION.md) | T3 Code managed-app adapter, SHA-256 artifact pin, split-origin proxy/WebSocket framing and loopback service unit |
| [`N8N-INTEGRATION.md`](./N8N-INTEGRATION.md) | n8n managed Docker adapter, SHA-256 digest pin, WebSocket split-origin proxy and low-code local/remote/SSH connect |
| [`MODELS-INTEGRATION.md`](./MODELS-INTEGRATION.md) | Alfa BYOK/custom/Codex provider model |
| [`SLICE-CATALOG.md`](./SLICE-CATALOG.md) | Current slice/AppShell feature inventory |
| [`MODULAR-FEATURES.md`](./MODULAR-FEATURES.md) | Independent modular feature packages (`~/.mso/features/`), dynamic change-aware gates, and automated feature contracts |
| [`SLICE-RESOURCES.md`](./SLICE-RESOURCES.md) | Per-slice resource budgets, the measured ledger, evidence classes and off-by-default enforcement |
| [`FRONTEND-CONTRACT.md`](./FRONTEND-CONTRACT.md) | Required UI/UX implementation rules for every feature, state lifetime, responsive layout, actions, accessibility and evidence |
| [`UI-UX-FOUNDATION.md`](./UI-UX-FOUNDATION.md) | Dynamic shell, feature and UI-kit spacing, workspace geometry and per-window feature state |
| [`TROUBLESHOOTING.md`](./TROUBLESHOOTING.md) | Symptom → cause → supported recovery |
| [`FAQ.md`](./FAQ.md) | Product/security/operator boundaries |
| [`../SECURITY.md`](../SECURITY.md) | Security posture and vulnerability reporting |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | Contributor setup and gates |
| [`../CLAUDE.md`](../CLAUDE.md) | Repository/operator implementation rules |
| [`../skills/README.md`](../skills/README.md) | Skill catalog, trust and discovery semantics |

## Design contracts awaiting implementation

| Document | Status |
|---|---|
| [`EXTERNAL-FEATURE-CONTRACT.md`](./EXTERNAL-FEATURE-CONTRACT.md) | v1 target contract for modular shell/external features; implementation status is explicit |
| [`TENANT-PREVIEW.md`](./TENANT-PREVIEW.md) | Disabled identity and scoped-memory runtime; live activation and full production isolation remain unimplemented |
| [`TENANT-PERSISTENCE.md`](./TENANT-PERSISTENCE.md) | Source-only durable registry, scoped memory and audit; transactions, recovery limits and operational gates |
| [`TENANT-ROLLOUT.md`](./TENANT-ROLLOUT.md) | Finite engineering, operational approval and acceptance gates for shared-gateway multiuser deployment |
| [`NATIVE-HOST-RELAY.md`](./NATIVE-HOST-RELAY.md) | Requested native macOS/Windows hosts and shared no-domain MCP relay; implementation and verification gates remain explicit |

## Generated/current records

| Document | Source |
|---|---|
| [`CLI.md`](./CLI.md) | `node scripts/gen-cli-docs.mjs` / `bin/mso --help` |
| [`CHANGELOG.md`](./CHANGELOG.md) | Git subjects via `scripts/gen-changelog.mjs`; never hand-edit |
| [`COMPARISON.md`](./COMPARISON.md) | `docs/comparison-data.json` via `scripts/gen-comparison.mjs`; never hand-edit |
| [`PROGRESS.md`](./PROGRESS.md) | Historical shipping rationale archive; newest first |
| [`progress/README.md`](./progress/README.md) | Conflict-free per-PR progress notes (`docs/progress/YYYY-MM-DD-<slug>.md`) |

## Historical point-in-time documents

These are retained because they contain design reasoning or finding numbers referenced by
source comments. They are **not current implementation contracts**.

| Document | Status |
|---|---|
| [`EXTERNAL-FEATURE-AUDIT-2026-09-27.md`](./EXTERNAL-FEATURE-AUDIT-2026-09-27.md) | Registry/manifest/embed source audit at 330d0cb4; migration phases remain pending |
| [`AUDIT-2026-08-24.md`](./AUDIT-2026-08-24.md) | Fable/Ultracode + dynamic security audit at its named commit; includes reproduced findings and release remediation |
| [`AUDIT-2026-06-11.md`](./AUDIT-2026-06-11.md) | Archived audit at its named date; later fixes changed many findings |
| [`SHELL-FIDELITY-PLAN.md`](./SHELL-FIDELITY-PLAN.md) | Historical design backlog/baseline; current shell design lives in code + architecture |
| [`DRAWER-MENU-BYOK-PLAN.md`](./DRAWER-MENU-BYOK-PLAN.md) | Historical implementation plan; phases A–C and OpenAI Codex D1 shipped; remaining ideas are not promises |

## Archived documents

[`archive/`](./archive/) holds closed plans and superseded evidence. Nothing there is a
current implementation contract, and nothing new should be added to it.

| Document | Status |
|---|---|
| [`archive/MSO-MIGRATION.md`](./archive/MSO-MIGRATION.md) | Closed phased Next→Svelte/Bun/Rust plan: 3/4 cancelled by measurement, 6 no-go, 5 not started. Its measurements are still cited by `scripts/perf-budget.json` and [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md) |
| [`archive/BENCH-BEFORE.md`](./archive/BENCH-BEFORE.md) | Measured baseline, 2026-10-29: bundle, LCP/TBT and hydration chain "before" numbers |
| [`archive/9ROUTER-MSO-APPHOST-RFC.md`](./archive/9ROUTER-MSO-APPHOST-RFC.md) | Superseded app-host proposal; current contract is in MANAGED-DOMAINS and MANAGED-APPS |
| [`archive/OS-SETTINGS-ICON-UPDATE-DEVICE-PLAN.md`](./archive/OS-SETTINGS-ICON-UPDATE-DEVICE-PLAN.md) | Closed plan for auto-update opt-in, stable channel, Devices/Server merge and account icon picker; not implemented |

## Marketing/demo collateral

These files are copy/script drafts, not technical authority:

- [`PRODUCT_HUNT.md`](./PRODUCT_HUNT.md)
- [`DEMO-SCRIPT.md`](./DEMO-SCRIPT.md)

When a current-reference doc and one of these drafts disagree, update the draft or follow
the current-reference doc.

## Reset and removal

[Maintenance, factory reset and clean uninstall](./MAINTENANCE.md) · [Extended workspace reference](./WORKSPACE-GUIDE.md)

- [Session screenshots and temporary artifacts](./SESSION-ARTIFACTS.md) — private per-session paths, MCP/CLI reads, quotas and safe retention.

## Independent CI pilot

[SELF-HOSTED-CI.md](./SELF-HOSTED-CI.md) is the current manual-runner reference and Actions migration gap matrix. It does not claim completed security parity or deployment automation.

## Active Svelte and hybrid Rust shell implementation

- [SVELTE-IMPLEMENTATION.md](./SVELTE-IMPLEMENTATION.md) records the incremental Svelte static UI
  execution plan, preview boundary, 33-slice parity ledger and measured cutover requirements.
- [RUST-SHELL-PLAN.md](./RUST-SHELL-PLAN.md) records the hybrid Svelte + Rust shell roadmap
  (Stages R0-R4, Tauri v2 desktop client plan, Stage R0 static host evidence and OS boundaries).
- [CUTOVER-RUNBOOK.md](./CUTOVER-RUNBOOK.md) records the opt-in hybrid preflight checks, automated
  cutover/rollback drill, Stage R4 native flags, real-device iOS PWA checklist and zero-data-loss
  rollback procedure.
- [HOST-CREDENTIAL-BOUNDARY.md](./HOST-CREDENTIAL-BOUNDARY.md) records the host credential
  inventory and the Rust crates (written, not yet wired in) that keep exec/PTY children away from MSO
  secrets in the Rust port: policy crate, `mso-sandbox`, use-without-read grants, `mso-vault`.

Next.js and React have been removed from `main` (archived in private `mso-nextjs-checkpoint`); Svelte 5 + Rust Shell + zero-Next Web Fetch API is now the sole repository architecture.
