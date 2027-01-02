# Changelog

**Generated — do not edit.** `node scripts/gen-changelog.mjs`, run by `bun run ship`.
Newest first. `docs/PROGRESS.md` is the source of truth for *why* a change was made;
this is the *what*, and it is what Settings → Account → About shows as “What's new”.

## 2027-01-03

**Added**

- `server` port standalone Rust Camoufox session read
- `server` port standalone Rust owner memory read
- `server` port standalone Rust agent profile read

**Fixed**

- `scripts` avoid angle-bracket placeholder in camoufox comparator
- `server` join repeated cookies and delegate non-ASCII cookies on camoufox session
- `server` scope profile history dates to writer timestamps
- `server` keep body slots for bodies and omit error CSP
- `server` bound body reads and finish W4 parity residuals
- `server` align fallback headers body limits and session lowering
- `server` bound recursive manifest parsing and align server guards
- `server` keep preview manifests native and align ArtCraft edge guards
- `server` close agent card and ArtCraft review gaps

**Tests**

- `server` build encoded session id without replace

## 2027-01-02

**Added**

- `server` port standalone Rust shell-app session and state reads
- `server` port standalone Rust agent-card and ArtCraft reads
- `server` port standalone Rust state reads and harden fixture readers
- `rust` serve owner transfer metadata in the development listener
- `server` read shell app and workflow settings from a shared owner registry snapshot
- `session` distinguish signed-out, live role and uncertain snapshot for owner reads
- `server` serve protected editor metadata and two protocol rejections in standalone Rust
- `rust` serve the owner device list from one verified session snapshot
- `rust` pair MCP preflight with the Bun origin policy and error audit
- `server` share Bun admission with an opt-in Rust package reader over private inherited sockets
- `server` inspect update schedules with bounded owner-only Linux probes
- `server` read validated account metadata without account changes
- `server` port viewer stock search with isolated provider replay

**Fixed**

- `server` harden standalone agent card and ArtCraft parity
- `server` assemble state-pack client secret fixture at runtime
- `server` address state-pack review findings
- `skills` harden Skill Market CLI pin checks and split pinning tests
- `skills` pin validated catalog and content digests for Skill Market mutations
- `test` validate and read the synthetic audit log through one file descriptor

**Changed**

- `host` share deterministic Skill Market revision projection across reads and locked validation

**Tests**

- `rust` compare backup cursor revisions and isolate preview authority
- `rust` pin Bun share cleanup and last-download serialization
- `server` compare bounded owner memory snapshots and capture Bun thread and audit contracts
- `rust` reconcile sealed mutation receipts and classify exact remaining pairs
- `rust` prove single-use Files admission with sealed outcome receipts
- `rust` freeze Files mutation contracts and verify read grants exclude writes
- `server` pass the synthetic session through private stdin
- `server` enforce single-use package decisions and separate paired coverage
- `server` isolate update probes and measure split Bun quotas
- `server` pin viewer read ownership and adjacent Bun boundaries

**Docs**

- `rust` record backup preview and history boundaries
- `port` pin owner read audit and YAML blockers
- `port` record registry authorities and isolated comparison
- `port` preserve links to development reads
- `port` record offline editor and protocol coverage and remaining dependencies
- `rust` map migration dependencies and the durable receipt decision
- `rust` define the Files receipt boundary and unresolved recovery decision
- `rust` record process-local Files quota and partial failure behavior
- `rust` document device read boundaries and Alfa revision evidence
- `rust` distinguish paired preflight from standalone ownership
- `rust` document private package admission and measured quota boundaries
- `rust` specify shared admission and update schedule boundaries
- `rust` record viewer read fixtures and held process dependencies

## 2027-01-01

**Added**

- `server` serve verified modular feature bytes on Linux development reads
- `server` answer registration and setup OPTIONS in development
- `server` serve public OAuth discovery documents in development
- `server` handle three OAuth discovery preflights and track explicit methods
- `server` list permitted feature manifests on the Linux development server
- `server` read viewer preferences natively and inventory explicit route ownership
- `server` serve owner audit and MCP activity history with bounded reads
- `server` serve the viewer status read in Rust with Bun session fallback
- `server` serve the owner installation catalog on the development router
- `server` serve runtime apps and record the owner catalog contract
- `rust` gate optional changelog reads on a live session and matching checkout
- `rust` serve the versioned browser worker on loopback with explicit cockpit opt-in
- `shell` use locally bundled Plus Jakarta Sans across five interfaces
- `files` separate iPad view modes from three direct folder controls
- `files` split touch actions into reachable groups and align selection marks
- `files` open the iPad layout from a private offline review link
- `files` align touch menu groups and preserve folder input across sheet detents
- `files` pass the active preview path and list selection context to the current window
- `files` keep touch selection in one row and restore keyboard focus
- `files` group Finder actions and keep resized windows keyboard accessible
- `files` pass visible selection and list actions to iOS tools
- `files` recover Finder navigation and touch file interactions

**Fixed**

