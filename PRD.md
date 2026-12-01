# MSO product requirements

> **Derived from the code, tests, gates and release history in this repository.** Every claim
> below points at a file, route, test or generated contract that exists on `main` today. Claims
> that MSO does not satisfy yet are listed under [Current status](#current-status) as not done, not
> softened into intent.
>
> Volatile host and ownership facts live in [`.mso/KNOWLEDGE.md`](./.mso/KNOWLEDGE.md). Runtime
> and boundary architecture lives in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md). The
> launch gate list lives in [`docs/LAUNCH-READINESS.md`](./docs/LAUNCH-READINESS.md). This
> document is the product direction layer above those; it does not restate them.

Product thesis, quoted from the shipped README and launch contract:

> MSO is a self-hosted control plane where AI agents safely work across your projects, tools,
> workflows, and infrastructure while preserving context and execution evidence.

The operating-system metaphor in the UI (desktop shells, dock, windows) is presentation. The
deliverable is the control plane.

## Users

### Primary persona: the owner-operator

One technical person who owns one Linux box: a VPS, a home server, a WSL host, or a borrowed
cloud instance. They already run services there (containers, systemd units, a reverse proxy) and
they already use AI assistants for coding and operations. Their situation:

- They are frequently away from a laptop and reach the box from a phone or tablet.
- They do not want to hand an agent unmediated `ssh` plus root and hope for the best.
- They are tired of losing the transcript, the diff, the command output and the reasoning that
  produced a change, so a later session cannot tell what was actually done.
- They have several disconnected tools for files, terminal, workflows, deploy targets and
  credentials, and no single place where an agent, a CLI and a chat client all see the same
  authority and the same evidence.

What they are trying to achieve: **from any device, let an agent do real work on that box, with
bounded authority, and be able to prove afterwards what it did and resume it.**

### Secondary personas

| Persona | Situation | Goal | Evidence in code |
|---|---|---|---|
| Trusted teammate on a second device | Same host, less authority than the owner | Watch, use read surfaces, run approved operations, never reconfigure or reach credentials | `viewer` / `operator` / `owner` in [`lib/auth/roles.ts`](./lib/auth/roles.ts); owner- and operator-gated dock entries in [`shell-registry.ts`](./frontend/svelte/src/lib/shell/shell-registry.ts) |
| External AI client | ChatGPT, Codex, Claude Code, Cursor or another MCP client | Drive the same host with an OAuth-scoped token instead of a second implementation | `app/mcp/route.ts`, [`docs/AGENT-BOOTSTRAP.md`](./docs/AGENT-BOOTSTRAP.md), [`docs/generated/MCP-CATALOG.md`](./docs/generated/MCP-CATALOG.md) |
| Terminal user | Already in an SSH session, no browser open | Same operations from one CLI with stable exit codes | `bin/mso`, generated [`docs/CLI.md`](./docs/CLI.md) |
| Demo visitor | Evaluating the product, no install | Understand the product with mock data and zero host access | `lib/demo.ts` (`NEXT_PUBLIC_OS_DEMO`), demo branch in `app/api/health/handler.ts` |

