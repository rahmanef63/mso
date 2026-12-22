# Changelog

**Generated — do not edit.** `node scripts/gen-changelog.mjs`, run by `bun run ship`.
Newest first. `docs/PROGRESS.md` is the source of truth for *why* a change was made;
this is the *what*, and it is what Settings → Account → About shows as “What's new”.

## 2026-12-22

**Added**

- `http` answer byte ranges for static media

**Fixed**

- `ui` keep the iOS home status bar readable over picture wallpapers in light theme
- `settings` offer Retry after a failed reload and clear the error once it works
- `demo` keep the demo address and file previews inside the demo
- `workflows` ask before closing a window with unsaved workflow edits
- `managed-apps` follow uninstall and restore jobs until they finish
- `catalog` keep MCP installs on the project the panel names
- `assistant` show failed code copies and keep the latest reply in view on resize
- `install` keep the bootstrap under its 4 KiB limit and document the 9Router data folder
- `assistant` render split numbered steps, deep headings and annotated code fences
- `workflows` add undo, a way out of save conflicts and live run state
- `demo` never reach the host or fake a successful write in demo mode
- `managed-apps` give dashboard errors advice that matches ticket sessions
- `files` move to the folder in the address on browser back and forward
- `media` open files named with # or ?, keep SVG entities and readable captions
- `assistant` start new chats on the configured host model and explain a missing provider
- `creative` continue the source after a reel split and keep undo useful
- `shell-core` reload client routes that end in a file name
- `creative` keep image proportions and crop the area the person selected
- `ui` show the stored switch state after a failed save and run the new browser tests
- `http` keep the app when a page with a file name in its URL is reloaded
- `assistant` keep the prompt and partial reply when a chat is left mid-answer
- `creative` save image exports as real image files instead of data URL text
- `shell-core` recognise the n8n managed host
- `vault` create the key file under a lock
- `files` open the row the arrow keys selected when Enter is pressed
- `terminal` bracket key bar pastes and follow application cursor mode
- `workflows` keep workflow metadata when saving from the studio
- `shell-core` harden hybrid proxy framing, paths and response headers
- `shell-core` apply the shared credential policy to native fs handlers
- `credential-policy` catch hidden secret exports and empty-user urls
- `files` keep unsaved edits, running changes and existing files safe
- `sandbox` stop root, working directory and descriptor escapes
- `artcraft` do not wait forever for a worker that already ended
- `auth` return focus after a failed sign-in and explain missing setup
- `integrations` report a created connection when its setup cannot open
- `channels` require the bound chat for an agent group channel
- `security` keep credential redaction linear on long tokens
- `settings` keep forms, sign-in and results visible across reloads
- `files` never replace an existing file on rename, move, copy or undo
- `settings` write project MCP changes to the inspected target
- `mcp` keep provider lists usable when one default is external
- `workflow` redact headers, JSON fields and key blocks from persisted memory
- `settings` never show a value the host did not save
- `files` act on the exact listed name instead of a trimmed one
- `shell` trap and restore keyboard focus and stop dead back steps
- `shell` offer a reload when a lazy chunk is gone after a deploy
- `editor` ask before a save replaces content that changed on disk
- `editor` keep CRLF line endings and refuse to edit undecodable files
- `auth` never abandon a password rotation that is already in flight
- `infra` keep the inventory failure visible after running diagnostics
- `managed-apps` redact bare Groq, xAI and Google keys in transcripts
- `managed-apps` back 9Router up from NINE_ROUTER_DATA
- `artcraft` verify a stored worker pid before killing it
- `managed-apps` roll T3 Code back when the new release does not start
- `editor` stop the markdown preview from freezing on fences with an info string
- `agent-group` let long discussions continue and end helper processes
- `agent` decode split characters and answer every ACP request
- `managed-apps` kill the whole tree of a cancelled job before freeing its lock
- `workflow` authorize script listing, retry the original branch and resolve shared webhook ids
- `workflow` survive a truncated lease checkpoint and a failed snapshot write
- `shell` keep pinned windows and snap assist on top in long sessions
- `agent` keep the user's original requests when a session is compacted
- `agent` report failed durable turns and keep concurrent history
- `ai` stop concurrent saves from corrupting a chat thread
- `managed-apps` apply the proxy deadline to headers, not to streamed bodies
- `managed-apps` survive a failed ssh spawn and serialize tunnel changes
- `workflow` recover dead runs after reboot, container restart or a failed final write
- `workflow` stop retries, loops, waits and child runs on request
- `gate` run the full gate when the changed files cannot be determined
- `install` explain root and missing unzip before installing
- `gateway` warn that public visitors share one login limit
- `cli` name an unreachable server and stop evaluating password, verb and upload names
- `managed-apps` keep the previous container until its replacement is healthy
- `workflow` merge only the branches a run selected
- `managed-apps` keep the snapshot being restored out of backup pruning
- `install` make first install and re-run work on a fresh vps
- `pwa` use a png apple touch icon
- `update` sync svelte dependencies and explain pinned release installs
- `workflow` keep run receipts writable and pruning tolerant of races
- `pwa` keep raster icons in public with the other shared assets
- `workflow` never cache a stale graph store after a concurrent write
- `ai` stop turns on provider failures and never run a truncated tool call
- `pwa` ship raster install and touch icons
- `assistant` keep memory, compacted context and the request in long turns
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

