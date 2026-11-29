# Slice resource accounting

> Current reference. Describes what exists on `main`; `docs/PROGRESS.md` records why.

MSO has 23 Svelte 5 feature modules under `frontend/svelte/src/lib/`, each with one registry
entry. `scripts/check-docs.mjs` re-derives that count from the directory tree and fails when
`docs/SLICE-CATALOG.md` drifts, so the directory is the authority and this file follows it.
Before this surface, the only cost signals were whole-host: `lib/capabilities/result-budget.ts`
bounds one tool result, `lib/capabilities/rate-limit.ts` bounds request counts,
`lib/capabilities/scope-policy.ts` bounds authority, and the `monitor` module reports host CPU,
memory and disk. None of them answered "what does this module cost".

This module answers that per module, and it reports rather than enforces.

## Where it lives

| Concern | Module |
|---|---|
| Registry (declared ceilings, each cited) | `lib/resources/registry-data.ts` |
| Shared budget profiles | `lib/resources/profiles.ts` |
| Explicitly declared policy constants | `lib/resources/policy.ts` |
| Cited, derived and unmeasured provenance helpers | `lib/resources/provenance.ts`, `lib/resources/registry-entry.ts` |
| Ledger (measured usage) | `lib/resources/ledger.ts` |
| Capability to module attribution | `lib/resources/attribution.ts` |
| Budget vs actual, evidence classes | `lib/resources/report.ts` |
| Authoritative module list (read from disk) | `lib/resources/slices.ts` (`knownSliceDirectories`) |
| Measurement point | `lib/capabilities/execute.ts` |
| Read surface | `GET /api/v1/sys/slice-resources`, `mso slice-resources` |
| Panel | `frontend/svelte/src/lib/monitor/` |

## Registry

Five fields per module: CPU-time budget, memory budget, concurrent task slots, external API
calls per minute, and whether the module may spawn a worker.

`REGISTRY` in `lib/resources/registry-data.ts` holds **23** entries, matching the 23
directories on disk. Each is built by `limited(...)`, which pairs a `STATIC` or
`withWorker(...)` profile from `profiles.ts` with one cited limiter and a rationale string.

Every field carries a `Provenance` with one of four kinds:

- `cited`: a constant that already exists in this repository, with `file:line`.
- `derived`: arithmetic over cited constants, with the inputs named in the note.
- `policy`: an explicit decision declared in `lib/resources/policy.ts`. Not measured.
- `unmeasured`: no ceiling exists in code. Reported as unknown, never as zero.

`registry.test.ts` reads the real directory and fails when a module exists on disk with no
entry, when an entry names a module that does not exist, when a module is registered twice, or
when a cited claim lacks a file and line.

## Ledger and its limits

`lib/capabilities/execute.ts` wraps every capability call and records wall time, process CPU
delta, in-flight concurrency for that module, and result bytes. Three limits are stated in the
module rather than hidden:

- `cpuMs` is a `process.cpuUsage()` delta, so it is process-scoped. Under concurrency it
  includes work from other modules sharing the event loop, which makes it an upper bound.
- The buffer is in-memory and process-local: `LEDGER_CAPACITY = 2_048` samples
  (`lib/resources/ledger.ts:24`), oldest evicted, reset on restart.
- A call with no owning module records as `slice: null` and is reported in the `unaccounted`
  block. It is never folded into a module total.

## Evidence classes

Every reported field says which of these it is (`lib/resources/report.ts:17`):

| Class | Meaning |
|---|---|
| `measured` | Read off the ledger. A real call happened. |
| `estimated` | Arithmetic over measured values, projected to a per-minute window. |
| `under-sampled` | Too little elapsed time exists to state a rate honestly. |
| `declared-only` | The registry states it and nothing measures it yet. |
| `undeclared` | The registry says no ceiling is known. |
| `not-instrumented` | The value exists conceptually but MSO does not measure it. |

`under-sampled` exists because of a real failure mode: one capability call 5 ms ago, projected
to a per-minute rate, reads as hundreds of thousands of CPU milliseconds and renders as "over
budget" for a module that has done nothing wrong. `perMinute()` returns `null` below
`MIN_PROJECTION_MS = 10_000` (`lib/resources/report.ts:72`), and the field says
`under-sampled` rather than reporting a spike.

Memory is `not-instrumented` today because nothing measures per-module resident memory.
Reporting result bytes there would be a different measurement wearing that field's name.

## Unaccounted modules

A module directory with no registry entry is listed in `unaccountedSlices` and marked
`accounted: false`. It is never assumed free. Adding a module therefore requires exactly one
registry entry.

## Enforcement

Off by default. Reporting is always on.

Any refusal is gated behind `OS_SLICE_RESOURCE_ENFORCEMENT=1`, and only the literal `1`
enables it, because `"false"` and `"0"` are truthy strings
(`lib/resources/policy.ts`, `sliceResourceEnforcementEnabled`). The only refusal scoped today
is the concurrent-task ceiling, since that ceiling already exists in code
(`lib/host/exec-jobs.ts:12`, `MAX_ACTIVE_PER_ACTOR = 4`). CPU and call-rate refusals are
deliberately not implemented: the ledger's CPU figure is process-scoped and therefore not
admissible evidence for refusing one module's call.

## Scope and honest coverage

The report is installation-wide. MSO has no per-organization or per-tenant resource ledger:
tenancy is a source-only preview seam (`OS_TENANCY_MODE`) and the capability ledger is
process-global. The route returns that fact in its `scope` block rather than implying
isolation it cannot provide.

Registration is complete and measurement is partial. `app/api/v1/sys/slice-resources/handler.ts`
returns the coverage breakdown rather than one blended number:

| Count | Meaning |
|---|---|
| `registered` (23) | Modules with a registry entry that still exist on disk |
| `instrumented` (5) | Modules with at least one capability tool feeding real ledger samples: `agent-vault`, `catalog`, `infra`, `organization`, `workflows` |
| `documentedOnly` (4) | Modules reached through an owning route that the capability kernel does not wrap: `runtime-apps`, `memory-graph`, `terminal`, `monitor` |

The remaining 14 modules report declared budgets with `not-instrumented` actuals. That is the
current truth: 23 registered, 5 measured through MCP tools, 4 reachable through routes, 14
declared only.
