# ChatGPT MCP App UI

MSO exposes three product presentation resources plus one deliberately minimal Native UI diagnostic probe. Ordinary data tools and workflow startup stay
headless; clients without MCP Apps keep structured/text results. The model fetches data first, then
chooses List, Block or Page as a separate render step. The probe exists only to distinguish server-side resource binding from ChatGPT host mounting and contains no product routing or interaction logic.

| Surface | Entry tool | Resource | Purpose |
| --- | --- | --- | --- |
| List | `render_mso_list` | `ui://mso/list-v4.html` | Searchable compact collections and item actions |
| Block | `render_mso_block` | `ui://mso/block-v6.html` | Validation, actions, bounded CRUD input/output |
| Page | `render_mso_page`, `integration_setup_open` | `ui://mso/page-v20.html` | Native workspaces, session assets and reviewed project previews |
| Native probe | `mso_native_ui_probe` | `ui://mso/native-probe-v2.html` | Static diagnostic text only; no bridge, iframe, fetch, router or external dependency |

## Layout and identity

Page fills the host's declared `containerDimensions.height`, or the full
`containerDimensions.maxHeight` allowance. Legacy `window.openai.maxHeight` is the
fallback, followed by a 680 px working area when no constraint is supplied. The former
48% cap is removed. Height never derives from the current iframe viewport, preventing
resize feedback. One Page body owns scrolling; fullscreen uses the actual viewport.

Page reports measured dimensions through `ui/notifications/size-changed` after the
MCP Apps handshake. Legacy hosts can use `notifyIntrinsicHeight`. The host controls
the enclosing frame and may impose a smaller fixed height. Fullscreen/PiP require an
explicit click and are hidden when the host declares them unsupported.

Standard host context controls theme, display mode, dimensions and safe-area insets.
Standard `styles.variables` supplies host colors, type, font family and corners; removing an override restores the shared defaults. Legacy OpenAI globals and the browser color-scheme remain compatible fallbacks. Layout responds to the container, including a 320 × 200 viewport; Integrations uses a collapsible provider drawer at widths up to 45rem. Credential fields and their actions reflow based on the width of each connection card.
The compact header, readable controls, flat navigation and shared integration styles
follow the existing MSO workbench. List, Block, Page and native Integrations embed the existing
`public/icon.svg` mark without an image request; the shell uses that same public asset.
Presentation colors, fonts, type scale, spacing, control size, focus, radii and scroll tokens remain in `lib/presentation/widget-tokens.ts`.

## Choosing a view

Answer a single factual question in text. Choose List for a comparison of
already fetched items, Block for a decision or non-secret input, and Page
for multi-step work. The user chooses fullscreen. Confirm the real tool
result even when a client does not mount any UI.

List and Block take the initial theme and later changes from MCP Apps.
An unrelated update such as a locale change leaves the theme and draft
intact. Clearing the theme restores the OpenAI or system fallback. Both
widgets report their size, keep two actions visible per group, and put
additional choices under More actions. Only one visible action gets primary
emphasis. No message is retried automatically. When delivery is uncertain,
check chat before starting a new interaction.

## List behavior

Hosts that bind a presentation resource can pass direct results or the matching grouped `mso_ui` render result. A grouped action alone does not guarantee that a host mounts a widget. Use the resource-bound tools in the table for native display. When a host cannot display the UI, summarize the result and next step in text. Keep credentials in private setup.

List is a pure presentation tool. The model first calls a normal list/search/read tool, reasons over the returned structured data, and then passes only the selected bounded items to `render_mso_list`. It accepts at most 40 items, four metadata pairs per item, two item actions and three collection actions. `layout` is `list` or `grid`; optional local search filters only the already-rendered items and makes no network request. Icons are semantic tokens, not arbitrary image URLs.

List actions behave like Block actions: a click sends a bounded follow-up message to ChatGPT with the item id/title and requested continuation. The widget never names or directly calls an MSO mutation tool, so OAuth scope, confirmations, concurrency guards, audit and workflow ownership remain authoritative.

## Block behavior

Block accepts bounded structured fields, checks, scalar outputs and up to eight actions;
it never accepts raw HTML or an arbitrary tool name. A click sends a bounded follow-up
message containing the selected action and field values. The agent then uses ordinary
scoped tools. Server authorization, validation, rate limits and audit remain authoritative.
Drafts stay in the current document. Widget state does not persist field
values or filter text. Use private setup for credentials. Block refuses
common credential field names as an extra precaution. Free text is still
sent to chat on submission and should never contain secrets. Block has no
network or frame allowlist.

