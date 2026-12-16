# Desktop window motion and feature review

## Scope and evidence

On 16 December 2026 the review covered all 37 opening screens at `5ed319b9` using synthetic demo data.
Run `node tests/workspace-review.mjs --axe` from `frontend/svelte` against a fresh build.
Compare macOS light, Windows dark and Dashboard light at 1366 × 850, then iOS light and Android dark at 390 × 844.
These 185 observations cover initial layout. Live provider behavior, usability with production data
and complete keyboard and touch journeys require separate checks. Axe reported no violations
in these views and marked checks in 136 views for manual review.

Shell profiles and initial window sizes in `shell/shell-design.ts` change the frame around content.
Shared panel and definition list styles in `shell/feature-surface.css` often give diagnostics and
primary actions similar weight. A large canvas can open on a single status line. A narrow utility
can open on two panels with nothing selected. Design the first action for each state and
allocate space by available window width. Keep existing capabilities reachable.

## Review backlog

The following recommendations are pending. P1 concerns the first action or working area,
P2 concerns hierarchy and navigation, and P3 concerns local refinements. Source paths
are relative to `frontend/svelte/src/lib`.

| Priority | Feature | Observation and proposed change | Component |
| --- | --- | --- | --- |
| P1 | Bot Desktops | Refresh leaves no path from an empty desktop list to bot setup. Link to the permitted start action. | `runtime-apps/BotDesktopsApp.svelte` |
| P1 | Camoufox | Missing installation and unchecked viewer probes compete. Show installation recovery first. | `runtime-apps/CamoufoxApp.svelte` |
| P1 | n8n | Running means the process is up. Display dashboard availability separately. | `runtime-apps/N8nApp.svelte` |
| P1 | T3 Code | Two launch choices precede a missing dashboard message. Lead with connection readiness. | `runtime-apps/T3Workspace.svelte` |
| P1 | Workflows | Overlapping graph selectors and zoom controls crowd the mobile canvas. Keep one selector and put zoom on the canvas. | `workflows/WorkflowsApp.svelte` |
| P1 | Reel Editor | Project controls crowd the portrait preview. Preserve the playhead when opening clip tools. | `creative/ReelEditorApp.svelte` |
| P1 | Media Studio | Source fields dominate the mobile preview. Ask for duration after asset selection. | `creative/MediaStudioApp.svelte` |
| P1 | Image Editor | An empty canvas exposes selection tools. Start with open or create. | `creative/ImageEditorApp.svelte` |
| P1 | Task Manager | The only run sits beside an empty detail pane. Show its summary until a manual selection. | `workflows/TaskManagerApp.svelte` |
| P1 | Task Scheduler | Activation is far from timezone input. Show the next scheduled instant beside activation. | `workflows/TaskSchedulerApp.svelte` |
| P1 | Devices | An empty selection pane competes with approvals. Preview the oldest pending request without granting access. | `DevicesPanel.svelte` |
| P1 | App Store | Filters sit far from search in a sparse catalog. Bring them together and show permissions for the selected package. | `catalog/AppStoreView.svelte` |
| P1 | Extensions | Four long tabs wrap before search. Separate discovery from installed packages. | `catalog/ExtensionsView.svelte` |
| P1 | Integrations | Stacked navigation delays the first connection. Keep profile context visible and combine filtering with search. | `integrations/IntegrationsView.svelte` |
| P1 | Channels | Delete competes with routine tests. Separate destructive actions from delivery status. | `integrations/ChannelsView.svelte` |
| P2 | Infrastructure | Cloudflare appears as both tab and provider. Distinguish account access from deployment. | `infra/InfrastructureView.svelte` |
| P2 | Managed Apps | Host probes crowd installed apps. Group discovery under host setup. | `managed-apps/ManagedAppsView.svelte` |
| P2 | Create App | A draft launcher competes with its manifest. Put technical fields behind an advanced control. | `create-app/CreateAppView.svelte` |
| P2 | Packages | Architecture obscures update candidates. Pair installed and available versions. | `managed-apps/PackagesView.svelte` |
| P2 | Processes | CPU and memory totals lack table context. Show units and sort direction. | `monitor/ProcessesList.svelte` |
| P2 | Services | Stop sits beside Logs. Separate inspection from state changes. | `monitor/ServicesList.svelte` |
| P2 | Explorer | Results bury type and origin. Give both a predictable position. | `resource-explorer/ResourceExplorerApp.svelte` |
| P2 | Docs | Navigation competes with the reading column. Reduce its visual weight. | `docs/DocsApp.svelte` |
| P2 | Media Viewer | The initial viewer looks like a picker. Show supported media and preview space. | `media/MediaViewerApp.svelte` |
| P2 | Pickers | Size and color precede most icons. Offer those settings on selection. | `media/PickersApp.svelte` |
| P2 | Organization | Creation actions lack a parent context. Place child creation on the selected unit. | `organization/OrganizationApp.svelte` |
| P2 | Memory Graph | The graph and inspector feel disconnected. Mirror the selected node in both. | `memory-graph/MemoryGraphApp.svelte` |
| P2 | Agent Groups | Management controls precede discussion. Move editing to a group menu. | `agent-group/AgentGroupApp.svelte` |
| P2 | Agent Vault | Metadata competes with notes. Use a collapsible inspector. | `agent-vault/AgentVaultApp.svelte` |
| P2 | Clipboard | New snippet input precedes history. Keep search and reuse accessible with a draft open. | `shell/ClipboardPanel.svelte` |
| P2 | Inspector | Runtime values crowd a narrow panel. Prioritize the selected window. | `shell/InspectorPanel.svelte` |
| P2 | Shell Settings | Preview and controls show mixed platform contexts. Identify the active profile and edited profile. | `shell/ShellSettingsApp.svelte` |
| P2 | Settings | Dashboard categories exceed the initial width. Offer cross-category search. | `settings/SettingsApp.svelte` |
| P2 | Alfa Assistant | Reload dominates empty history. Show examples matching the active tool permissions. | `assistant/AssistantApp.svelte` |
| P2 | Code Editor | The welcome area only offers creation. Pair it with open file. | `editor/CodeEditorApp.svelte` |
| P3 | Terminal | The read-only state is far from the prompt. Put it by the session name. | `terminal/TerminalApp.svelte` |
| P3 | Files | Mobile controls precede the first file. Group path actions and check focus after creation. | `files/FilesManager.svelte` |