- `server` leave JavaScript-specific preference normalization with Bun
- `pwa` prevent messages from activating a waiting service worker
- `files` align Finder dividers to the 19px header cells
- `update` restore frozen Svelte dependencies before rebuild verification
- `files` use the available name width before the date gutter
- `files` align Finder labels and preserve the full idle Kind column
- `dock` dismiss restored pointer labels without hiding keyboard hints
- `ui` reserve demo cutouts once and wrap file metadata by field
- `files` resolve independent review findings in selection, metadata and rename
- `files` keep the pane switch above the mobile listing after menu commands
- `files` share Finder rows in Details and clarify folder shape and selection
- `files` keep tablet panes visible and verify independent directory actions
- `files` share Finder and touch lists across independently navigable split folders
- `files` keep Control Center clear of the phone cutout and accessible by keyboard
- `files` describe the selected view and scroll the split opener fully into view
- `files` group view choices, restore split focus and respect phone insets
- `files` keep enlarged selection labels visible and space view controls
- `files` keep folder feedback clear of selection targets on short screens
- `files` keep shell sizing rules and reader toolbar ownership consistent
- `files` separate touch actions and keep reader scrollbars outside content
- `files` keep the phone reader controls reachable on short WebKit screens
- `files` align compact navigation, reader tools and touch action spacing
- `files` retain listed metadata in secondary pane previews
- `files` mute the rejected folder confirmation outline
- `files` reserve the row edge for overlay scrollbars and resize handles
- `files` resolve the offline iPad choice before restoring shell preferences
- `files` match the Finder toolbar search width at both sizes
- `files` clear the title bar in constrained Finder panes and enlarge contrast targets
- `files` preserve Finder action focus and enlarged metadata
- `files` indicate rejected names and keep menu actions clear of touch controls
- `files` identify the primary storage folder during split previews
- `files` keep touch reader actions in iPad Split View
- `files` label primary storage during a secondary preview
- `files` fit the iPad reader in a narrow split
- `files` use single-tap navigation in the mobile secondary pane
- `files` activate touch entries in Split View on the first tap
- `files` keep nested edits safe and validate folder destinations
- `files` navigate expanded Finder rows by path and restore preview focus

**Changed**

- `files` share a single responsive Finder action radius
- `files` share window bindings and command actions

**Tests**

- `server` capture synthetic feature content and error responses
- `server` capture read-only setup and registration preflight contracts
- `server` capture OAuth discovery and preflight responses from the Bun router
- `server` capture Bun preferences reads in an isolated home
- `server` cover host scope and denied reads in shared status fixtures
- `server` keep catalog availability local to each synthetic preload
- `mcp` retain response digests and headers for archived parity checks
- `files` share touch geometry helpers within the file size limit
- `files` await measured viewport before comparing toolbar coordinates
- `files` exercise Finder tile selection and explicit iOS Select
- `files` exercise rejected names, retry and each Finder search height
- `files` trace virtual rows through the bounded list viewport

**Docs**

- `server` record preflight comparisons and shared-state blockers
- `server` record public discovery checks and host limits
- `server` record read parity, fallback limits and route ledger
- `files` capture repeatable review paths and known limits

**Chores**

- `server` separate history imports and dependencies from pending drafts

**Other**

- Serve public MCP client metadata in the Rust development server
- Keep the split search regression with the other search journeys
- Reserve both iPad shell edges during inline folder search
- Use the native tooltip for the scoped folder action alongside its named group
- reveal the primary iOS directory on keyboard search in split view

## 2026-12-31

**Added**

- `ui` complete feature radius/focus token parity and lock 0/0 style ratchets
- `ui` migrate Files, Settings, and core features to shared typography and radius tokens
- `ui` define shared semantic typography, focus, and motion tokens across all five shells
- `ui` reconcile 72bd9d26 Files, window ownership, and widget fixes

**Fixed**

- `agent` preserve clause boundaries after file paths
- `agent` distinguish conversation and named reads in both tool catalogs
- `tooling` share Svelte block parsing across feature and graph checks
- `tooling` parse multiline markup comments with strict JavaScript scanners
- `tooling` recognize literal lazy imports and ignore comments in slice checks
- `agent` withhold read suggestions for simple prohibitions and instructional requests
- `agent` distinguish directory commands from filenames in read requests
- `agent` separate explanations from live reads in both CLI catalogs
- `runtime` carry bounded execution, Files metadata and scoped CLI routing from 72bd9d26
- `ui` add shared --ui-badge-radius token for compact file icon badges

**Changed**

- `ui` keep window contracts shared and navigation inside each feature

**Tests**

- `ui` assert the requested shell before checking window ownership
- `ui` protect window-scoped search and mobile back navigation
- `ui` distinguish the compact rail from the narrow drawer action

**Docs**

- `progress` include mixed request regression cases
- `progress` record shared window and routing checks

**Chores**

- `deps` resolve minimatch advisories with the locked 11.0.31 release
- `deps` stage the exact nested tar 8.2.3 change from #618 for private verification

## 2026-12-29

**Fixed**

- `ci` let Cargo select the target directory for cutover checks
- `ci` run the shell executable reported by a locked Cargo build
- `ci` exercise native file reads in the Linux shell matrix
- `ci` preserve verification coverage for mixed changes and renames

**Faster**

- `shell` load the demo banner only in demo mode

**Changed**

- `ci` isolate Cargo artifact selection from the cutover drill

## 2026-12-28

**Added**

- `rust` list, search and stream files in the shell host
- `files` share thumbnails and folder navigation across Gallery, Columns and Tree
- `rust` answer file reads and disk usage in the shell host
- `shell` share workspace palette, typography and focus across desktop and touch layouts
- `shell` align device lists, settings search and file actions across responsive layouts
- `shell` align assistant and process panes, compact Files and settings focus

**Fixed**

- `rust` fill peer grant keys through the getrandom 0.4 API
- `install` pin the public installer to v0.3.1
- `macos` honor the compact menubar breakpoint and test resizing in both directions
- `embedded-apps` restore Jellykit visits and align socket sessions and Rust response errors
- `embedded-apps` restore managed launches and bound Rust proxy responses
- `cli` preserve the command hint in deep validation worktrees
- `release` restore frozen Svelte dependencies before ship finalization
- `shell` avoid loading full files in lists and keep keyboard focus below title bars
- `security` bind Codex model discovery to a validated OAuth request
- `shell` preserve touch targets and workflow tabs in wide iOS windows
- `shell` align Alfa title weight and use the supported offline model fixture
- `shell` keep the docked inspector clear of tablet window controls