Non-persona by design: a large enterprise with SSO, departmental IAM and per-tenant isolation
requirements. See [Non-goals](#non-goals).

## Objectives

Six objectives. Each states the outcome, the measurement, and the command or suite that produces
the measurement. Numeric targets that are not yet measured are marked as targets, not results.

### O1. One supported install path reaches a working, diagnosed cockpit

Outcome: an owner installs on a supported platform and gets a running, authenticated cockpit
without editing source or hand-writing configuration.

Measurement:
- `bash -n scripts/install.sh && bash -n scripts/install-core.sh` passes (CI does this).
- `mso doctor --json` returns `"ok": true` with `"failed": 0` and a named layer for every failure.
- `/api/health` returns `200` with `status: "ok"` and the exact running `buildSha`.
- Time-to-first-value target from [`docs/LAUNCH-READINESS.md`](./docs/LAUNCH-READINESS.md):
  median ≤10 min, p90 ≤20 min on the supported Linux baseline.

### O2. Every surface drives the same authority, not a second implementation

Outcome: the browser cockpit, the `mso` CLI, the terminal agent and any MCP client delegate to
the same bounded host layer, with one published catalog, one scope model and one audit trail.

Measurement:
- Generated catalog is current and the generator exits 0:
  `node scripts/gen-mcp-catalog.mjs --check` (127 model tools + 2 app-only bridges at the time of
  writing, authority `GET /mcp`).
- Route count under `app/api/v1/**` is the versioned web API surface (89 route files). It is not
  the whole authority surface: `app/**/route.ts` totals 128 route files, including `/mcp`,
  `/a2a/v1`, `.well-known` descriptors and `app/api/{assistant,health,models,...}`. Every one of
  those handlers delegates into `lib/host` or `lib/mcp` rather than implementing its own
  filesystem or process access, and `node scripts/check-architecture.mjs` pins that boundary
  (`hostFacadeImports`, `nonMcpMcpImports`, `serverFrontendImports` at 0).
- Architecture ratchets pass: `node scripts/check-architecture.mjs` (host-facade imports,
  non-MCP→MCP imports, server→frontend imports all pinned at 0) and
  `node scripts/check-cycles.mjs` (0 value cycles).
- Parity and contract suites pass: `bun run test:ci`, `bun run test:parity`.

### O3. Authority is bounded, explicit and revocable

Outcome: no surface can silently widen what an agent or a device may do. High-impact actions are
allowlisted with fixed arguments, require a live role, and leave an audit record.

Measurement:
- `viewer < operator < owner` ordering and role migration are pinned by
  [`lib/auth/roles.test.ts`](./lib/auth/roles.test.ts) and
  [`lib/auth/device-store.test.ts`](./lib/auth/device-store.test.ts).
- MCP scope enforcement, grant revocation and dispatch authorization are pinned by
  `lib/mcp/dispatch-authorization.test.ts`, `lib/mcp/durable-grant.test.ts`,
  `lib/mcp/global-tools.test.ts`.
- Filesystem credential boundary and denial of private state are pinned by
  `lib/mcp/fs-credential-boundary.test.ts` and the `lib/host/*` guards.
- Local security evidence is reproducible for two lanes: `bun run pr:security` runs the pinned
  Semgrep and ShellCheck images with the same arguments as CI. The remaining lanes (Trivy,
  Gitleaks, OSV, ZAP baseline, CodeQL, Scorecard) run only in CI workflows, so a local pass never
  implies them. Lane definitions: [`docs/SECURITY-ASSURANCE.md`](./docs/SECURITY-ASSURANCE.md).

### O4. The cockpit stays usable and accessible across every shipped shell and viewport

Outcome: each shipped OS shell renders its full app set, and no layout scrolls horizontally at
phone, tablet or desktop width in either theme, including a 200% zoom on the narrowest width.

Measurement:
- `bun run svelte:shells` exits 0 with all shipped shells green: `macos`, `windows`, `ios`,
  `android` plus the dashboard profile, over 9 widths × 2 color schemes plus 2 zoomed 320px runs
  (20 viewport checks) with zero horizontal overflow and zero console errors.
- `bun run svelte:e2e` (Chromium browser journeys) exits 0.
- `node scripts/check-contrast.mjs` reports 0 failures below WCAG AA 4.5:1 in light and dark.
- Feature governance ratchets hold: `node scripts/check-features.mjs` (contract coverage,
  colocated tests, no new raw `window.confirm`, no new direct `localStorage` module).

### O5. Work is durable, schedulable and resumable with evidence

Outcome: a task started by an agent survives a reload or a restart, can be scheduled, and leaves
a receipt that a later session can read without re-running the work.

Measurement:
- Durable session and resume paths are pinned by `lib/agent/*session*.test.ts` and the
  `agent_session_*` MCP read tools in [`docs/generated/MCP-CATALOG.md`](./docs/generated/MCP-CATALOG.md).
- Scheduling semantics (interval, five-field cron, one-shot `runAt` with `missedPolicy`) match
  [`docs/WORKFLOW-SCHEDULES.md`](./docs/WORKFLOW-SCHEDULES.md), pinned by
  `lib/workflow/schedule.ts` plus the scheduling cases inside the 45 `lib/workflow/*.test.ts`
  files (of 107 `lib/workflow/*.ts` sources).
- Every mutation that matters writes an audit record: `lib/host/audit.ts`,
  `lib/host/audit-schema.test.ts`, `app/api/v1/sys/audit`.
- Backup verification exists and reports its own scope honestly:
  `lib/memory-backup/manifest.ts`, `app/api/v1/sys/memory-backup`.

### O6. A release is verifiable end to end and reversible

Outcome: a green gate means the exact commit was typechecked, linted, covered, audited, built in
isolation, and exercised in a browser; production ships that exact SHA or fails closed.

Measurement:
- `bun run pr:local` runs the full local gate set and names the first failing step.
- `bun run gate:smart` is the change-aware fast gate used while iterating.
- CI `verify` job runs typecheck, lint, coverage, repository checks, dependency audit, isolated
  production build, browser journeys and the OS shell matrix
  (`.github/workflows/ci.yml`).
- Deployed identity is checkable: `GET /api/health` returns `buildSha`, and the deploy probe in
  `scripts/e2e` fails when baseline security headers are absent.

## Definition of done

Per objective, "done" means the following, and nothing weaker:

| Objective | Done when | Not done if |
|---|---|---|
| O1 install | `mso doctor` reports zero failures on a fresh supported host, `/api/health` is 200, and time-to-first-value is recorded from a real fresh-machine run | Only the maintainer's existing box has been tried, or a step needed a source edit |
| O2 one authority | The generated catalog check, architecture ratchets and parity suites pass on the exact commit, and no new surface bypasses `lib/host` | A surface exists with its own filesystem/process code path, or a doc lists tools by hand |
| O3 bounded authority | Role, scope, revocation and credential-boundary suites pass, and an unknown mutation fails up to Owner rather than guessing | Any privileged action accepts free-form arguments, or a viewer can reach an owner surface |
| O4 shell/UI | `svelte:check`, `svelte:build`, `svelte:e2e`, `svelte:shells`, contrast and feature ratchets all exit 0 on the shipped bundle | Overflow is "probably fine", or a shell is excluded from the matrix |
| O5 durable work | Session resume, schedule semantics and audit records are covered by passing tests, and a backup manifest states its real scope | The claim rests on a manual run, or the manifest hides a partial snapshot |
| O6 release | Exact SHA passes the full local gate and remote required checks, production reports that SHA, and a rollback path exists | A check was skipped, suppressed, or reported green from an unrelated run |

Repo-wide definition of done for any change, from
[`AGENTS.md`](./AGENTS.md) and [`CONTRIBUTING.md`](./CONTRIBUTING.md): gate green from the real
working tree, work committed and reachable from `main`, evidence recorded, and remaining limits
named rather than omitted.

## Non-goals

Deliberately out of scope. These are refusals, not a backlog.

- **A Linux distribution or a VPS provider.** MSO installs onto a host the owner already
  controls. It does not ship an image, resell compute, or manage hardware.
- **An enterprise IAM/SSO suite.** Device roles are not Linux users, not an identity directory
  and not per-tenant isolation. `owner` is equivalent to the service account.
- **An autonomous-agent safety guarantee.** A model is not made safe by the harness. Bounds,
  approvals and audit reduce blast radius; they do not prove correctness.
- **A replacement for specialist CI, PaaS or automation products.** MSO integrates with
  providers instead of reimplementing them.
- **A general Linux administration control panel.** Host operations are bounded, allowlisted and
  evidence-producing. Package updates are visibility-only; there is no apply button.
- **Wildcard or free-form system control.** No wildcard `systemctl` units, no raw privileged
  argument pass-through on the Viewer/Operator surface.
- **Reintroducing removed stacks.** Next.js and React were removed from `main`. No `.next`,
  `next start`, `middleware.ts`-era conventions, no archived `frontend/slices/` tree, and no
  second Convex provider (`convex` and `convex-cloud` are one provider with a project dimension).
- **Commercial redistribution.** The repository is PolyForm Noncommercial. Commercial use,
  resale and paid hosting need a written exception license.
- **UI controls without behaviour.** No dead buttons, no fabricated numbers or claims, no em
  dashes in user-visible copy.

## Current status

Evidence column names what exists on `main` at commit `e1937016`. A row marked **partial** or
**not done** is not a plan; it is a gap.

| Objective | Status | Evidence |
|---|---|---|
| O1 install | **Working, partially measured** | `scripts/install.sh`, `scripts/install-core.sh`, platform adapters in [`docs/PLATFORMS.md`](./docs/PLATFORMS.md); `mso doctor --json` returns per-layer checks; `/api/health` returns `buildSha`. Time-to-first-value cohort: **not measured**. |
| O2 one authority | **Working** | 128 `app/**/route.ts` handlers (89 under `app/api/v1/**`) all delegate into `lib/host` or `lib/mcp`; `node scripts/check-architecture.mjs` pins `hostFacadeImports`, `nonMcpMcpImports` and `serverFrontendImports` at 0, and `node scripts/check-proxy-parity.mjs` reports 128 app route handlers across both allowlists. Zero-framework router in `lib/http/router.ts` + `scripts/server.mjs`; generated catalog current (127 model + 2 app-only). |
| O3 bounded authority | **Working; some launch evidence missing** | Role ordering, device store, scope enforcement, revocation, credential boundary and audit suites exist and pass. No third-party security audit; the agentic abuse-case matrix in [`docs/AGENT-SECURITY.md`](./docs/AGENT-SECURITY.md) is not yet a complete launch receipt. |
| O4 shell/UI | **Working** | 23 Svelte feature modules, 34 dock entries, 5 shell design profiles (`macos`, `windows`, `ios`, `android`, `dashboard`); `frontend/svelte/tests/os-shell-matrix.mjs` covers assets, deep links, shell prefs, 5 shells, multi-window, editor drawer, iOS modern, demo mode and 20 overflow checks; `bun run svelte:shells` is wired into CI verify. WebKit reports `blocked` on hosts without its libraries, and the Rust host is skipped when `rust-shell/target/release/mso-shell-host` is absent, so those two are gaps rather than assertions. |
| O5 durable work | **Working; recovery incomplete** | 107 `lib/workflow/*.ts` sources with 45 colocated `*.test.ts` suites; scheduling semantics documented and tested; audit via `lib/host/audit.ts` + `app/api/v1/sys/audit`; memory backup verify endpoint exists. Backup is **local and partial**: `offsite: false` is hard-coded in `lib/memory-backup/service.ts` and `lib/memory-backup/manifest.ts`. No offsite encrypted copy, no completed restore drill. |
| O6 release | **Working locally; main was red until the changelog gate fix** | `bun run gate:smart`, `bun run pr:local`, `bun run pr:security`; 8 workflows incl. CodeQL, Scorecard, dependency review and DAST; CI `verify` runs the OS shell matrix. **Measured failure:** `Verify` failed on every `main` commit from `8f75e7a8` through `e1937016` (ten commits) at `gen-changelog.mjs --check`, because the check deferred on every `pull_request` run while a GitHub UI squash-merge never runs `bun run ship`. `scripts/gen-changelog.mjs` now checks inside CI, pinned by `scripts/changelog-gate.test.ts`. Requires the Forge sandbox image for `lib/forge/*` tests (`bash scripts/provision-forge-sandbox.sh`); CI provisions it, a bare local host does not. Staged/canary production promotion is not yet formalised as a release receipt. |

### Objective gaps: explicitly not present

These are the honest "not present" items. None of them should be described as shipped.

1. **Encrypted offsite backup and a passing restore drill.** Local snapshot only, `offsite: false`.
2. **Measured onboarding cohort.** No fresh-machine, fresh-user timed runs recorded.
3. **Killer-journey evidence.** The demo exists and is broad; the single narrative journey with a
   clean fixture and recorded run is not finished.
4. **Third-party security audit.** Self-assessment and automated lanes only.
5. **WebKit and Rust-host assertions in CI.** Both are reported as blocked/skipped, not asserted.
6. **SLO dashboard with measured history.** Targets are published in
   [`docs/RELIABILITY.md`](./docs/RELIABILITY.md); there is no accumulated SLO series.
7. **Stable/GA label.** Current accurate label is Public Alpha / Developer Preview.

## Related documents

| Question | Read |
|---|---|
| What is the product, in one page? | this file |
| What are the launch gates and their current blockers? | [`docs/LAUNCH-READINESS.md`](./docs/LAUNCH-READINESS.md) |
| How do the runtime pieces fit? | [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) |
| How do I get to first value? | [`docs/QUICKSTART.md`](./docs/QUICKSTART.md) |
| How do I ship a change? | [`CONTRIBUTING.md`](./CONTRIBUTING.md), [`AGENTS.md`](./AGENTS.md) |
| What host facts are volatile? | [`.mso/KNOWLEDGE.md`](./.mso/KNOWLEDGE.md) |