In private setup, a clipboard refusal masks the draft and offers to open
Integrations in MSO when the host supports it. The link carries no draft,
grant or provider credentials. Cancelling or tearing down the Page removes
the private form. An interrupted save can have reached the server, so
verify the connection before retrying.

## Page routes and trust

| Route | Context / behavior |
| --- | --- |
| `/` | Workspace navigation |
| `/integrations` | Shared connection manager, Add MCP and private credential forms |
| `/monitor` | Bounded server status through `vps_status` |
| `/project` | Explicit project context; `project_get` |
| `/diff` | Explicit project and optional SHA; `project_diff` |
| `/sessions` | Latest 50 safe saved conversation summaries belonging to the authenticated MCP client |
| `/assets` | Paginated private session assets and bounded image/JSON previews through existing artifact tools |
| `/browser` | Open the MSO remote browser |
| `/apps/<reviewed-id>` | Reviewed sandboxed iframe preview, or explicit remote-browser handoff |

Page mounts a nested frame only for an owner-reviewed registry row with `renderer:"iframe"`. It accepts neither arbitrary HTML nor external URLs from the model. The bounded owner registry (`~/.mso/surface-apps.json`, or the explicit
`MSO_SURFACE_APPS_JSON` override) supplies app identity, HTTPS origin and approved path.
Public source defaults to an empty app catalog. Resource reads rebuild this safe catalog;
the browser rechecks app identity, origin and path before mounting or opening it. Resource HTML and frame CSP are built from the same snapshot. Optional `project` identifies the reviewed project; a conflicting context fails explicitly. Sandbox tokens come only from that snapshot, default to `allow-scripts`, and exclude top navigation. The cockpit/widget origin is always remote-only. Preview failure exposes Open preview / MSO Browser without stripping frame headers or passing MSO credentials.

Native integration forms and tools use the same capability/connection contracts as the
browser. Credentials travel directly to MSO using private, expiring setup authorization,
never through chat or ordinary tool arguments. Public guides remain readable without
write access. Project MCP and automation contracts are in [automation flows](../AUTOMATION-FLOWS.md).

Page v19 pairs each setup with private metadata using an independent, public
`formId`. This identifier grants no access. The one-use authorization remains
in private metadata. A missing or mismatched pair cannot mount editable fields.
Late matching metadata can complete the form without reusing an earlier session.
Hosts that still request the v17 resource receive the current implementation.

User-installed HTML apps cannot grant themselves Page trust. The authenticated cockpit
retains its framing protections; external sites keep their own authentication boundaries.

## Bridge, metadata and compatibility

The MCP transport advertises the standard `io.modelcontextprotocol/ui` extension with
`mimeTypes: ["text/html;profile=mcp-app"]` in both legacy `initialize` and modern
`server/discover`. A native host must advertise the matching extension/MIME in its
client capabilities for MCP Apps presentation to be negotiated. Without that bilateral
capability, MSO remains usable as a normal structured/text MCP server instead of
assuming that a `ui.resourceUri` descriptor alone proves host support.

For host-boundary debugging, the owner-private MCP activity stream records
`protocol.initialize` / `protocol.discover` with `client-ui=true|false` plus
`resources.list` / `resources.read` URI, MIME, result state and duration. It never
records the resource HTML itself. This makes a missing host resource fetch observable
without exposing widget bytes, OAuth material or tool arguments.

Page initializes MCP Apps protocol `2026-01-26`, then sends
`ui/notifications/initialized`. Only parent-source messages are accepted. Tool result
notifications and legacy wrapped `window.openai.toolOutput` use the same route validator.
Unchanged outputs do not remount views; teardown clears active forms and observers.

List, Block and Page use the standards-first MCP Apps bridge (ui/initialize, tool-result notifications and ui/message/tools/call where applicable). Their render tools keep _meta.ui.resourceUri as the canonical MCP Apps binding and also mirror it into the compatibility _meta["ui/resourceUri"] key used by the official ext-apps registration helper. resources/list preserves each canonical resource's _meta.ui listing metadata instead of stripping it, so hosts can index the same UI contract before resources/read. Block additionally retains its existing ChatGPT openai/outputTemplate compatibility binding; the other surfaces do not. The Native UI probe remains dependency-free static HTML, but now uses the same descriptor compatibility normalization as the product surfaces. Every ChatGPT tool has an output schema;
exact tools, counts and scopes are generated in [the catalog](../generated/MCP-CATALOG.md).