**Faster**

- `ci` verify the committed Svelte release once and retire obsolete fixtures

**Changed**

- `shell` move the Control Center session card into its own component
- `shell` move the window controls out of WindowFrame
- `shell` move the window area out of WorkspaceRoot
- `files` keep shell input types with the mount contract
- `shell` move the Android quick settings shade into its own component
- `shell` share grouped touch corners across Files, Settings and Processes

**Tests**

- await every property check for fast-check 5
- `rust` use octal zero for the locked file fixture
- `shell` share the process fixture and toolbar measurements
- `shell` measure loaded panels before dragging or resizing their windows
- `shell` press a drag handle only after its layout settles
- `shell` report the pointer target and window state when a drag never starts
- `rust` keep the file comparison free of extra settings
- `macos` keep breakpoint assertions with the existing geometry probes

**Docs**

- `progress` describe responsive Files and app shell changes

**Chores**

- `release` MSO 0.3.1

## 2026-12-27

**Added**

- `shell` align desktop and touch menus and refine existing Files views
- `settings` adapt the shared AI Models form to macOS, iPad and iPhone
- `files` adapt the shared touch shell to iPad and iPhone layouts
- `files` align macOS window, toolbar and list with Finder
- `alfa` verify account model access and improve Rust shell request handling

**Fixed**

- `alfa` isolate credential revisions and bind Codex model discovery to the token account
- `settings` center the tablet form against the visible detail pane

**Tests**

- `files` exercise desktop selection and activation in the PDF handoff
- `alfa` exercise first run with and without verified model access
- `alfa` keep the config store mock parseable in strict Semgrep

## 2026-12-26

**Fixed**

- `workspace` scope MCP discovery, protect inventory and restore dashboard focus
- `shell` defer desktop icons and expose session refresh progress
- `shell` apply the Permissions-Policy default only to native cockpit responses
- `shell` keep shell controls reachable and restore offline inventories

**Tests**

- `shell` keep the Bun session authority in backend test support

## 2026-12-25

**Added**

- `shell` streamline iPhone Home, Library search and Mac workspace controls

**Fixed**

- `proxy` preserve first-party Permissions-Policy response headers
- `shell` load phone metric styles with the iOS Home screen
- `shell` reserve iPhone search space at large text sizes
- `shell` dismiss Control Center before switching away from iOS
- `shell` keep memory capacity visible in the compact iPhone monitor
- `shell` keep macOS resize grips above the title bar
- `shell` cancel pending search and ignore held shortcut repeats
- `integrations` keep decorative initials separate from workspace labels
- `shell` keep command selection visible and discard canceled window gestures

**Tests**

- `shell` exercise iPhone grid and Dock launches in the OS matrix

**Docs**

- add dated handover for the next agent
- `shell` record search and window cancellation checks

## 2026-12-24

**Added**

- `creative` add images as layers and resize layers on the canvas
- `creative` export reels as video and open files dropped from Files
- `files` click selects, double click opens, with selection box and drag to move
- `rust` answer who is signed in from the shell host
- `integrations` preview and retry a cancelled CI job on the reviewed GitHub head
- `integrations` verify GitHub access and publish a reviewed branch and draft PR
- `rust` answer host metrics in Rust from the shell host

**Fixed**

- `shell` keep phones on the mobile shell in landscape
- `security-store` publish complete recovery guards before acquisition
- `integrations` validate the opened Git bundle through the host file descriptor
- `mcp` keep compact integration metadata within budget and isolate installer tests

**Faster**

- `files` keep the drag attributes out of the first load

**Changed**

- `mcp` group compact tool descriptions by provider

**Tests**

- `rust` encode every dot of the auth/me test tokens

## 2026-12-23

**Added**

- `assistant` bring chat, assignments and peer replies to AI Alfa
- `integrations` sign in to MCP servers from the connection page
- `integrations` add custom MCP sign-in, custom API and two MCP servers
- `integrations` choose the workspace from a menu and even out the panels
- `shell` open Change OS as a submenu
- `agent` let the owner grant a saved profile its own browser
- `workflow` send one owner-approved HTTPS request with a workflow secret

**Fixed**

- `assistant` announce delivery status and identify the recipient of each reply
- `test` make the zombie process check independent of machine load
- `shell` keep context submenus clear of the menu and on screen
- `test` drop an undocumented variable from the agent browser check
- `security` say what a busy security store did to the request

**Tests**

- `shell` give the Change OS checks their own file

**Docs**

- distinguish the Svelte workspace from the Rust backend cutover

## 2026-12-22

**Added**

- `browser` add an opt-in disposable browser for local fixtures
- `http` answer byte ranges for static media

**Fixed**

- `settings` move switches at once while the save is running
- `install` pin the updated installer core for Termux
- `scripts` write single-line case checks the security scanner can parse
- `rust-shell` give the credential policy dependency a version
- `scripts` keep shell syntax the security scanner can parse
- `changelog` refuse to rebuild the changelog from partial history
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

- `browser` split the local agent session and its test programs
- `changelog` keep the history check inside the generator
- `changelog` keep the generator inside the line limit
- `changelog` move the history check into its own file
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

- stop closing shells from writing into the test home
- name module types so the security scanner can parse three suites
- resolve two scanner findings in test files
- `managed-apps` keep the Hermes fixture off the host's user bus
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

