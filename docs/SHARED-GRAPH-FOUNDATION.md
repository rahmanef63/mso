# Shared Graph Foundation

This document records the current ownership boundary for first-party MSO graph UI. It is an
architecture map, not a universal graph domain model.

Everything below describes the Svelte 5 modules under `frontend/svelte/src/lib/`. The React
graph stack (`components/shared/graph-canvas.tsx`, `use-graph-projection.ts`,
`graph-focus.ts`, `graph-routed-edge.tsx`, `graph-node-shell.tsx`, `frontend/slices/*`) is
absent from `main` and is not a reference for new work.

## Ownership matrix

| Capability | Canonical owner | Organization | Workflow | Memory | Classification |
| --- | --- | --- | --- | --- | --- |
| Pan, zoom, clamp, fit-to-content | `workflows/workflow-canvas-math.ts` (`computeFitViewport`, `clampZoom`) | feature-owned layout, scroll container | consumer | own implementation in `memory-graph/MemoryGraphCanvas.svelte` | A shared within workflows, B elsewhere |
| Routed edges | `workflows/workflow-geometry.ts` (`bezierEdgePath`, `inputPortPos`, `outputPortPos`) | own `<path>` in `OrgChartCanvas.svelte` | consumer | own edge path in `MemoryGraphCanvas.svelte` | B feature-owned |
| Node geometry constants | `workflows/workflow-canvas-consts.ts` (`STUDIO_NODE_W`, `STUDIO_NODE_H`) | `org-layout.ts` (`X_GAP = 244`, `Y_GAP = 164`) | consumer | `memory-graph-layout.ts` | B feature-owned |
| Automatic layout | `workflows/workflow-canvas-math.ts` (`tidyGraphNodes`) | `organization/org-layout.ts` (`layer`, `Positioned`) | consumer | `memory-graph-layout.ts` (`ringDepths`, `placeNodes`, `computeBounds`) | B feature-owned |
| Selection and focus cluster | `WorkflowsApp` selection state | inspector selection | consumer | `neighbourhood(edges, focusId, depth)` | B feature-owned |
| Node chrome and handles | `WorkflowGraphCanvas.svelte`, `WorkflowNodePalette.svelte` | `OrgChartCanvas.svelte` unit and seat rects | consumer | `MemoryGraphCanvas.svelte` | B feature-owned |
| Inspector layout and fields | `WorkflowInspectorPanel.svelte` | `OrgInspector.svelte`, `OrgEditorDrawer.svelte` | consumer | `MemoryGraphInspector.svelte` | B feature-owned |
| Domain persistence | `workflows/workflows-api.ts`, `workflow-studio-api.ts` | `organization/org-api.ts`, `org-mutations.ts` | read-only consumer | `memory-graph/memory-graph-api.ts` | B feature-owned |
| Execution and run state | `workflows/workflow-runs-api.ts` | n/a | owner | n/a | B feature-owned |
| n8n iframe, auth, origin, sandbox | `runtime-apps/N8nApp.svelte`, `runtime-apps/` API modules | n/a | n/a | n/a | C provider-specific |
| Legacy shared React graph helpers | removed with the React tree | n/a | n/a | n/a | D obsolete |

There is no `components/shared/` directory and no shared graph component package. Graph
mechanics are currently duplicated across three modules, which is a real cost, not a
finished abstraction.

## Adapter rule

A feature transforms its domain data into its own SVG and keeps persistence, execution,
permissions, inspector fields and provider behaviour inside its module. Move code into a
shared module only when at least two real first-party consumers hold the same semantic
responsibility, and prefer a small pure function (as `bezierEdgePath` and `clampZoom` already
are) over a component.

`frontend/svelte/src/lib/workflows/workflow-canvas-math.ts` is the closest thing to a shared
graph seam today: it re-exports geometry helpers from `workflow-geometry.ts` and adds
`tidyGraphNodes`, `computeFitViewport` and `clampZoom`. Its consumers are the workflow canvas
and the workflow preview, both inside the workflows module. Promoting it to
`frontend/svelte/src/lib/` would need a second real consumer, not a third copy.

Do not add Organization, Workflow or Memory conditionals to a shared module, and never move
n8n provider-specific iframe, auth or origin behaviour into this foundation.

## Dense graph UX

Workflow topology defaults to a fitted view. `WorkflowGraphCanvas.svelte` computes the initial
viewport with `computeFitViewport(activeNodes, VIEW_W, VIEW_H)` and exposes an explicit
`fitView()` action, so a user can always recover the whole topology after panning or zooming.

Organization renders its hierarchy inside a scroll container
(`.org-canvas { overflow: auto }` in `OrganizationApp.css`) with `org-layout.ts` supplying
positions from a layered walk. It has no zoom control; the container scrolls instead. That is
a deliberate difference from the workflow canvas, not a missing feature to "fix" by bolting a
transform onto it.

Memory graph offers three named layouts (`radial`, `web`, `layered`) plus pan, zoom and fit
in `MemoryGraphCanvas.svelte`, and a `neighbourhood()` depth query for focus clusters.

Physical layout and viewport policy stay separate concerns: the layout module provides
coordinates, the canvas decides what cluster is readable and keeps full-fit available.

## Verification

Graph behaviour is covered by `frontend/svelte/tests/workflows-refactor.test.ts`,
`workflows-integrations.test.ts`, `memory-org-agents-refactor.test.ts` and
`org-memory.test.ts` at the pure-function level, plus the canvas components through the
shared Chromium harness. A layout or viewport change that is only verified by reading the
source is unverified for this document's purposes.
