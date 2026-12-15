# MSO workspace walkthrough · 15 December 2026

**Scope** · 37 launcher apps × five shell profiles. Each row identifies the entry point, central task and recovery path. “Changed” marks a change in that feature or its shared controls. “Retained” means the existing flow was reviewed. The last column records limits as well as exits. See [test and download evidence](2026-12-15-adoption-and-assurance.md).

1. Start from the production build of v0.3.0 and repeat with the workspace changes. Use the offline demo and block non-local requests.
2. Enumerate [launcher entries](../../frontend/svelte/src/lib/shell/shell-registry.ts), force the shell profile, open each route and wait for the feature. Capture at 1366 × 850 on macOS, Windows and Dashboard, and 390 × 844 on iOS and Android. Use dark mode on Windows and Android. The demo toolbar shows its simulated viewport preset independently of the actual browser width.
3. Check the first screen, page and window body widths and uncaught errors. Compare the main action and the recovery path. A capture covers the initial state, not every possible action, role or data set. The screenshots are Chromium emulation with synthetic data. No external login or physical phone is implied.

### Repeat the screenshot pass

From the checkout root, build the workspace, then run the [review script](../../frontend/svelte/tests/workspace-review.mjs) with Chromium available to Playwright.

```sh
bun run svelte:build
cd frontend/svelte
node --experimental-strip-types tests/workspace-review.mjs
```

The script starts a temporary loopback preview without an API proxy. It prints the temporary directory containing one JPEG per app and shell plus `review.json`. It checks for a visible app body, uncaught page exceptions and horizontal overflow in the page or window body. Inspect nested tables, menus and editing states by hand. A deliberate scroll area inside a feature is independent of these width checks.

## Platform decisions

