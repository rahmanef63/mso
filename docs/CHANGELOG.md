# Changelog

**Generated — do not edit.** `node scripts/gen-changelog.mjs`, run by `bun run ship`.
Newest first. `docs/PROGRESS.md` is the source of truth for *why* a change was made;
this is the *what*, and it is what Settings → Account → About shows as “What's new”.

## 2026-12-22

**Added**

- `http` answer byte ranges for static media

**Fixed**

- `gate` run the full gate when the changed files cannot be determined
- `pwa` keep raster icons in public with the other shared assets
- `pwa` ship raster install and touch icons
- `http` drop stale encoding headers from proxied app responses
- `security` redact url passwords that have no user name
- `memory-graph` bound link scanning and unresolved nodes
- `skills` read folded and CRLF skill descriptions
- `server` stop cutting off slow uploads and in-flight requests
- `features` refuse packages the server would ignore and keep the installed version
- `files` list a symlink to a file as a file
- `temp-share` survive an unreadable store when a link expires
- `host-fs` let slow clients finish a large archive download
- `shell` keep feature content clear of window edges across five shells
- `shell` remove the extra window inset and add Change OS to right-click
- `update` restart a replaced Rust shell after verified updates with owner opt-in
- `assistant` adapt the Manef chat layout and handle missing Alfa reads

**Changed**

- `a2a` keep the agent card module within its size limit
- `host-fs` keep fs.ts within the file size ratchet
- `infra` keep the stored connection selector out of import cycles

**Tests**

- `auth` list the rfc 9728 metadata path as public
- keep the suite out of the operator's real home and OS_* settings
- `exec` do not mistake an unreaped zombie for a live process
- `terminal` keep the parallel-open check inside the size ratchet
- `update` recheck the release at restart and retain an explicit remote check

**Docs**

- `progress` record the whole-repository audit

## 2026-12-21

**Added**

- `integrations` demo logins, Google consent and deep links in Svelte
- `integrations` owner settings, folder routing and variables in Svelte
- `integrations` manage named connections from the Svelte view
- `rust` move the integrations catalog out of compressed TypeScript
- `rust` add a Dokploy client that is safe to retry
- `rust` start the Rust server port with step 0

**Fixed**

- `prefs` refuse to overwrite a damaged preferences file
- `projects` do not block on a named pipe in candidate seeds
- `upload` bound multipart framing separately from file bytes
- `a2a` reject loopback interfaces advertised by public agent cards
- `a2a` keep the task store usable and detached runs from crashing the server
- `infra` drop cached composio sessions with their credential
- `infra` return demo login refusal codes to the workspace
- `channels` stop one source from exhausting the shared webhook budget
- `exec` refuse a recursive delete of root in every common spelling
- `projects` route candidate search through the shared role gate
- `channels` authenticate telegram agent group webhooks
- `infra` revoke the canonical url key after a malformed create reply
- `infra` record rejected composio and linear keys as invalid
- `infra` validate dokploy domain port and tls before writing
- `projects` never resolve an unknown hint to a non-latin project name
- `security` strip more credential names from child processes
- `packages` report zypper package names instead of repositories
- `monitor` correct cpu, network and disk readings on docker and kvm hosts
- `infra` label convex rows by method in the project view
- `host-fs` bound glob matching and tree walks
- `infra` run convex operations on rows kept under the retired key
- `infra` keep provider list and removal errors typed
- `audit` record the device behind host mutations and explain refusals
- `mcp` apply the kill switch to every method and serve path metadata
- `oauth` report unsupported response types and a full client list on consent
- `auth` answer 400 instead of 500 to malformed owner requests
- `projects` stop project children from crashing or outliving the server
- `cli` show desktop status on hosts without the column tool
- `artcraft` do not report a killed job as unreaped when only zombies remain
- `terminal` hold the eight-shell cap for parallel opens
- `exec` enforce job limits, reap survivors and close job stdin
- `infra` guard provider writes and removals like connection delete
- `terminal` release the shell when its stream ends during replay
- `infra` export every built-in connection method
- `mcp` close dns rebinding gap in the loopback origin check
- `mcp` revoke pending authorization codes with revoke all
- `host-fs` refuse to edit files that are not valid utf-8
- `auth` refuse a wrongly shaped device store instead of emptying it
- `mcp` keep the credential store writable under normal use
- `security` apply the ipv4 policy to nat64 and 6to4 addresses
- `security` keep a 204 or malformed reply from crashing the server
- `host-fs` keep file permissions and owner when content is replaced
- `config` stop credential loss on damaged or concurrent config writes
- `terminal` start a new pty host after the old one is killed
- verify the demo folder on write and stabilize Rust loopback fixtures
- format Dokploy retries and clarify installer and scanner failures
- `mcp` publish the ChatGPT file upload bridge on mso_terminal
- `mcp` call V3 tools from the MCP Apps widget
- `frontend` keep the frame comment filter parseable for Semgrep
- `mcp` audit V3 actions with the legacy outcome of their raw result
- `mcp` return V3 tool names from workflow start orientation
- `install` pin the public installer to a tagged release
- `mcp` fail closed on an unset scope ceiling and stop trusting forwarded hosts for OAuth issuer