**Faster**

- `memory-graph` bound the web layout work on large graphs

**Changed**

- `svelte` keep the preview asset middleware within its size budget
- `editor` keep the tab controller within the file size ratchet
- `workflow` keep the mutation route within its size ratchet
- `ai` split shared wire types and Anthropic message mapping
- `a2a` keep the agent card module within its size limit
- `capabilities` fold the slice bookkeeping onto one line
- `host-fs` keep fs.ts within the file size ratchet
- `capabilities` keep the execution kernel within its size limit
- `infra` keep the stored connection selector out of import cycles

**Tests**

- `browser` use one variable for optional screenshots
- `assistant` expect the read of the host's provider settings
- `cli` read the finder result the way the CLI does so no byte is lost at exit
- `managed-apps` expect the ticket session advice and run the files safety browser test
- `install` follow the per-checkout update hint
- `infra` move the inventory failure test to its own file
- `shell` select the settings dock button by its real label
- `managed-apps` give the proxy deadline tests their own file
- `install` make the bootstrap preflight fixture portable
- `managed-apps` expect 9Router's fixed container port behind the loopback bind
- `auth` list the rfc 9728 metadata path as public
- keep the suite out of the operator's real home and OS_* settings
- `exec` do not mistake an unreaped zombie for a live process
- `terminal` keep the parallel-open check inside the size ratchet
- `update` recheck the release at restart and retain an explicit remote check

**Docs**

- `progress` record the reasons behind the audit's later fixes
- `development` plain punctuation in the demo note
- `env` document the z.ai usage key
- `github` make the pull request template usable for outsiders
- `github` fix the bug form and give licence requests a working form
- `security` keep the reporting policy to what is known
- `security` say which versions get fixes and how reports are handled
- `development` drop next.js-era sections and fix the setup steps
- fix stale cookie, runtime, licence and link statements
- `install` correct release updates, proxy hops, demo flags and cookies
- `env` describe the bun server and both demo flags
- `channels` state what an agent-group telegram channel requires
- `mcp` list the path-specific resource metadata url
- `contributing` add an outsider path and match the strict changelog gate
- `readme` put licence, audience, demo and security limits first
- `progress` record the whole-repository audit
- `env` drop variables that no code reads

**Chores**

- `rust` pin the desktop build tools and correct the third-party notices

**Build**

- `desktop` commit the tauri dependency lockfile

**Other**

- `managed-apps` drop em dashes from operator-facing messages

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
- `capabilities` attribute v3 calls to their feature slice
- `mcp` reject tool arguments that are not an object
- `infra` record rejected composio and linear keys as invalid
- `infra` validate dokploy domain port and tls before writing
- `projects` never resolve an unknown hint to a non-latin project name
- `security` strip more credential names from child processes
- `packages` report zypper package names instead of repositories
- `monitor` correct cpu, network and disk readings on docker and kvm hosts
- `infra` label convex rows by method in the project view
- `host-fs` bound glob matching and tree walks
- `infra` run convex operations on rows kept under the retired key
- `mcp` honour the shorter timeout of terminal execute
- `mcp` apply token limits to read pipeline children
- `infra` keep provider list and removal errors typed
- `audit` record the device behind host mutations and explain refusals
- `mcp` carry destructive and network hints into v3 actions
- `mcp` apply the kill switch to every method and serve path metadata
- `oauth` report unsupported response types and a full client list on consent
- `auth` answer 400 instead of 500 to malformed owner requests
- `projects` stop project children from crashing or outliving the server
- `cli` show desktop status on hosts without the column tool
- `artcraft` do not report a killed job as unreaped when only zombies remain
- `mcp` advertise every value a v3 argument accepts
- `terminal` hold the eight-shell cap for parallel opens
- `exec` enforce job limits, reap survivors and close job stdin
- `infra` guard provider writes and removals like connection delete
- `mcp` keep the canonical tool identity of v3 actions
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

- `mcp` run real commands in the v3 identity fixture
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