- `deps` upgrade the vault cipher and keep wiping its key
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
- `tests` keep uninstall preview and update fixtures runnable
- `rust-shell` forward product routes the hybrid host dropped
- `shell` simplify the desktop terminal and keep Android on one screen (#491)
- `terminal` keep the login shell alive when the server is Bun (#490)

**Tests**

- `integrations` give the finder PTY time to paint under load
- exempt desktop smoke env and recheck late images
- `rust` accept unavailable process lists off Linux
- smoke the Linux Tauri desktop session
- require a Linux desktop installer artifact
- lock the Tauri desktop bundle contract
- treat the git config count as runner state
- keep the git fixture override in the suite setup
- stop fixture git from inheriting signing and fsmonitor
- `proxy` keep the machine-protocol file inside the line limit

**Docs**

- keep the cutover note free of the operator hostname
- record the production Rust shell cutover
- record the cross-OS desktop bundles in the score
- regenerate the derived changelog for the desktop branch
- record the Linux Tauri crate without moving the score

**Chores**

- `desktop` ignore local Tauri build output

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
- `files` adopt apple-os-shell Finder UI and Atlas workspace features (#477)

**Fixed**

- `integrations` keep the Convex console bound to the viewed owner and honest about failures (#476)
- `settings` keep the staged browser backup and stop claiming an unverified update (#474)
- `svelte/explorer` reject HTML fallbacks and recover expired downloads (#472)
- `svelte/scheduler` keep cadence previews accurate and preserve edits on conflict (#471)
- `audit` close the December shell-execution paths and performance ceilings (#473)

**Other**

- Fix opening PDFs from Files (#470)

## 2026-12-08

**Fixed**

- `extensions` navigate the tab list with manual activation
- `shell` keep the cockpit unlocked when host telemetry fails
- `shell` device first-open, phone title, and desktop widget band (macOS + Windows) (#469)

**Tests**

- `shell` pin cockpit unlock when host telemetry is unavailable

**Docs**

- record the merged shell and device slice in the changelog

## 2026-12-07

**Added**

- `media` restore v1 media viewer parity, assistant model binding, and settings fixes (#466)
- `shell` restore legacy dock size and magnification preferences (#462)
- `workflows` add MSO task apps and completion-gated agent handoffs (#452)

**Fixed**

- `shell` honor legacy widget on/off flag and add parity audit record (#467)
- `shell` keep legacy widget positions when v2 saves settings (#455)
- `settings` preserve shell preferences when restoring legacy backups (#454)
- `settings` verify build SHA readback before grading update success

## 2026-12-06

**Added**

- `settings` expose Dock and Menu Bar controls in Settings Appearance and enable menu bar monitors by default (#451)
- `shell` add Muelle-inspired dock physics, grouping, smart-hide, and menu bar monitors (#450)

## 2026-12-05

**Fixed**

- `mcp` reflow Integrations in ChatGPT embeds (#449)

**Other**

- Fix Convex deploy-key onboarding and deployment execution (#447)

## 2026-12-03

**Added**

- `integrations` connection console with brand marks, user scope, search and MCP pointers (#446)

**Fixed**

- `docs` regenerate CHANGELOG after #446 squash

## 2026-12-02

**Fixed**

- `docs` regenerate CHANGELOG after #444 squash
- `security` override tar to ^8.0.5 in isolated node-gyp bootstrap (#445)
- `docs` regenerate CHANGELOG after #441 squash
- `ui` restore four affordances lost in the Next.js to Svelte rewrite (#439)

**Faster**

- `test` speed up Vitest (lazy Anthropic SDK, pure fast lane, top-5 hotspots) (#444)
- `ci` parallelize Verify into 3 jobs and record speed lanes 03-06 (#443)

**Docs**

- `prd` measure the five rejected claims instead of restating them (#442)
- `ux` parity gate, gap inventory and performance measurements from six verification lanes (#441)

## 2026-12-01

**Added**

- `integrations` add private Convex snapshots to Svelte (#433)

**Fixed**

- `self-update` give the asset-graph probe the helper 60s ceiling (#438)
- `scripts` make the changelog gate tolerate a squash merge (#437)
- `docs` regenerate CHANGELOG after #435 squash (#436)
- `docs` make the changelog gate real in CI and correct the PRD claims (#434)
- `scripts` make the Svelte script scanners and route walk CodeQL-clean (#429)

**Docs**

- `perf` label every Rust shell claim with how it was measured (#435)
- `prd` add product requirements with measurable objectives and honest status (#432)

**CI**

- `svelte` run os-shell-matrix in Verify workflow (#431)

## 2026-11-30

**Fixed**

- `cli` report and repair narrow git fetch refspecs in mso doctor (#428)
- `terminal` select scrollback matches by buffer row, not viewport row (#423)
- `svelte/files` drop dead iOS Files tabbar and filter CSS (#426)
- `svelte/editor` dress the xterm pane in the editor terminal drawer (#422)

**Tests**

- `qa` land the Apple shell acceptance harness and unblock its sw.js false failure (#425)
- `svelte` repair the OS shell matrix suite the editor lane left broken (#427)

**Docs**

- `progress` correct the Settings parity audit after #394, #400 and #409 (#424)

## 2026-11-29

**Added**

- `svelte/shell` port the v1 desktop widget stack and app icons (#421)
- `svelte/shell` land the Apple sheet, slider and squircle components, plus brand tiles (#419)
- `v2` audit cleanup, gate parity, and Tier 1 feature restoration (#409)

**Fixed**

- `svelte/shell` brand marks for embedded products, per-platform for OS shell apps (#420)
- `security` two audit findings — an unrevokable MCP grant and delegated writes to git's config (#405)

**Tests**

- `e2e` fail the deploy probe when a host serves no baseline security headers (#403)

**Docs**

- `progress` record why the 853-line Apple components stay unlanded (#416)
- `progress` record the #409 landing and the two CI-only gate defects
- `progress` record the branch and worktree cleanup (#408)

**CI**

- `deps` stop Dependabot bumping @types/node past the runtime baseline (#415)

## 2026-11-28

**Added**

- `svelte/settings` browser backup for the four keys v2 still reads (#400)
- `svelte/creative` drag trim handles on the reel timeline (#386)
- `svelte/editor` restore the integrated terminal the legacy IDE had (#390)

**Fixed**

- `settings` preserve browser fetch receiver for update actions
- `settings` restore guarded MSO software updates
- `security` restore baseline response headers the Svelte cutover dropped (#383)
- `e2e` point the deploy probe at the immutable build namespace (#385)
- `svelte/creative` undo no longer skips a step after a half-open edit (#387)

**Changed**

- `settings` isolate update outcome and regression tests

**Tests**

- `security` assert the audit trail redacts real credentials, not benign text (#388)

**Docs**

- `progress` record the branch and PR consolidation triage (#402)

**CI**

- `codeql` never cancel a main analysis, which Scorecard counts as unscanned (#392)

## 2026-11-27

**Added**

- `svelte/creative` wire the Image Editor canvas studio into the app shell (#380)

**Fixed**

- `proxy` send Permissions-Policy on the cockpit document (ZAP 10063)
- `svelte/creative` Media Studio asset form threw on number-bound duration
- `svelte/files` finish the interrupted Files Manager refactor
- `svelte/editor` remove the Run console wired to the headless doc endpoint
- `security` redact every persisted telemetry sink through one redactor (#381)
- `ui` render real MCP toolCount and normalize Finder Copy path (#375)

## 2026-11-26

**Added**

- `shell` add T3 Connect workspace to Svelte MSO

**Fixed**

- `settings` render all phases of an MCP activity call
- `mcp` complete OAuth in a separate callback navigation
- `settings` load MCP status independently of recent activity

**Tests**

- `settings` keep MCP regression independent of environment

**Other**

- Review/apple shell on f4347890 (#373)
- Merge Apple OS Shell v2 and Finder fixes (#368)

## 2026-11-25

**Added**

- `svelte/files` grid view, quick look, upload bar, zip panel, entry menu
- `svelte/settings` wire AI models, MCP, memory, system, about sections and theme presets
- `svelte/assistant` chat composer, message content, threads sidebar, inspector
- `svelte/editor` code editor tabs, find/replace, markdown preview, run drawer
- `svelte/creative` image editor toolbar, crop overlay, layers, and export modal
- `svelte/creative` reel editor timeline, asset bin, inspector, and media studio models
- `svelte/workflows` workflow studio with palette, inspector, runs panel, canvas math, and draft ops
- `svelte/monitor` restore System Monitor sparklines, sortable processes, and Service Center journal logs
- `svelte/integrations,infra` restore Integrations, Channels CRUD, and Dokploy/Cloudflare Infrastructure UI
- `svelte/agents` restore Memory Graph SVG canvas, Org Chart, Agent Group room, and Obsidian-style Agent Vault
- `svelte/media,runtime,docs,create` restore Media Viewer, Pickers, Runtime Apps, Docs, and Create App UI
- `svelte/managed-apps` restore AppDeck lifecycle, preflight, logs, backups, discovery, and Packages UI
- `svelte/catalog` restore App Store card grid/detail drawer and Extensions + Skill Market UI
- `svelte/terminal` restore multi-tab PTY terminal, safe ANSI color rendering, scrollback search, and mobile keybar

**Fixed**

- `security` resolve 2 CodeQL alerts and 3 Semgrep parse errors from the UI merge
- `proxy` close cockpit allowlist drift and add a parity guard
- `proxy` allow GET /api/v1/sys/services/logs in dev and Rust proxy allowlists
- `svelte/workflows,creative` replace structuredClone with JSON clone so Svelte 5 $state proxies no longer crash window mounts

**Changed**

- `svelte` split oversized settings, files, workflows, creative, editor, catalog, runtime-apps, assistant modules to satisfy architecture ratchets
- `svelte/files,workflows` split FilesManager and WorkflowsApp into focused child components to meet repo module budgets

**Tests**

- `svelte/media` replace operator home path with portable demo fixture in instance-literal guard

## 2026-11-24

**Added**

- `svelte` restore 5-shell OS fidelity, asset packaging, deep links, iOS Modern, and offline demo (#367)
- `shell` restore 1:1 MSO OS shells (floating windows, context menus, macOS/Windows/iOS/Android/Dashboard) in Svelte 5
- `ui` restore authentic MSO OS shell UI (wallpapers, lockscreen, glass dock, macOS/Windows/iOS/Android chrome)
- `ci` upgrade dynamic pre-push gate for Rust/Svelte/docs-only and parallel agent worktrees (#365)

**Fixed**

- `runtime` enable erasableSyntaxOnly and replace parameter properties breaking 109/128 API routes under Node strip-types
- `csp,install` inject per-request CSP nonce into Svelte HTML and remove remaining next build calls
- `deploy` promote Svelte 5 + Rust builds in self-update and verify /_app/immutable assets
- `managed-apps` route probe errors through errorMessage, closing CodeQL #210 (#364)
- `security` prove exception messages are stack-free at the JSON sink (#210)

**Docs**

- revalidate comparison matrix (2026-11-24) and update living docs for Rust + Svelte 5
- `readme` highlight Now in Rust + Svelte 5, add minimum specs, remove Next.js comparison media

## 2026-11-23

**Added**

- remove Next.js/React and complete full Svelte 5 + Rust Shell cutover

**Fixed**

- `security` close CodeQL #211 file-system race and #210 stack-trace exposure
- `security` collapse duplicate npm install site so Scorecard alert #209 clears
- `security` format case blocks so Semgrep --strict stops failing SAST
- `native` import route modules via file: URL so Windows paths resolve
- `native` point host launcher at Svelte build and node runtime

**Chores**

- `gitignore` ignore root test-results/ so a local Playwright run cannot block preflight

## 2026-11-22

**Added**

- `appdeck` unified transactional install/update/uninstall lifecycle for all external OSS apps
- `hybrid` complete Rust Stage R4 100%, add Inc. 5 cutover drill, iOS PWA & runbook
- `hybrid` complete Inc. 4 100%, add Inc. 5 cutover/bench harness, Rust R3G/R4 native FS, and R1 desktop profiles
- `hybrid` complete Inc. 2 onboarding, Inc. 4F deep parity, Rust R4 native endpoints, and R1 Tauri v2 scaffold
- `hybrid` complete 33/33 Svelte slices + LazyModals and Rust Stage R3F + R4 fs_jail
- `hybrid` land Increment 4D (27/33 slices, 10/10 AppShell features, 5 chromes) and Rust R3E+R4
- `hybrid` land Increment 4C slices, 8/10 AppShell features, and Rust Stage R3D + desktop contract
- `hybrid` land Increment 4B lazy slices, shell features, and Rust Stage R3C
- `hybrid` land Increment 4A slices and Rust Stage R3B POST SSE
- `hybrid` complete Increment 3B (Terminal SSE, Files mutations, Service Center) and Rust SSE proxy
- `hybrid` complete Rust Stage R2B (split-origin, MCP, WS tunnel) and Svelte Inc. 3A (windows, Files, Processes)
- `hybrid` implement Increment 2A auth/devices in Svelte and Stage R2A CSRF/proxy in Rust shell

**Fixed**

- `e2e` isolate release fixture from host systemd and HOME
- `media,rust,svelte` readable full-width Before/After chart & GIF, real Rust disk/net metrics, and Impeccable polish
- `security` stop the Semgrep bash parser from failing the SAST gate
- `gate,update,docs` hermetic managed-app E2E isolation, resilient push/update UX, and noncommercial license polish
- `security` remove Scorecard-flagged write permissions workflow and allowlist RFC 6455 test key
- `e2e` isolate release fixture from host Docker and widen the n8n journey timeout
- `managed-apps` annotate operator-supplied fs paths so the build trace stays static

**Docs**

- `readme` add live demo domain links and Svelte 5 + Bun + Rust Shell benchmark GIF/WebP proof

**Chores**

- `t3` pin nightly 0.1.12 and widen the MSO Web pairing window

## 2026-11-21

**Added**

- `n8n,app-store` add n8n managed app, local host discovery, and low-code remote/SSH connect (#344)
- `rust-shell` add Stage R0 hybrid static host, Svelte shell bridge, and updated plan
- `modular` add change-aware gates, modular feature packages, and … (#342)
- `managed-apps` fix Orca audit findings and add T3 Code managed app (#340)
- `assistant` upgrade AI chat UX with rich markdown, reasoning streams, retry/edit, and smart autoscroll (#339)

**Fixed**

- `ci` classify Rust smoke env overrides in env-example contract and keep README under 120 lines
- `gates` skip isolated frontend/svelte tests from root vitest target list
- `t3` forward T3 app cookies on WebSocket upgrades, protocol header, and auto-pairing (#343)
- `n8n` dedicated single-bar iframe workspace, N8N_PUBLIC_URL support, and portability guard (#341)

**Docs**

- `modular` sync agent rules, guides, and changelog for modular gates and feature contracts

**CI**

- `changelog` repair main's changelog after a UI merge, not only via ship

## 2026-11-20

**Fixed**

- `dast` refuse a scan target that answers with an edge error page (#337)

## 2026-11-19

**Fixed**

- `gate` stop the changelog gate flipping stale on a doubled squash suffix (#335)
- `host,ui` rebase #314 onto main — readable disk root, preset font CSP, off the owner's device store (#326)
- `managed-apps` rebase #323 onto main so the thin-surface fix can land (#325)
- `gate` one audit waiver record, one expiry rule, no withdrawn waivers (#327)

**Tests**

- `native` pick the loopback port from the OS, not a fixed Windows-hostile range (replay of #329) (#333)
- `e2e` activate the pager page before right-clicking a home tile (replay of #328) (#332)
- `infra` keep an operator host literal out of the portable source

**Chores**

- `verify` fail closed when the bun runtime cannot read lockfileVersion 2 (#317)

## 2026-11-18

**Fixed**

- `convex,integrations` resolve regional Convex host and theme native select popups

**Other**

- `infra` preserve uncommitted MSO host-password provider draft

## 2026-11-16

**Fixed**

- `composio` retain named Connect identity during discovery and execution
- `integrations` inspect named Composio accounts with read scope
- `convex` support team access tokens for cloud management
- `test` honour VITEST_MAX_WORKERS instead of documenting it and ignoring it
- `lint` keep git-excluded task worktrees out of repo-wide typecheck and lint
- `update` read status on a tag that predates the CLI, and default to main
- `update` keep refusing an Origin-less update check
- `integrations` let the provider picker load its brand marks
- `update` let the Settings update check work on the host itself
- `auth` stop the onboarding dialog from desyncing hydration

**Tests**

- `integrations` use scanner-compatible mock typing
- give the two heavy I/O suites their own timeout
- `e2e` scope the workflow Directory click to its details rail
- `update` assert the 401 and 403 messages stay distinct

**Docs**

- `slices` document bot-desktops and refresh derived counts

**Other**

- a screenshot no longer fails on a display that is still booting
- Say "signed out", not "no desktops", and stop polling a refusal
- Register the slice, cite its limits, and keep Settings on page one
- Give the bot-desktop API a screen, and let it see :1..:3

## 2026-11-15

**Fixed**

- `resources` stop Turbopack tracing the whole project from the slice readdir

## 2026-11-14

**Added**

- `auth` follow the MSO login password into Nakama (#299)
- `capabilities` account for resources per feature slice (#298)

**Fixed**

- `security` honour a reviewed OSV exception in the alert gate
- `settings` keep a stored model id, and stop edits from erasing the model list
- `security` match the lockfile chain without a hand-escaped pattern
- `security` record one unfixed advisory, and prove the chain still holds

**Changed**

- `store` one row primitive and one catalog model (#297)

**Tests**

- `managed-apps` pin owned-unit fixture dir mode

## 2026-11-13

**Added**

- `shell` every official app mark reaches the dock, the store and the picker

**Fixed**

- `cli` clear the Semgrep parse failure and two CodeQL alerts
- `integrations` Verify stays a visible action, not a hidden menu item

## 2026-11-12

**Added**

- `managed-apps` drop the chrome bar, put controls on the terminal strip
- `integrations` addressable connections and one sidebar surface

**Fixed**

- `managed-apps` collapse two chrome bands into one bar
- `dev` let the local preview panel frame a loopback dev server

## 2026-11-10

**Other**

- Add a desktop observer API for bot desktop containers

## 2026-11-09

**Added**

- `svelte` add isolated static entry and session-gated monitor

## 2026-11-04

**Added**

- `tui` the completion menu says what each row IS, in colour and in glyph (#274)

**Fixed**

- `tui` put the caret on the prompt row, not on the footer
- `tui` fifteen audits, and the defects that made the panel lie about safety (#273)
- keep credentials out of Composio cache keys
- preserve window drafts and modal focus
- bind Composio sessions to selected connections
- guard concurrent workflow replacements
- guard workspace save and browser lifecycles
- prevent direct remote markdown file export
- `settings` retain About subpage across shell changes
- `ui` preserve external editor height on short screens
- `n8n` keep frame controls stable during refresh
- `ui` surface refresh and persistence failures
- `ui` harden shell controls and picker interactions
- `workflows` serialize toolbar actions
- protect agent collaboration drafts and actions
- `frontend` allow relinking recovered media
- `frontend` protect workspace and media sessions

**Tests**

- retain Camoufox abort callback contract

**Docs**

- reconcile all frontend audit findings
- record rendered surfaces verification

**Chores**

- changelog pass
- changelog

## 2026-11-03

**Added**

- `tui` a footer that says what a turn will do, and Ctrl+P for the command dialog
- `tui` @ addresses agents and MCP plugins, with / owning commands (#263)
- `tui` opencode batch three, from starved flags to a written contract (#258)

**Fixed**

- `tui` the footer reads the context field that exists, and shows the queue (#268)
- `ui` define frontend contract and accessible action icons
- `ui` preserve workspace state and share dynamic shell layout
- `ci` stop the CodeQL analysis job from gating on open alerts
- `export` create the markdown export atomically, closing a TOCTOU write
- `a11y` scope the drawer inert to the compact layout
- `tui` the panel no longer scrolls itself away, and command output survives (#261)
- `a11y` close the four keyboard defects the audit found
- `integrations` restore three fixes a later PR silently reverted, and follow the shell theme
- `integrations` the iOS zoom fix targeted a selector the page does not use

**Tests**

- `tui` wait for the footer before asserting on the pty grid
- `integrations` parse each inline script, not one greedy concatenation
- `config` document MSO_EVIDENCE_DIR, the evidence harness output path

**Docs**

- `progress` the security gate was gating itself
- `progress` record the integrations close-out, the reverted merge, and the traps

**Chores**

- changelog pass
- changelog
- regenerate changelog again
- regenerate changelog
- regenerate changelog after merging main

## 2026-11-02

**Added**

- `tui` restore the three modules #249 dropped, with their wiring (#256)
- `tui` opencode batch two, six capabilities and five honest refusals (#249)
- `tui` the opencode-inspired batch, nine branches in one change (#241)
- `tui` pin a pane slot without losing the cycle (#229)
- `tui` a preferences registry, and settings that survive a restart (#231)
- `tui` a vertical tab rail, from the same layout the horizontal row uses (#230)
- `integrations` write Convex deployment env, and an addressable connection reference

**Fixed**

- `changelog` make the file independent of when it was regenerated
- `changelog` stop listing automated dependency bumps
- `integrations` follow the host theme, and stop iOS zooming the search field
- `integrations` keyboard-operable confirmation, visible transfer errors, and wrapping status
- `integrations` safe secret layout, real landmarks, and a sidebar that closes
- `integrations` show the real MSO logo, and activate the dead container query
- `integrations` WCAG contrast, 44px tap targets, and no em dashes in UI copy
- `convex` write env over HTTP with the deployment key, and fix the regional host

**Changed**

- `integrations` move the inlined assets out, back under the 220-line ratchet

**Tests**

- `integrations` check every inline script, not one greedy match

**Docs**

- `agent` the activity signal cannot be derived, and updatedAt inverts the truth

## 2026-11-01

**Added**

- `tui` /tabs as a table, with real activity and no invented idle (#226)
- `tui` mcp and context pane kinds, with an honest unknown (#225)
- `tui` /terminal hands the real terminal to a shell or a one-shot command (#224)
- `skills` add mso-agent-fleet for Orca + OpenCode fan-out (#217)
- `ci` three security scanners that actually run, and lanes that fail closed (#210)
- `tui` the panel is the default, and the banner lives in the transcript (#209)

**Fixed**

- `assets` refresh the wallpaper cache hashes, and gate them
- `tui` let the composer reservation shrink, so Esc really closes the menu (#223)
- `tui` stop the panel erasing the slash menu, and keep the banner ASCII art (#221)
- `security` validate the model half of a provider/model ref
- `security` read only .message from a caught error, never stringify it
- `ci` check out full history, or the changelog gate fails on every run
- `docs` collapse squash duplicates in the changelog instead of listing twice
- `ci` run the changelog gate in CI, where it was never running
- `docs` regenerate the changelog, and stop squash merges from re-breaking it
- `docs` regenerate the changelog after the #215 squash (#216)
- `security` one patched minimatch, a working scanner lane, and an honest perf baseline (#215)
- `tui` an approval prompt must leave the alternate screen, or it is erased before it is read (#213)

**Faster**

- `shell` re-encode the wallpapers without downscaling them
- `shell` ship artwork at the size it renders, not 256x256
- `shell` defer the lock curtain, keeping its timer eager

## 2026-10-31

**Added**

- `tui` install the print sink the last change forgot, and migrate the modules that still print (#206)
- `tui` a suspended panel really leaves the alternate screen, so an approval is readable (#205)
- `tui` mid-turn writes go into the panel, and prompts suspend it instead of fighting it (#204)
- `tui` the composer reports its height, so the panel stops guessing how much to reserve (#203)
- `tui` one print sink, so command output lands in the panel instead of on top of it (#202)
- `tui` a right-hand side pane for todos, the last diff and changed files (#198)
- `tui` mouse wheel scrolling and tab clicks, only inside the alternate screen (#197)
- `tui` a transcript viewport with a scrollbar, so the alternate screen has a reason (#193)
- `tui` an alternate screen behind a flag, with teardown on every exit path (#192)
- `tui` a tab row and a footer that stay put, painted through the frame writer (#191)
- `tui` a transcript model, because scrollback is the only transcript that exists (#187)

**Fixed**

- `tui` the two bugs a real pty found, and the test that found them (#201)
- `ci` apply the same parser workaround to the last two mock call sites (#196)
- `ci` stop the semgrep scan failing on a generic argument in a test mock (#195)

**Changed**

- `tui` paint the composer through a frame writer instead of appending (#189)

**Tests**

- `api` every route now has a test — 117 of 117
- `api` cover 30 more routes, and close the one fs route with no rate limit

**Docs**

- `tui` a handover for the panel track, so a pause costs nothing (#208)
- handover for the next session, plus the entry this session was missing
- `tui` name the four things between here and an alternate screen default (#199)

## 2026-10-30

**Added**

- `agent` /jobs, so background subagents are visible instead of fire and forget (#183)
- `tui` configurable keybinds, with the defaults kept byte-identical (#182)
- `agent` show the todo checklist in the TUI and in the status row (#179)

**Changed**

- `tui` share the cell and pane primitives instead of growing a second copy (#186)

**Tests**

- `api` lock the status-code contract on the routes where a dropped gate is an RCE
- `perf,api` prove the gate catches regressions, and restore the rationale the refactor dropped

**Docs**

- `tui` plan the retained renderer, M0 (#185)
- `migration` correct the "2.8x" claim that justified cancelling Phase 4
- `bench` the after-side comparison, and a status header that was no longer true

## 2026-10-29

**Added**

- `agent` fs_edit reports the diff it applied and can preview without writing (#178)
- `agent` a bounded pty_session tool, so an agent can drive an interactive process (#176)
- `agent` background subagents, so a parent can keep working in parallel (#175)
- `agent` surgical edit, content search, glob and a todo list (#173)
- `perf` hydration mark chain, and the LCP conclusion it overturns
- `tui` close the opencode TUI gap on the seams MSO already owns (#166)

**Fixed**

- `gates` make the full local gate match CI, fixing three real defects it exposed
- `perf` compare TBT only on the same machine, not just the same load
- `shell, gates` restore the artwork reveal rule, and make the instance guard actually read files (#171)
- `install` make bun install compile node-pty without a global node-gyp
- `api` restore the models provider name the route extraction dropped (#169)
- `build` restore the turbopackIgnore annotation the route extraction dropped

**Faster**

- `gate` run it in CI, and make the timing half load-aware
- `shell` take hidden app artwork off the layout and paint path (#167)
- close two eager leaks, cancel the island plan, budget from arithmetic
- `app-store` load RuntimeApp lazily so vaul leaves the first-load chunk

**Changed**

- `api` every route handler is a thin adapter, and lib is next-free
- `lib` drop static next/* imports, plus three measured perf findings

**Docs**

- `migration` Phase 5 edge-behaviour spike, verified with curl
- `progress` record Phase 2 completion, the bun install fix and the Phase 6 no-go
- `progress` record the perf gate and the numbers it retracted

**Chores**

- `gates` restore the CI-parity runner lost in the rebase
- `gates` re-add the 12-gate runner and regenerate the changelog

## 2026-10-28

**Added**

- `perf` phase 0 perceived-performance gate and migration baseline
- `cli` close the opencode parity gap on run/session/stats/pair/doctor --json/completion (#165)

**Docs**

- `agents` refresh AGENTS.md and add .mso/KNOWLEDGE.md for #154-#162 (#164)
- `antislop` design direction, agent pointer, and the R-10 glass audit (#163)

## 2026-10-27

**Added**

- `infra` collapse Convex into one provider with a real self-hosted kind

**Fixed**

- `copy` replace em dashes across user-visible strings (antislop R-02) (#162)
- `update` one Settings cue, no toast and no floating badge (#161)
- `build` keep Convex project linking out of Turbopack's traced filesystem

**Tests**

- `infra` make Convex fixtures unambiguously synthetic for the secret scanner
- `e2e` select the collapsed Convex card in the release journey

## 2026-10-26

**Docs**

- `license` switch to PolyForm Noncommercial and add per-repo references (#155)