**Changed**

- `config` keep store types in a leaf module
- `shell` move the macOS dock popovers and system glyphs out
- `shell` move the macOS menu bar status items into components
- `shell` split the iOS Home Screen into focused components
- `frontend` one shared EmbeddedFrame for every iframe

**Tests**

- `forge` cover promotion and container isolation without a Docker daemon
- `gateway` judge a stopped process by state, not by signal 0
- `update` ignore git config injected through GIT_CONFIG_COUNT
- run owner and permission tests as an unprivileged account when root
- `auth` pin which routes answer below the owner role
- submit complete setup requests before early rejection
- `orca` run every scripts/**/*.test.mjs suite in bun run check

**Docs**

- `mcp` name V3 tools in official skills and integration pointers

**Chores**

- remove dead code and stale evidence docs
- `features` ratchet fixed radius and px font sizes in feature modules

**CI**

- keep every main verification and fail closed on an unreadable scope
- `dast` compare pass age by epoch so Semgrep can parse the gate
- `dast` scan only an online target and gate offline runs on a recent pass

**Other**

- `release` rustfmt mso-release and elide a needless lifetime

## 2026-12-20

**Added**

- `mcp` follow the host theme and protect private setup in AI widgets
- `mcp` resume sparse skill catalogs and rank trusted guides by intent
- `integrations` use eye and copy icons for private key inputs

**Fixed**

- `mcp` share browser fixtures and handle grouped UI results
- `integrations` verify the sibling widget origin through the hybrid host
- `integrations` pair private setup grants with their forms and recover expired submissions
- `integrations` preserve private setup through Rust and document Cloudflare MCP
- `skills` recognize bilingual word order and service failure variants

**Changed**

- `mcp` keep search helpers and access tests within module boundaries

**Tests**

- `integrations` keep the setup fixture fully parseable by Semgrep

## 2026-12-19

**Added**

- `integrations` restore Owner reveal and masked copy for saved credentials
- `mcp` narrow authorized discovery by name and share scoped HTTP reads

**Fixed**

- `update` pin private listener state before validation and reads
- `rust` preserve MCP routing headers through the shell proxy
- `svelte` type optional build stamps and the Git revision reader
- `build` keep commit metadata inputs explicit for the configuration contract
- `build` stamp Svelte archives and protect assets served by Rust
- `svelte` restore registered apps after sign-in and stabilize desktop startup
- `rust` forward the Svelte ArtCraft viewer routes and check proxy coverage
- `http` propagate disconnects through Bun routes and advertise allowed methods
- `jellykit` enlarge attribution link targets on touch devices