Resource CSP is explicit: Block allows no nested frames; Page includes only exact reviewed iframe origins and permits its MSO origin for private setup requests. OpenAI requires stricter review for `frameDomains`; this is an official review boundary, not a blanket iframe ban. `OS_MCP_UI_ORIGIN` controls the widget origin, otherwise
the configured public origin derives it. Legacy redirect metadata supports Open in MSO.

The three product resources and the isolated Native UI diagnostic probe are listed. Immediately previous canonical URIs remain read aliases after a cache-busting release (list-v3, block-v5, page-v18, native-probe-v1), together with the older compatibility aliases. Only the newest canonical URIs are advertised by resources/list. `workflow_status` and `render_mso_surface` remain app-only compatibility tools. `workflow_start` has no UI binding.

## Verification and deployment

Run the following checks with synthetic data after refreshing the connector.

| Request or event | Expected outcome |
| --- | --- |
| Ask what a provider is | Answer in text without opening a private tool |
| Compare saved connections | Present a filtered List of the fetched metadata |
| Verify a repository | State what was read without inferring write scope or authentication method |
| Change a key | Open private setup and never request the value in chat |
| Cancel or lose connectivity | Clear cancelled drafts and check the result before repeating a write |

The browser fixture in `scripts/e2e/mcp-widget-host.mjs` exercises the three
resources in cross-origin frames under a clipboard restriction. It runs as
part of `node scripts/e2e/mcp-page.mjs`.

Run `node scripts/e2e/mcp-page.mjs` for a small initial host frame, standard-versus-legacy
height precedence, fixed/flexible resize, light/dark theme, 280–1280 px widths and 320 × 200 layouts, logo,
Add MCP, native sessions/assets/monitor, host design tokens, interactive sandboxed demos, WCAG checks and fullscreen. The release gate runs this browser contract automatically.
`node scripts/e2e/integrations.mjs` adds shared manager user CRUD, keyboard selection,
provider search and 320–1920 px reflow. Production release journeys verify authorization,
real server handlers and provider revocation using synthetic stores.

After shipping, compare live discovery/version/hash against lib/mcp/toolset.ts and the generated catalog, verify the three product resource URIs plus ui://mso/native-probe-v2.html, call mso_native_ui_probe from a directly selected registered app context, render a List, and reopen the Page. Also inspect the browser network request to /backend-api/ecosystem/widget: success requires that ChatGPT resolves the current template_pointer instead of returning 404. Hosts cache tool and resource descriptors, so a development-app Scan Tools/Refresh and a new conversation are required after a canonical URI/toolset change. The server cannot replace an already mounted document in an old conversation.

Official references:
- [MCP Apps host dimensions](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostContext.html)
- [MCP Apps specification](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx)
- [OpenAI plugin reference](https://developers.openai.com/plugins/reference)


## Per-installation registered app binding

Native MSO UI must be invoked through the registered ChatGPT MCP App rather than a nested function wrapper. Each MSO installation therefore keeps its registered OpenAI App ID in the owner-private **OpenAI / ChatGPT App** Integrations connection. The public source repository does not contain the maintainer's App ID.

Users get their own ID by enabling ChatGPT developer mode, registering their MSO remote MCP endpoint, completing tool scan/OAuth, and copying the App ID from app details (or the equivalent `plugin_asdk_app_...` technical ID from the browser URL). The private staging command writes canonical `asdk_app_...` only into the owner-private package. Version IDs are version-scoped metadata; MSO intentionally does not store or use them.

### Private setup on the hybrid host

Serve the widget on its configured HTTPS sibling origin. The browser sends
a credential-free preflight to the public MSO origin before the JSON POST.
The Rust host checks the sibling origin against Bun and forwards only the
setup CORS response headers for this route. A preflight should return 204
with the exact widget origin. If a host uses a different site, open
Integrations directly in the browser. Never forward a session cookie or
store a bearer in the app configuration to resolve a preflight failure.