## Implemented shell change

Previously, minimizing hid the window immediately. MSO already uses a smooth falloff for
Dock magnification in `shell/dock-physics.ts`. [Muelle](https://github.com/crafter-station/Muelle/tree/8d355a1876abb7be3cd6026fcfdf3af5ec22952a)
implements a macOS-style Dock on Windows. Its [Genie geometry](https://github.com/crafter-station/Muelle/blob/8d355a1876abb7be3cd6026fcfdf3af5ec22952a/crates/muelle-core/src/genie.rs)
bends the window edges before sliding image strips into the slot.

MSO approximates that sequence with one window snapshot managed by the browser.
`shell/WorkspaceRoot.svelte` observes a single minimize or restore in the existing store.
`shell/genie-motion.ts` animates a curved clip and affine transform using View Transitions and
Web Animations. Content near the contour can get clipped during flight. The effect requires
no system screen capture, persistent images or new dependencies. State and URL update immediately.

`shell/MacosDock.svelte` identifies the window slot or stack at the bottom, left or right edge,
including auto-hide. `shell/TaskbarApps.svelte` identifies the Windows app or overflow button.
Resize, visibility loss, lock and session changes cancel the effect. Unsupported engines,
missing geometry and reduced motion retain direct minimize and restore.

From `frontend/svelte`, run `bun run check`, `bun run test`, `bun run build` and
`bun run test:window-shell`. The motion checks cover measured endpoints, direction, same-window
restore, interruption, auto-hide, resize and both reduced-motion settings. For visual review,
minimize Files with the title bar and restore from its own icon. Check the intermediate contour,
the final position, and the absence of leftover overlays.

## TSX inventory

The Git trees at `82db5fac` and this branch contain zero TSX or JSX files. The parent
of `0c324015` held 573 TSX files. That cutover removed 524 under `frontend/`, 32 under
`components/`, 15 under `app/` and two under `lib/`. This measures source removal.
Use the UX comparison and browser journeys to assess individual features.

To reproduce the count, run the following from the repository root.

```sh
for rev in 0c324015^ 0c324015 82db5fac HEAD; do
  git ls-tree -r --name-only "$rev" | awk -v rev="$rev" 'tolower($0) ~ /\.(tsx|jsx)$/ {n++} END {print rev, n+0}'
done
```

The current UI has 253 Svelte files. TypeScript still handles browser geometry and state,
the Bun API, tests and tooling. Of 2,496 TypeScript files, 1,117 end in `.test.ts`.
The 23 Rust source files under `rust-shell/` include the host and native operations.
The Dock effect uses DOM geometry and browser compositor APIs directly. A Rust bridge
would still require a browser adapter for both.

Keep v1 paths in `scripts/ux-parity.mjs` for comparison with old worktrees. The MCP
navigator and skills reader handle files from other projects, including TSX. Update
tests use synthetic filenames to cover older checkouts. The comments in `proxy.ts`
and `lib/models/defaults.ts` now describe current behavior.