**Tests**

- `migration` detect framework regressions and measure the authenticated Svelte shell

**Docs**

- `migration` document the Svelte, Bun and optional Rust runtime boundaries

## 2026-12-17

**Added**

- `shell` add Jellykit category windows and 552 attributed tool links
- `artcraft` add local 20-CLI ArtCraft runtime and Universal Preview

**Fixed**

- `artcraft` run common image jobs in process and serve cached media previews
- `jellykit` register static resource limits and document test options
- `artcraft` remediate CodeQL SVG sanitization and O_NOFOLLOW TOCTOU alerts

**Tests**

- `artcraft` reconcile CLI route, env-example, and V3 action contracts

**Other**

- `artcraft` keep bin/mso.test.ts within ESLint max-lines limit

## 2026-12-16

**Added**

- `integrations` share provider navigation across browser surfaces
- `shell` connect desktop tools and precompress Svelte assets for the Rust host
- `rust-shell` serve compressed assets with revalidation and ranges
- `shell` restore live wallpaper and theme preset controls
- `shell` edit desktop widgets from a gallery
- `shell` add session notification center and connection status
- `shell` animate desktop windows into their Dock and taskbar targets
- `store` connect inventory, lifecycle receipts and extension management
- `integrations` add bounded Convex, GitHub and Vercel actions and private forms

**Fixed**

- `ci` catch a stale changelog before local PR builds
- `shell` close widgets on lock and verify negotiated Rust assets
- `shell` dismiss theme picker with Escape from search
- `installer` update semver to 7.8.6 for GHSA-rfgr-cjwv-66j6
- `workflows` scope semantic status colors to graph badges
- `workspace` keep compact controls readable and defer App Store dialogs
- `a11y` align window controls, keyboard navigation and graph targets across shells
- `shell` restore appearance, device controls and window-specific state
- `integrations` keep owner context and make narrow tool navigation accessible
- `workflows` keep graph focus, task receipts and monitoring state consistent
- `assistant` preserve session drafts, room routing and recovery state
- `studio` protect in-flight edits, previews, timeline playback and selection
- `runtime` recover Camoufox and dashboard sessions and isolate terminal tabs

**Faster**

- `ci` compile Svelte once in the static verification job
- `shell` load isolated demo fixtures only on the first demo request

**Changed**

- `rust-shell` bound directory reads with take and simplify template parsing
- `workflows` keep graph styles with the canvas stylesheet

**Tests**

- `integrations` follow mobile owner navigation
- `shell` require Svelte owners for seven desktop controls
- `shell` preserve history item types after reset assertion
- `integrations` isolate Convex dispatch from external network requests
- `integrations` specify the malformed multiline Convex fixture directly

**Docs**

- link desktop controls within the README line budget
- `shell` use the exact notification command in the desktop guide
- audit remaining TSX references and correct runtime comments

**Chores**

- `bundle` re-baseline entry ceiling for provider workspace batch

**Other**

- `shell` preview live readings in the widget gallery

## 2026-12-15

**Added**

- `ui` adapt 37 launchers and feature controls across five Svelte shells
- prepare MSO 0.3.0 preview with responsive shells and MCP walkthrough
- `mcp` consolidate 129 tools into 20 V3 public tools and improve HTTP protocol diagnostics
- `capabilities` add V3 action-aware capability registry and system snapshot

**Fixed**

- `forge` locate the system Docker client on cloud hosts
- `mcp` avoid Semgrep partial parse syntax in tools-v3-infra test
- `config` document MCP V3 env vars and re-review expired CVE-2026-112366 Trivy waiver

**Faster**

- `rust` stream static assets and add local shell host commands

**Tests**

- wait for shell opening geometry and reuse the Chromium launcher

**Docs**

