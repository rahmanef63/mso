# Shared window contracts and feature ownership

31 December 2026 · Private continuation of the MF-01 runtime candidate.

## Change

- The window manager owns placement, focus, pointer capture, resizing and title geometry.
  Feature roots opt into a shared title row through layout attributes. The shell no longer
  inspects internal Models, assistant thread, device grouping, process KPI or Files rail classes
  to choose the row. A collapsed rail uses the button's existing accessible state.
- Files continues to own entry selection, folder navigation, search, and moves.
  The shared drag payload is unchanged. Window controls and sidebar offsets inherit one title
  height while a full desktop toolbar retains its own three-pixel lower gap.
- A single keyed binding handles path changes from Files and Jellykit. Navigation sinks,
  pending edits and routes remain scoped to the owning window. No shared query store.
- Settings owns the model form layout and the reusable section list for macOS, iOS and Android.
  One list handles filtering, empty results, grouping, and IME-safe Enter. Row content stays
  platform specific. The Windows rail and Dashboard tabs keep their existing behavior.
- The feature checker now resolves nested aliases from the Svelte source root. An individual
  private import cannot be hidden by a public import or an unused index. The shell can compose
  a feature and declared support modules retain their existing contract. All ceilings unchanged.

## Evidence and limits

Four regression cases first exposed incorrect alias resolution. A second review found three more cases around comments and
static templates. The checker now uses the existing TypeScript dev tool to scan imports.
The initial 13 feature policy cases passed. The first component run caught the two existing 210-line checks
on FilesManager. After correction, 180 focused Node tests, 16 Vitest cases, the feature and
architecture checks and Svelte type checking passed. Svelte reported 444 warnings across
160 files. The browser suite now covers 799/800 and 1049/1050 px, rail toggles, and keyboard
focus after clearing a section search and closing the picker. The narrow drawer remains
available independently of the collapsible desktop rail. Seven focused browser journeys
passed on the UI commit. A follow-up only changes the offline checker, its tests and docs.

A follow-up review found that comment delimiters inside a script string could hide a real import.
Two fixtures reproduced this case. None of the 315 current Svelte sources had the pattern.
The graph, migration and feature checks now share one pass over Svelte blocks. Markup comments
remain inert while script strings retain their contents. All 16 feature checks passed and
the graph of the current Svelte sources was unchanged. The strict scanner parses the HTML
comment opener in a string. Its pinned image, policies and severity levels are unchanged.

Final gate receipts and per-route evidence belong to the matching handoff. Synthetic
fixtures do not establish provider behavior, physical-device parity or deployment status.
No change to user permissions, dependencies, Rust or backend execution.