| Profile | Guidance | Applied rule |
|---|---|---|
| macOS | [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos) and [sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars) | Keep the sidebar available for repeated navigation, use segmented selection and keep toolbars compact. |
| iOS | [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/designing-for-ios) and [materials](https://developer.apple.com/design/human-interface-guidelines/materials) | Use one focused pane, Back and reachable actions. Reserve translucent layers for navigation and preserve legibility in content. Test 44 px controls in the shared toolbar. |
| Windows | [Fluent NavigationView](https://learn.microsoft.com/en-us/windows/apps/design/controls/navigationview) and [command bars](https://learn.microsoft.com/en-us/windows/apps/design/controls/command-bar) | Keep the parent visible on selection. Provide a leading app icon, underlined filter selection and visible primary commands. |
| Android | [Material adaptive layouts](https://developer.android.com/develop/ui/compose/layouts/adaptive/canonical-layouts) | Use list and detail on narrow screens, rounded selected chips and a supporting pane when space permits. Test 48 px controls in the shared toolbar. |
| Dashboard | [MSO shell](../../frontend/svelte/src/lib/shell/DashboardShell.svelte) | Opening an app used to leave it below the widgets. The app now takes the work area. Overview minimizes it and Restore returns to its state. |

Desktop widget preferences now load before the shortcut grid is measured, so adding a column cannot shift a drag target during startup. The same Svelte components serve all profiles. Use the window container width for controls and OS-specific styling for selection and navigation. Keep permission checks in the server. These are web adaptations of platform guidance.

## Visual examples

| Before · v0.3.0 | After workspace changes |
|---|---|
| ![Alfa on iOS with the input below six suggestions](../media/audit/alfa-before.webp) | ![Alfa on iOS with an editable composer and compact shortcuts](../media/audit/alfa-after.webp) |
| ![Workflows on iOS with a clipped graph](../media/audit/graph-before.webp) | ![Workflows on iOS with both nodes in view](../media/audit/graph-after.webp) |

## Section annotations

The reference column links to public [Inspicado](https://inspicado.com/flows) screens and flow categories, or to Microsoft command guidance. The authenticated MCP endpoint required sign-in (HTTP 401). These are design analogies. A flow index helps classify an interaction and does not establish that the reference app implements an MSO host operation. No third-party screenshots are included.

### Core workspace

| App and reference | Navigation | Main task | Feedback, recovery and limits |
|---|---|---|---|
| **1. Alfa Assistant** · [ChatGPT](https://inspicado.com/apps/6448311069/chatgpt) · Changed | Duplicate toolbars and six prompts pushed typing below the first phone screen. History and tools now open separately. | One composer holds the model, tools and send or stop controls. A suggestion fills an editable draft. Each chat keeps its draft in memory. | User messages sit in bubbles. Replies stay unboxed and offer copy feedback. Check streamed replies and keyboard resizing on a real phone. |
| **2. Files** · [Drive](https://inspicado.com/apps/507874739/google-drive) · Changed | Folders were mixed with files during navigation. Search and type now work together in the current folder. | Use list or icon view, select entries and open the action menu on a phone. Selection checks reuse a set. | Changing folders clears the old filter. Test real transfers and access errors with a disposable host. |
| **3. Code Editor** · [Goodnotes](https://inspicado.com/apps/1444383602/goodnotes) · Changed | Editing controls crowded the empty file picker. Open a path or choose a file first. | The explorer collapses after mobile selection. Editing commands appear with a buffer. | Keep the active file visible on return. Test real save conflicts separately. |
| **4. Docs** · [Goodnotes](https://inspicado.com/apps/1444383602/goodnotes) · Retained | Search titles and choose a document from the index. | Keep the reading pane clear of editing tools. Release notes and reference material are separate entries. | Refresh the index if content changes. Check long tables with production documents. |
| **5. Workflows** · [CapCut](https://inspicado.com/apps/1500855883/capcut) · Changed | A graph fitted for the screen could miss its smaller window. Choose a graph from the library. | Fit and zoom use the panel dimensions and preserve the graph center. Keep inspection separate from execution. | Switching graphs warns about dirty work. Validate run results on an isolated workflow. |
| **6. Explorer** · [Drive](https://inspicado.com/apps/507874739/google-drive) · Changed | An empty search could look like an empty resource inventory. Start with resource type and search. | Review matching host resources in the owner view. | Clear filters restores the list and search focus. Test live indexing permissions separately. |

### Scheduling and collaboration

| App and reference | Navigation | Main task | Feedback, recovery and limits |
|---|---|---|---|
| **7. Task Scheduler** · [Settings](https://inspicado.com/flows/settings) · Changed | Choose a schedule or begin with a name and time. | Review cadence, time zone and target before enabling the job. | Check the summary before activation. No recurring jobs were started. |
| **8. Task Manager** · [Activity](https://inspicado.com/flows/activity) · Changed | Separate workflow runs from the local inbox. A blank result now has a way back. | Clear run filters and select a run to inspect steps. Focus follows the detail view. | Old details must not describe a newly selected run. A real worker was outside this check. |
| **9. n8n** · [Command bar](https://learn.microsoft.com/en-us/windows/apps/design/controls/command-bar) · Changed | Running and healthy did not imply a reachable dashboard. Status and reachability stay distinct. | Open Managed Apps from the fallback when the editor is unavailable. The frame omits referrer data. | Return and refresh status after setup. Test the editor only with a configured host. |
| **10. T3 Code** · [Canva](https://inspicado.com/apps/897446215/canva) · Retained | Explain the existing T3 account and pairing requirement before opening the workspace. | Choose embedded or external access. MSO never substitutes a session for T3 sign-in. | Check authentication and return on a paired environment. No live pairing was used. |
| **11. Organization** · [Drive](https://inspicado.com/apps/507874739/google-drive) · Changed | Start with the chart or list. Search can hide all units and seats. | Review the selected unit and seat before changing hierarchy. | Clear filters recovers the structure. Real organization edits remain untested. |
| **12. Extensions** · [Product](https://inspicado.com/flows/product-detail) · Changed | Choose a category before searching installed items or the market. | Keep installed extensions separate from available capabilities. | Recover from no matches in place. No external installation was performed. |

### Media and runtimes

| App and reference | Navigation | Main task | Feedback, recovery and limits |
|---|---|---|---|
| **13. Media Viewer** · [Photos](https://inspicado.com/apps/962194608/google-photos) · Changed | A path-only viewer made discovery hard. Open the folder browser or paste a path. | Pick an item and move through adjacent files in the filmstrip. | The path follows selection. Verify uncommon codecs on target devices. |
| **14. Pickers** · [Photos](https://inspicado.com/apps/962194608/google-photos) · Changed | Choose an icon or image before narrowing the collection. | Category changes keep the selection consistent with visible choices. | Recover from a search with no results. Validate custom asset imports separately. |
| **15. Image Editor** · [Canva](https://inspicado.com/apps/897446215/canva) · Changed | Opening an image or creating a canvas comes first. | On phones the canvas precedes detailed options. Zoom can be selected directly. | Check framing before export. Test large files on the target device. |
| **16. Media Studio** · [Photos](https://inspicado.com/apps/962194608/google-photos) · Changed | Zero totals and filters obscured the first import. Start with the host browser. | Show controls when there are assets. Selection follows the visible set. | Ignore stale browser requests. Host writes were excluded. |
| **17. Reel Editor** · [CapCut](https://inspicado.com/apps/1500855883/capcut) · Changed | Project and export controls competed with the phone preview. | Use the compact project controls and scrub the timeline to select a clip. | The active clip follows the playhead. Verify exported media independently. |
| **18. Camoufox Browser** · [Command bar](https://learn.microsoft.com/en-us/windows/apps/design/controls/command-bar) · Changed | Check host browser state before opening a viewer. | Keep host logins on the host. Embedded browsing now omits the referring URL. | Use refresh or reopen the external viewer. A live browser session was not started. |
| **19. Bot Desktops** · [Activity](https://inspicado.com/flows/activity) · Changed | Read running and total counts before filtering. Distinguish an empty host from no matches. | Inspect a desktop and choose a refresh interval deliberately. | Clear filters restores the inventory. No live desktop was controlled. |
| **20. Processes** · [Activity](https://inspicado.com/flows/activity) · Changed | Search can hide the process table. Keep refresh beside the query. | Inspect process identity and resource use. The Linux handler keeps a bounded shortlist while scanning. | Clear filters restores keyboard focus. Compare the shortlist against a full sort on synthetic rows. |

### Host and preferences

| App and reference | Navigation | Main task | Feedback, recovery and limits |
|---|---|---|---|
| **21. Services** · [Activity](https://inspicado.com/flows/activity) · Changed | Service status and text search can intersect to hide every result. | The selected state stays visible in platform-specific controls. | Clear both filters together. No service restart was requested. |
| **22. Packages** · [Product](https://inspicado.com/flows/product-detail) · Changed | Separate the local package cache from a software installer. | Use grouped filter buttons with a visible pressed state and review cached entries. | Reset an empty query. The view remains read-only. |
| **23. Managed Apps** · [Product](https://inspicado.com/flows/product-detail) · Changed | Installed, available and running counts describe distinct states. Unchecked tunnels are separate. | Use one group of state filters with search. The demo supplies structured discovery and tunnel data. | Clear the search and state together. Real tunnels and app installs were excluded. |
| **24. Settings** · [Settings](https://inspicado.com/flows/settings) · Changed | Category-only search missed controls such as dock. Search now includes control names. | Press Enter to open the first matching section. Windows maps results to the right parent. | Return to the parent without losing the selected section. Provider secrets were excluded. |
| **25. Shell Settings** · [Settings](https://inspicado.com/flows/settings) · Retained | Separate desktop and mobile choices at the existing breakpoint. | Preview the shell, appearance and wallpaper in the current workspace. | Check persistence across devices independently. This review uses local browser preferences. |
| **26. Clipboard** · [Evernote](https://inspicado.com/apps/281796108/evernote) · Changed | The input warns about sensitive content. Oversize snippets are rejected intact. | Add and filter up to 20 session snippets. Copy only on request. | Clear all now requires confirmation. Signing out or changing devices clears the shared history. |
| **27. Inspector** · [Activity](https://inspicado.com/flows/activity) · Changed | Read the runtime and API origin before diagnosing a window. | The narrow table hid window status off the right edge. Phones now pair the status with each title and keep ID and stacking order below. | Refresh the bridge to check changes. A native desktop bridge was outside the demo. |
| **28. Agent Vault** · [Goodnotes](https://inspicado.com/apps/1444383602/goodnotes) · Changed | Choose the repository snapshot before filtering notes. | Inspect the note tree in context. A filtered tree can be empty even with a nonempty snapshot. | Reset filters without leaving the snapshot. Only synthetic notes were inspected. |

### Agents and access

| App and reference | Navigation | Main task | Feedback, recovery and limits |
|---|---|---|---|
| **29. Agent Groups** · [Drive](https://inspicado.com/apps/507874739/google-drive) · Changed | Review the current revision, then filter groups. | Select a group to inspect members and enabled state. | Clear filters in place. Test concurrent edits with an isolated group. |
| **30. Create App** · [Canva](https://inspicado.com/apps/897446215/canva) · Retained | Check registration permissions and the preview-only message before starting. | Draft the name and route and inspect the generated preview. | Registration is deployment-dependent. No app was installed. |
| **31. Memory Graph** · [Goodnotes](https://inspicado.com/apps/1444383602/goodnotes) · Retained | Choose the graph layout and search for a note or memory. | Use graph context and node details together. Expand the narrow view when necessary. | Return to the graph after inspection. A large private vault was outside this review. |
| **32. App Store** · [Product](https://inspicado.com/flows/product-detail) · Changed | Start at the catalog and distinguish connected items from available apps. | Filter the collection and inspect an app before adding it. | Clear filters in place. No third-party installation or grant was made. |
| **33. Infrastructure** · [Activity](https://inspicado.com/flows/activity) · Changed | Review configured provider counts before searching. | Choose a provider and inspect configuration before running diagnostics. | Reset an empty search. Live provider checks were excluded. |
| **34. Integrations** · [Drive](https://inspicado.com/apps/507874739/google-drive) · Changed | Account counts used to imply that incomplete connections were healthy. Search by provider, account and status. | Inspect the provider, finish setup and then review MCP commands. Connection status and review states stay distinct. | Return to the filtered directory on mobile. External grants and real tool calls were excluded. |
| **35. Channels** · [Inbox](https://inspicado.com/flows/inbox) · Changed | Search by workflow or status and choose the channel. | Inbound webhooks, connectivity checks and sending are separate actions. Pending work blocks duplicate submissions. | Back out of a test message without sending. No real message was sent. |
| **36. Terminal** · [Command bar](https://learn.microsoft.com/en-us/windows/apps/design/controls/command-bar) · Changed | Check the host and read-only demo label before working. | Use the session tabs to separate commands. The offline fixture now explains read-only access in place of an unusable keyboard prompt. | Closing a tab is distinct from signing out. No real commands were run in this walkthrough. |
| **37. Devices** · [Settings](https://inspicado.com/flows/settings) · Changed | Pending and approved devices explain role impact. New approvals default to viewer. | Changing the selection used to update access immediately. Review the permission text, then confirm or cancel. | Revocation remains a separate confirmation. The active device cannot change its own role. |

## Shared surfaces outside the launcher

| Surface | Entry and action | Recovery or limit |
|---|---|---|
| Sign-in and Monitor | Verify the session first. Show the workspace while the shared stats request is pending. | Revocation invalidates access. Test with an unreachable stats endpoint separately from a signed-out session. |
| Launcher and palette | Search by app title or invoke the command palette. Keep role restrictions when opening a deep link. | Escape dismisses transient UI. Failed desktop imports offer Retry. |
| Control Center | Choose a theme using pointer or keyboard. | The active radio follows focus and remains identifiable in dark mode. |
| Shortcuts | Open the shortcut guide and review commands in context. | Check dismissal and focus with assistive technology on the target OS. |
| Force Quit | Review the target window before closing. | Closing an unsaved app can discard work. The workflow switch guard does not cover every forced exit. |
| Lock and sign-out | Lock hides the workspace. End the session explicitly to leave the device. | Keep lock separate from logout. Ending a session or detecting a change of device or role clears windows, notifications and clipboard history. |

## Open verification

- Test phone keyboards, screen readers, zoom, safe areas, large data sets and offline recovery on physical targets. The sampled contrast checks do not certify WCAG conformance.
- Use a disposable authorized environment for actual grants, provider streaming, file changes, worker execution and device enrollment. Do not infer success from demo badges.
- Review authenticated Inspicado sequences when access is available. Recheck the implementation against those sequences before claiming complete catalog coverage.
