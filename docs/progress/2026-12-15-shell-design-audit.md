# Shell and feature review • 15 December 2026

## Evidence and boundaries

The starting point is d4f61741, three annotated production images and the demo inventory from the launcher registry. Some previous captures switched to the automatic shell after opening Shell Settings. Treat their filenames as untrusted. Verify the active profile again after every app has settled. This is a product review, not an operating system compatibility certification.

- [Microsoft Support, updated 26 November 2026](https://support.microsoft.com/en-us/windows/experience/personalization/customize-the-taskbar-in-windows) and [Windows app design, October 2026](https://learn.microsoft.com/en-us/windows/apps/design/) separate the centered Start and app group from the system tray. The illustration itself shows a 2025 clock.
- [Apple Design updates through November 2026](https://developer.apple.com/design/whats-new/) and [Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars) inform the distinction between navigational chrome and working content.
- [Android adaptive layouts, updated 9 December 2026](https://developer.android.com/develop/ui/compose/layouts/adaptive/canonical-layouts) describe list and detail panes that collapse into a navigation stack.
- [Inspicado Settings](https://inspicado.com/flows/settings), [ChatGPT](https://inspicado.com/apps/6448311069/chatgpt) and [Drive](https://inspicado.com/apps/507874739/google-drive) inform grouped settings, contextual actions, search and keeping the composer reachable. These are public mobile flows. Their capture dates and desktop OS versions are unverified. The private connector was unavailable. Four Google Images searches restricted to 2026 returned no viewable thumbnails.
- [manef-diagram at 5de9b25](https://github.com/official-manef/manef-diagram/tree/5de9b25) provides a reference for camera transforms, drag thresholds and fitting graph bounds.

## Rules before implementation

The registry owns launcher identities and pinned order. The window owns the app title, navigation chrome and safe area. Shell variables own spacing, controls, focus, type scale and selection. The feature owns verbs, data, validation, loading, permission checks and recovery. Use available pane width to decide how much detail fits. Disclose secondary actions without losing functionality. Restore the initiating focus after dismissing a dialog.

| Shell | Navigation and content |
| --- | --- |
| macOS | Keep running app indicators and compact window previews separate. Trash ends the Dock. Use source lists, compact toolbars and local sheets. |
| Windows | Center Start, search and grouped apps. Reserve the right edge for status. Use restrained corners, an Explorer command bar and aligned details. |
| iOS | Use grouped lists, drill-in navigation, safe areas and 44px control targets. |
| Android | Use top app bars, 48px targets, clear selected state and back navigation at compact widths. |
| Dashboard | Use a stable rail, explicit commands, aligned data and a responsive detail pane. |

## Audit and sequence

| Priority | Area | Finding and acceptance check |
| --- | --- | --- |
| 1 | Shell Settings, desktop and phones | Opening preferences can reset the active profile. Keep it stable across navigation. Six minimized windows must remain individually restorable without text chips or tray overlap. |
| 1 | Files | Full-width creation shifts the list, repeats the current location and crowds metadata. Keep list geometry fixed through open, error, cancel and success. Preserve path, filter, view and copy under resizing. |
| 1 | Devices | A long list repeats destructive controls and raw timestamps. Make devices searchable, elevate pending requests, identify the current device and scope access changes to a single record. |
| 2 | Workflows, Organization, Memory, Task Manager and Task Scheduler | Fit shrinks labels or enlarges a single node. Titles break and forms bury the list. Preserve manual positions, zoom around intent and test compact navigation. |
| 2 | Settings, Store, Extensions, Integrations and Channels | Featured entries, repeated search and Add controls compete with results. Keep one action per intent, clear filters and wait for mutation results. |
| 2 | Assistant, Editor, Terminal, Media, Pickers, Image Editor, Media Studio and Reel Editor | Repeated actions, squeezed paths and offscreen playback hide the working area. Keep a usable composer, canvas or timeline and contextual tools. |
| 2 | Apps, Processes, Services, Packages, Explorer, Docs and Infra | Filters wrap awkwardly and the selected record can disappear. Keep sort semantics, selected context and first results visible. |
| 2 | Agent Vault, Agent Groups and Create App | Hidden selection, destructive actions and ambiguous setup state risk acting on the wrong record. Check selection changes, confirmation and keyboard flow. |
| 2 | n8n, T3, Bot Desktops and Camoufox | Avoid inert fields and misleading session calls to action. Explain readiness and the next available action. |
| 2 | Inspector and Clipboard | Check narrow navigation, selection visibility, wrapping and primary action hierarchy with the shared shell. |

## Acceptance plan

Run type and contract checks and production browser tests. Revisit each registry entry on all five profiles. Check rendered shell identity, usable bounds, runtime errors, text and control geometry, plus visual review. Exercise populated, empty and failure states separately from demo screenshots. Keep live host data out of fixtures. Record limitations alongside results.