- show MSO v0.3.0 on desktop, mobile and CLI with MCP V3 examples
- `mcp` add MCP V3 audit, architecture, mapping, security, benchmark, and rollback docs

**Other**

- Keep shortcut drag centers consistent and simplify Android app chrome
- Exchange occupied shortcut positions on drop and keyboard moves
- Align launcher defaults, mobile controls and shell QA with actual viewport geometry
- Refine five OS shells, feature workflows and access management with browser regressions
- Document the 37-app review, refresh tours and distinguish local tests from release evidence
- Improve workspace flows across five shells and verify live access to native metrics

## 2026-12-13

**Added**

- `integrations` redesign 3-pane workspace console and mobile experience
- `subagent` optional exact model binding, verified before any model call

**Fixed**

- `shell` fix iOS Modern light status contrast and seamless sheet background
- `shell` preserve Workflows and Memory Graph root padding in edge windows
- `mobile` polish runtime apps, integrations, media, and align Apple scroll probes
- `mobile` eliminate nested scroll traps, raise modal z-index, and use dvh with safe areas
- `mobile` repair Code Editor grid, Files bottom inset, Terminal drawer, and Assistant scroll
- `ui` scope infra CSS, style DevicesPanel, and remove mobile feature headers and scroll traps
- `shell` align mobile overlays with safe areas, visual viewport, and 44px targets
- `settings` scope section stylesheets and remove mobile scroll traps
- `settings` eliminate triple iOS headers and nested card padding
- `shell` prevent modern iOS nav bar clipping and sync Android visual viewport
- `shell` lock iOS mobile viewport, gate bezel chrome, and wire scroll collapse
- `shell` lock mobile visual viewport and deduplicate safe-area and edge padding
- `shell` type the demo phone-shell read
- `shell` honor a stored iOS phone choice and scroll features
- `shell` keep the Android dock inside the phone width
- `subagent` treat supplied-but-malformed model fields as errors, not omission

**Tests**

- `shell` add iOS mobile shell layout regression tests and progress note
- `extensions` open the app via the desktop icon on the macOS shell

**Docs**

- align the Svelte snapshot with the in-progress iPhone check
- mark the real-device iPhone check in progress

## 2026-12-12

**Added**

- land unmerged desktop, terminal, browser, and Camoufox branches (#489)
- `files` match Windows File Explorer chrome (#488)
- `shell` list windows from the Windows taskbar (#487)

**Fixed**

- `runtime` accept the Windows rust host exe
- `desktop` keep cross-OS targets after the Linux bundles
- `settings` import widget configuration from a legacy backup (#492)
- `shell` simplify the desktop terminal and keep Android on one screen (#491)
- `terminal` keep the login shell alive when the server is Bun (#490)

**Tests**

- `integrations` give the finder PTY time to paint under load
- exempt desktop smoke env and recheck late images
- `rust` accept unavailable process lists off Linux
- smoke the Linux Tauri desktop session

**Docs**

- keep the cutover note free of the operator hostname
- record the production Rust shell cutover
- record the cross-OS desktop bundles in the score
- regenerate the derived changelog for the desktop branch

**Build**

- `desktop` bundle Linux deb and AppImage icons

**CI**

- `desktop` keep Rust warning flags in the step environment
- `desktop` package without the Linux metrics drill
- `desktop` give cross-OS bundles a longer budget
- add unsigned desktop bundle workflow

## 2026-12-11

**Added**

- `shell` Apple chrome, desktop selection, and Windows settings (#481)

**Changed**

- `runtime` run the host on Bun without Next types (#486)
- `http` drop the unused server-only marker (#485)

## 2026-12-10

**Fixed**

- `ui` repair audit failures across files, catalog, terminal, and phone shells (#480)

## 2026-12-09

**Added**

- `shell,files` restore macOS Liquid Glass vibrancy and add Atlas workspace features (#478)

## 2026-12-08

**Fixed**

- `extensions` navigate the tab list with manual activation
