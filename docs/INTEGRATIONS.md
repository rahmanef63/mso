# Native Integrations

MSO owns a named-connection model, not one global API-key form per provider.
The browser, CLI and MCP tools call the same native services. No separate credential
application, package or plugin is required.

```text
Credential user                       MSO device role
  └─ Provider                           └─ Viewer / Operator / Owner
      └─ Named connection                   controls permission, not account choice
          ├─ Source / backend
          ├─ Authentication method + scope
          └─ Direct fields OR external routing identifiers
```

A credential user is a context for service accounts, **not a login or an access-control
boundary between MSO operators**. An authorized Owner or suitably scoped MCP client
can manage the profiles exposed to that MSO instance. Selecting a profile must never
silently select another user's key.

## Named accounts and deployments

One user can have `convex-cloud/admin`, `convex-cloud/mimin-production`,
`convex-cloud/mimin-staging`, and other deployments independently. Each connection
has a stable ID, display label, provider, source, authentication method, scope, and
revision. Changing a label is not changing the upstream identity.

Resolution is: explicit user → longest matching folder binding → default user.
Within that user: explicit connection → matching folder's provider binding → provider
default → sole connection. Several connections without an explicit/default selection
are ambiguous and refused. An explicit missing user/connection is never replaced by
a default from somewhere else. Compound direct operations pin resolved values for
their duration; concurrent work cannot mix two profiles partway through one operation.


### Integration Variables

Integration Variables are global, metadata-only aliases to an existing named connection,
for example JEV → credential-user / mcp / jev. This JEV alias is now a legacy/diagnostic MCP override; native Jev optimization uses the OpenRouter key from the shared AI Provider store. A variable stores only provider, user and
connection references; it never copies endpoint, API key, bearer token, OAuth bundle or
connection field values. Names use uppercase A-Z, 0-9 and underscore. integration_manage
owns variable.set / variable.delete, while integration_query with view=variables returns
only those safe references. User rename updates references. Deleting a referenced
user/connection is refused until the variable is removed or retargeted.

When a pre-variable v2 store already contains one unambiguous mcp/jev connection, the
upgrade projection seeds JEV in memory. An explicitly stored variable map, including an
explicit empty map, wins and is never silently re-seeded. This gives existing Jev installs
a safe default without hardcoding an operator/user ID.

### JEV decision plane observability

**Integrations → AI Providers** shows the JEV model and OpenRouter connection state from the same Settings AI credential SSOT, plus 1/7/30-day decision telemetry. Provider-reported JEV input/output tokens and cost are labeled **actual**; frontier-model calls/tokens/cost/latency avoided are separate **estimates** and are never presented as measured savings. The owner-only JEV Lab exposes decision definitions and bounded read-only test decisions without tool execution or credential exposure.

## Sources are not authentication methods

**MSO direct** stores owner-only local credential fields. **Composio** keeps the
provider's OAuth/API credentials upstream; MSO stores its connected-account ID,
auth-config ID, broker reference, toolkit, and lifecycle status. **Provider MCP**
returns the provider-owned MCP route and authorization instructions, rather than
pretending a local API key is an authenticated OAuth session.

A Composio project credential is itself a direct named connection under the same
credential user. Organization administration keys cannot substitute for that broker.
Hosted authorization validates the toolkit and auth scheme, requires an explicit
config when several match, and only creates a managed config with explicit approval.
The remote user ID uses an installation UUID and immutable profile UUID. External
account execution includes the exact connected-account ID, rechecks its identity,
and holds a short operation lease against concurrent deletion/relink/rotation.

Provider-MCP OAuth is completed in the provider's client. Returning that route does
not prove the external session is authorized, and MSO never falls back to a local key.

### Connect Cloudflare

For DNS inventory, choose **Cloudflare → MSO direct**. Create a
[user API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)
with Zone Read for the intended zones. Add DNS Edit only for DNS changes.
Paste the raw token in **API token**, with no `Bearer` prefix. Leave optional IDs
blank unless you intend to select a particular target. MSO checks the user
token and lists zones. A setup session error happens before those checks.

For the [Cloudflare API MCP server](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/),
choose **Cloudflare → Provider MCP**. The connection records the route. Add
the following example to a client that supports remote MCP and complete
Cloudflare OAuth in the browser. Review the requested permissions there.

```json
{
  "mcpServers": {
    "cloudflare-api": { "url": "https://mcp.cloudflare.com/mcp" }
  }
}
```

Cloudflare also documents bearer tokens for automation. Keep them in the
client's secret store. Never paste a credential into an MSO tool argument,
a setup URL or a chat message.

A read-only example for an existing OAuth client uses the Cloudflare MCP
`execute` tool. Replace the example domain with the one you manage.

```js
async () => {
  const response = await cloudflare.request({
    method: "GET", path: "/zones", query: { name: "example.com" }
  });
  return response.result.map(({ name, status }) => ({ name, status }));
}
```

When using Composio, verify the selected toolkit with an account read. An active
connection record alone cannot prove the upstream request will authenticate.

## Ownership and managed SI-Coder

MSO Integrations owns provider/account authority. Batonly owns project plans, task state,
project-to-connection bindings, QA and delivery evidence; it must not mirror provider secrets.
SI-Coder remains optional portable developer tooling. Its standalone store is unchanged.

The shell now exposes **Integrations** in Dock, Launchpad and the App Store, with a pinned
mobile shortcut. `/connections` opens the addressable shell window; `/integrations` remains
the standalone compatibility entrypoint for secure setup links and terminal workflows. Its same-origin
`/integrations/manager` document reuses the existing native service/form and nonce policy;
that internal document, `/integrations/embed`, and the compatibility alias `/integrations?embed=shell` permit same-origin framing. Other origins remain blocked.
Transfer and private setup fragment handoffs remain supported without copying field values.

Settings → MCP → **MSO Access → Project plugins** separates the available plugin catalog from installed project bindings.
Every project starts with no SI-Coder or Batonly plugin. Select one exact project, inspect its revision, then explicitly **Install to project** or **Uninstall**. Parent and sibling `.mcp.json` files are never inherited. Custom manifests remain browser-local declarations only. The catalog is not runtime authority; the selected project's `.mcp.json` is. Installed is deliberately **not** labelled verified; use `project_mcp_tools` and then `project_mcp_call` for real discovery/execution evidence.

For an MSO-managed SC binding, use `project_mcp_manage` with `plugin: "si-coder"` instead
of `url`, retaining the revision returned by `action: "inspect"`. The portable binding is:

```json
{"mcpServers":{"si-coder":{"plugin":"si-coder","credentialAuthority":"mso"}}}
```


Batonly uses the same project-install contract. Its project file stores only the reviewed plugin identity plus an exact private MSO connection reference; it does not duplicate the Batonly endpoint or access token:

```json
{"mcpServers":{"batonly":{"plugin":"batonly","credentialAuthority":"mso","integration":{"user":"owner","connection":"batonly-assistant"}}}}
```

The named `mcp` connection in Integrations must resolve to the reviewed Batonly endpoint before installation succeeds. Removing this binding affects only the selected project; it does not revoke the credential, delete Batonly data, or change another project.

The installed package is resolved by its declared package/bin identity, not the name of a
worktree directory. An unrelated system command named `sc` is never executed as SI-Coder.
This mode exposes reviewed workspace utilities and redirects supported SC account/catalog/
connection-status/verification functions to native MSO. Verification requires explicit
`user`, `provider`, and `connection`; there is no fallback to standalone SC accounts.
SC store mutations, import/export and unaudited flow execution are not exposed in managed
mode. Provider deployment operations continue through `integration_execute`; credentials
are neither copied nor silently synchronized. Standalone SC retains its complete own surface.

This is not an operating-system sandbox for installed code. Activating and calling a local
MCP still requires trust in the installed package and the existing MSO exec-scope approval.
The managed dispatch boundary prevents accidental use of SC's parallel credential workflow.

## Browser and ChatGPT

Open `/integrations`. Public instructions are readable before sign-in; an Owner
session is required to read/manage credential profiles or open their private forms.
Choose the credential user, provider, named connection, source and authentication.
The browser workbench uses the same master/detail navigation grammar as Settings.
Desktop uses the shared Settings sidebar/content measure tokens; compact windows turn the
same sidebar into an accessible drawer. Providers live under **Connections**. Visual
surfaces, accent, typography, radius and spacing come from the shared semantic token
contract, and the native iframe synchronizes those tokens from the active AppShell.
**AI Providers**, **Variables**, **Credential owners**, **Project routing**,
**Transfer & backup**, and **Add project MCP** live under **Manage**. The AI Providers tab
reuses the existing Alfa /api/config, /api/models/providers, /api/models, /api/models/test,
and /api/oauth/openai services as its single source of truth: active provider/model
selection, API-key updates, provider tests, OpenAI account authorization, custom-provider
creation and disconnect all use the same runtime/config store as Settings. It does not
create an Integrations copy of AI credentials. Section state stays selected when the
credential owner changes, and Transfer & backup renders in the detail pane instead of
replacing the navigation.
The secure credential-entry form remains an intentional drill-down from a connection.

When an agent needs external access, it must inspect Integrations before asking for a new
credential. Resolve the exact project/context → credential owner → provider → named
connection first. Only open setup when no suitable connection exists. Credential values
belong in the private setup/export surfaces, never chat or MCP tool arguments.

A direct named connection can also be **shared** to another credential user as a
read-only alias. The alias resolves the owner's current backing credential at use time,
so rotations propagate without copying a second plaintext value. Alias metadata can be
renamed or selected as that user's default, but credential edits and re-sharing are
refused. Backing connection/user deletion is blocked while dependents exist; **Unshare**
removes only the alias. User duplication materializes an incoming alias into an
independent direct connection: metadata-only by default, or values only with the
explicit `copyCredentials` opt-in. External linked identities are never copied into a
different profile.

The secure form is bound to an **existing direct connection**, not just a provider.
It displays official guidance, masked fields, show/hide, and Validate & save. Blank
fields preserve existing values. Keys go directly to the MSO HTTPS endpoint, never
through MCP tool arguments, chat messages, widget state or browser storage. Success,
expiry and navigation clear inputs. A failed provider check never replaces an old key.

`render_mso_page` with `/integrations` opens this same manager. Page v18 retains
resource aliases for older clients, initializes the standard MCP Apps bridge, and
uses the actual display mode returned by the host. Fullscreen fills the iframe's
available viewport instead of retaining an inline height cap. The host still controls
whether fullscreen is available and how large its viewport is.

Choose **Reopen secure setup** to request a new, blank form for the same
connection. A session closes on successful save or after ten minutes. An expired
form discards the draft. Reopening never resubmits it. Environment destinations
still require explicit confirmation. A missing authorization header can mean the
proxy did not forward it. Keep the header private and check the forwarding rule.

A connector that cached old tools must refresh to discover the new actions. A missing
action or private grant is an explicit recoverable error, not evidence of successful
setup. Opening an outer widget is not proof that its form or provider authorization works.

## Bounded provider operations

Use `integration_query` to resolve the intended credential owner, provider and
named connection. Then call `integration_execute` with exec scope, the three
identity fields, `operation`, `confirm: true` and an `arguments` object. With
`mso_integration`, choose the `execute` action. These operations use direct
connections. They do not inherit a CLI login from the host. The approval and
audit rules apply even when the selected operation reads metadata.

| Operation | Arguments | Effect or returned data |
| --- | --- | --- |
| `vercel.projects.list` | Optional `teamId` | Up to 100 project IDs, names, frameworks and aliases |
| `vercel.deployments.list` | `project`, optional `target` and `limit` | State, substate, error code, commit and author when available |
| `vercel.deployment.logs` | `deploymentId`, optional `limit` | Bounded build events with credential patterns masked |
| `vercel.deployment.redeploy` | `deploymentId`, `useBuildCache` | New deployment ID for the original project and environment |
| `vercel.env.presence` | `project`, `target` | Names, targets and types only |
| `vercel.env.upsertPublic` | `project`, `target`, `key`, `value` | Plain public configuration under a non-sensitive `PUBLIC_*` name |
| `vercel.env.secretSetup` | `project`, `target`, `key` | Private form for a sensitive production or preview variable |
| `vercel.domains.list` | `project` | Domain verification and configuration metadata |
| `convex.teams.list` | None | Accessible teams, or the single team ID for a team token |
| `convex.projects.list` | `team`, optional `cursor` and `limit` | Projects, production deployment names and a continuation cursor |
| `convex.project.create` | `team`, `name` | New project and production deployment |
| `convex.deployKey.create` | `deploymentName`, `name` | Saves a new deployment-only connection and returns its ID |
| `convex.env.secretSetup` | `deploymentName`, `key` | Private form for a secret variable on that deployment |
| `github.repo.access` | `owner`, `repo`, `expectedLogin`, optional numeric `repoId` | Verified login, repo ID, visibility, push permission, default branch, commit, tree and parents |
| `github.branch.push` | GitHub pins, `branch`, `bundlePath`, `bundleSha256` | Creates one new branch from a reviewed bundle and verifies its exact tip |
| `github.check.retry` | GitHub pins, `runId`, `jobId`, PR `number` for pull requests, optional `attempt` and `apply` | Preview or request one cancelled CI job retry |
| `github.pr.ready` | GitHub pins, `number` | Marks the matching draft ready after successful checks |
| `github.issue.create` | `owner`, `repo`, `title`, optional `body` and `labels` | Issue number, link and summary |
| `github.pr.create` | `owner`, `repo`, `title`, `head`, `base`, optional `body`, `draft` and GitHub pins | Pull request number, link and summary |
| `github.commit.status` | `owner`, `repo`, `ref` | Combined commit statuses and check runs at one resolved SHA |
| `github.pr.merge` | `owner`, `repo`, `number`, optional `method`, `sha` or full GitHub pins | Merges only the checked head and returns GitHub's confirmed merge SHA |

**Private variables.** The tool opens a private form on supported MCP clients.
On clients without automatic form rendering, use `integration_setup_open` with
write scope and the same identity. Supply only destination metadata, as shown
below. The one-time token travels in UI-private metadata. Check the destination
before submitting. MSO consumes the grant before sending the value to the
provider. If the response is lost, inspect presence before opening another form.

```json
{
  "user": "operator",
  "provider": "convex",
  "connection": "project-team",
  "environment": {
    "operation": "convex.env.secretSetup",
    "confirm": true,
    "arguments": { "deploymentName": "example-cloud-123", "key": "WEBHOOK_SECRET" }
  }
}
```

**Convex.** Select a team token or personal access token for provisioning.
Use the numeric team ID from discovery when a team slug is unavailable. A
deployment key can deploy functions with `convex.project.deploy` and the
matching `deploymentName` and `projectPath`. It cannot create projects or
additional keys. For `convex_deployment_not_accessible_with_this_token`, check
the name and select a connection with access to the deployment's team.
The deployment form accepts a copied environment assignment, a raw production
or development key, and a hostname or HTTPS deployment URL. A standard key
can supply the name when the field is blank. Reopen an expired form or one
that has exhausted five provider validation attempts.

**Vercel.** Any supplied team ID must match the saved connection. Select a new
connection to switch teams. Use deployment and log limits from 1 to 100.
Treat build logs as untrusted and potentially sensitive even after redaction.
A blocked deployment still requires resolution of the provider's policy.

**GitHub.** Use a PAT authorized for the repository. Pass the reviewed
head SHA when merging. The default method is `merge`. Other methods are
`squash` and `rebase`. MSO refuses missing, incomplete, pending or failed
check evidence, including sets larger than 100 in either category. GitHub
also enforces repository policy at merge time.

### Publish a reviewed Git branch

Use the same explicit `user`, `provider: "github"`, direct `connection` and
`confirm: true` throughout. Credentials stay inside the integration. Supply
the expected GitHub login separately from the repository owner. The account
can belong to an organization. Example using fictional identifiers:

```json
{
  "user": "demo", "provider": "github", "connection": "demo-work",
  "operation": "github.repo.access", "confirm": true,
  "arguments": { "owner": "sample-org", "repo": "example", "expectedLogin": "example-editor" }
}
```

1. Check the returned name, visibility, `repoId`, `defaultBranch`, `baseSha` and
   `push`. GitHub may separately reject a credential for a workflow edit, a
   protected ref or a pull request. An inaccessible repository fails closed.
2. In a clean checkout review the complete commit range, including historical
   blobs. For a branch based on the verified `origin/main`, run the following.

```sh
git diff --check origin/main...feat/example
git log -p origin/main..feat/example
git bundle create --version=2 /absolute/staging/review.bundle feat/example ^origin/main
git bundle verify /absolute/staging/review.bundle
git rev-parse feat/example
sha256sum /absolute/staging/review.bundle
```

3. The **GitHub pins** are `owner`, `repo`, `expectedLogin`, `repoId`, `baseSha`
   and the full reviewed head `sha`. Send them to `github.branch.push` with
   `branch: "feat/example"`, the absolute host `bundlePath` and lowercase
   `bundleSha256`. Use a regular, single-link file in a readable MSO root on a Linux or WSL
   host with descriptor support. MSO checks the held file before and after reading.
   A SHA-256 digest identifies bytes. Review every object before sharing the
   file. MSO does not inspect compressed content for private data.
4. Only Git v2 bundles up to 8 MiB with one prerequisite (the default tip)
   and one new branch are supported. Use lowercase slash-separated names
   such as `feat/example`, with letters, digits, hyphens or underscores.
   The Git server receives a create-only command. No force, delete or update
   is available. Same-tip retries verify the existing ref. A different tip
   stops the request. `verified` records exact read-back. `created: null`
   means the ref was verified without a complete creation acknowledgement.
   After a transport error check the remote ref before retrying.
5. Send the same pins to `github.pr.create` with `title`, `head: "feat/example"`,
   `base: "main"` and `draft: true`. Verify the returned number and SHA.
   Check `github.commit.status` against the exact SHA and expected job list.
   Inspect any review requirements. A status query cannot predict jobs that
   have yet to register. Use `github.pr.ready` with the pins and PR number
   only when authorized. Use `github.pr.merge` separately after approval,
   with the same pins, PR number and `method: "merge"`.
6. The guarded path checks identity, repository, default base, head, source
   repo and every reported check again. It refuses skipped and neutral runs,
   and requires a clean merge state. GitHub enforces the expected head in its
   merge request. Base checks and draft operations are separate API calls.
   Inspect the resulting `github.repo.access` parents and tree after merge.
   Existing unpinned issue, PR and status calls retain their original contract.

**Cancelled CI jobs.** Read `runId` and `jobId` from `github.commit.status`.
For a cancelled job in `.github/workflows/ci.yml`, preview `github.check.retry`
with the pins and IDs. Include the PR number, or omit it only for a push to
the current default tip. Check the cancellation reason and ensure retry is
authorized. To request the retry send the returned `attempt` with `apply: true`.
GitHub may also rerun dependent jobs. This requires Actions write access.
MSO never starts a new workflow or enables debug logging. A receipt confirms
the request only. Recheck the SHA and every job before proceeding.

## Convex deployment snapshots

The Svelte Integrations window exposes **Convex snapshots** to device Owners. Select
an explicit credential owner and direct Convex Cloud team-token or personal-token
connection, then export a named deployment. The panel shows saved inventories,
table counts and archive hashes; archive contents remain on the MSO host. Selecting
a credential owner chooses service-account context, not a separate human tenancy.

Prepare an import into a different, empty deployment. Preparation first saves a
destination backup, then uploads with Convex `requireEmpty`. Submission requires
typing the exact destination name. Imports bind to the owner's immutable identity
and the destination connection's identity and revision. A changed connection requires
a new preview. Self-hosted Convex and routed broker connections are unsupported.

Saved jobs recover through **Check import status** after closing the window or
reloading. An uncertain submission cannot be retried; the durable host journal and
provider status must resolve its outcome. **Verify retention** compares every
component table's counts, IDs and canonical contents, plus stored file hashes.
This copies deployment data; it does not change application URLs, credentials or DNS.

The native operations are `convex.snapshot.list`, `convex.snapshot.export`,
`convex.snapshot.prepare`, `convex.snapshot.commit`, `convex.snapshot.status` and
`convex.snapshot.verify`, through the existing Owner-authorized integrations route
and `integration_execute`. They accept connection references and snapshot/job IDs,
never credential values or archive bytes. The host stores private archives beside
the integration store in `convex-snapshots`; shared filesystem credential guards
exclude that directory and its canonical aliases, including a custom `OS_INFRA_STORE`.

## MSO Chat / Agent

`/integrations` is the primary product-facing slash command in MSO Chat/Agent. With no arguments it opens the same Finder-style native Integrations manager; explicit CLI-style arguments are passed through for advanced use. `/provider` and `/providers` remain executable compatibility aliases but are intentionally hidden from slash discovery so credential setup has one canonical name.

```text
/integrations
  → Credential user → Provider → Named connection → Source/Auth → Actions
```

Credential values still enter only through the private setup flow; the Agent conversation and slash-command payload never carry provider secrets.

### Local SI-Coder migration

When a verified `si-coder-agent` package is present at `~/.local/bin/sc`, `mso integrations` automatically detects its **metadata-only** Integration Bundle and shows **Import from SI-Coder** in Transfer. Detection is read-only; applying the preview is an explicit create-only action. Existing MSO identities are preserved. Direct credential values are never copied silently; move them with the encrypted bundle/private transfer flow. MSO remains fully standalone when SC is absent. The equivalent explicit command is `mso integrations import-sc`.

## CLI

Bare `mso integrations` is an MSO-native Finder-style alternate-screen application. It repaints one complete terminal frame by absolute cursor position, uses terminal-cell-aware width calculation, and reserves the rightmost physical cell to avoid Windows Terminal/SSH wrap drift. Borders are one continuous `─/│` grid; there are no placeholder columns.

```text
 MSO  Integrations                                      rahmanfakhr / hostinger / default
 SECTIONS   1:Connections   2:Users   3:Providers   4:Transfer
 PATH       MSO › Connections › rahmanfakhr › Hostinger › Hostinger account
 FILTER     / to filter current column

┌──────────────────────┬──────────────────────┬──────────────────────┬──────────────────────┐
│ Connections          │ rahmanfakhr         │ Hostinger            │ Hostinger account    │
├──────────────────────┼──────────────────────┼──────────────────────┼──────────────────────┤
│ › rahmanfakhr        │ › Hostinger         │ › Hostinger account  │ · Set credentials    │
│                      │   GitHub             │   Mail production    │ · Verify             │
│                      │   Convex Cloud       │                      │ · Route              │
└──────────────────────┴──────────────────────┴──────────────────────┴──────────────────────┘
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ INSPECTOR  Verify — live API/auth status                                                   │
│ Connection: Hostinger account · Source: direct · Scope: account · State: verified          │
└────────────────────────────────────────────────────────────────────────────────────────────┘
 ↑↓ move  ←→ columns  Enter open/run  / filter  V verify  R route  S setup  D default  ? help
```

Responsive rules are terminal-column based: `>=132` shows up to four Finder panes, `92–131` three, `68–91` two, and `<68` the deepest pane only. Fewer actual ancestry panes render fewer columns instead of blank placeholders; PATH keeps omitted ancestry visible. The lower Inspector becomes Result after an operation and then returns to metadata preview on the next navigation input.

Keyboard navigation: `↑/↓` moves in the active pane; `→`, Tab or Enter opens a branch; `←`/Esc returns exactly one level; `/` enters filter mode and only filters the active pane; `1–4` switch sections; `V/R/S/D/N` verify, route, secure setup, make default, and create a connection when the context supports them; `E/I` open transfer export/import; `?` shows help; Ctrl-D exits. Selection and filter text are remembered per Finder layer while the process remains open.

The Inspector contains only labels, IDs, source/backend, auth method, scope, state, configured-field counts, guidance/reference metadata and redacted operation results. Credential values never enter the Finder model, frame buffer, temp config, argv, logs or MCP arguments. Direct secret entry remains in the private setup form. Composio authorization remains provider-hosted.

Connections extend through **user → provider → named connection → actions**. New connection creation extends through **source/backend → authentication method → create**. User lifecycle, provider catalog, folder resolution, JSON transfer and Hostinger Mail are part of the same Finder navigation model. Hostinger Mail actions show bounded/redacted results in the Result inspector instead of dumping raw JSON into terminal scrollback.

Explicit commands remain stable for scripts and agents, and a bare non-TTY invocation still returns the machine-readable snapshot:

```sh
mso integrations create-user rahman "Rahman"
mso integrations request rahman convex-cloud
mso integrations create-connection rahman convex-cloud mimin-production direct deployment
mso integrations connections rahman convex-cloud
mso integrations setup rahman convex-cloud mimin-production
mso integrations verify rahman convex-cloud mimin-production
mso integrations resolve rahman convex-cloud mimin-production
mso integrations | jq
```

`setup` prints a private ten-minute fragment URL only in an interactive terminal. Do not paste it into chat or logs. `mso provider setup <provider> <user> <connection>` remains a compatibility entrypoint to the same flow.

Metadata changes still use the native confirmed management API:

```sh
mso integrations manage '{"action":"folder.map","user":"rahman","path":"/absolute/project","provider":"convex-cloud","connection":"mimin-staging","confirm":true}'
mso integrations which /absolute/project
mso integrations execute '{"user":"rahman","provider":"dokploy","connection":"production","operation":"dokploy.projects.list","confirm":true}'
```

## Machine tools and operation coverage

`integration_query` reads catalog/users/connections/Integration Variables, resolves an
identity, and returns source-aware setup instructions. `view=broker` requires explicit
`user`, `provider=composio` and `connection`; it reads at most50 Connect tool descriptors
or Platform connected-account metadata rows using that exact key. Follow `nextCursor` with
`cursor` until `complete=true`. No account credential/state blob or raw provider error
is returned. This read works without creating a Git workspace and does not authorize
Composio tool execution. Connect keys stay on `connect.composio.dev/mcp`; Platform keys stay on the Platform
API. Organization inventory requires project selection and is refused. `integration_manage` performs
confirmed user, connection, Integration Variable, folder-binding, credential-deletion or
hosted-authorization actions.
`integration_execute` takes explicit user/provider/connection and returns a route,
verifies that connection, performs supported bounded direct operations, executes
a toolkit-matching Composio tool using its exact connected account, or calls one exact
tool on a named direct `mcp` connection through `mcp.tool`. `mcp.tools.list` exposes the
downstream tool catalog after the connection allowlist is applied. The bearer credential
is resolved inside the transport and never appears in model/tool arguments.
`integration_setup_open` requires `user`, `provider` and `connection`; optional `method`
must match the connection. Its private grant exists only in result `_meta` for the UI.

Existing Dokploy, Cloudflare and Hostinger MCP tools now accept `user`, `connection`
and `cwd` and use the same resolver. Their owner HTTP routes also accept this selection.
The compatibility provider APIs operate on a resolved connection, not a parallel store.
New native provider operations must reuse this resolver rather than read unscoped keys.

SI-Coder's runtime **custom-provider definition CRUD** is intentionally not mirrored
into MSO's reviewed execution catalog yet. MSO's provider IDs are also operation guards:
turning arbitrary metadata into executable providers would weaken the bounded-tool
contract. Custom provider schema editing therefore remains SC-owned until MSO has a
separate metadata-only dynamic registry whose entries cannot acquire network/exec
capabilities implicitly. This is a deliberate safety boundary, not a hidden or fake
browser control.

The twelve native service definitions provide credential setup and verification.
This release does **not** add every service's entire API or replace provider-owned
OAuth clients. Explicit direct execution covers Dokploy project listing/ensure,
Cloudflare zone listing/DNS upsert, and Hostinger DNS upsert. Composio tool execution
is generic but restricted to the selected toolkit, active account and exec permission.
Named direct MCP execution is likewise restricted to the selected endpoint/token and its
optional exact `allowedTools` list; it is not an arbitrary URL/request escape hatch.
`custom-api.request` is the one generic request, and it is bound to the address, header
and methods an owner saved. See [MCP servers and custom APIs](#mcp-servers-and-custom-apis).

## Existing-data migration and concurrency

The protected store remains `OS_INFRA_STORE`, defaulting to
`~/.mso/private/infra-providers.json`. Reads project a v1 provider-only file into a
`legacy` profile without rewriting it. On the first successful mutation, MSO saves
an exact 0600 `<store>.v1-backup.json`, then atomically writes version 2. If both
Composio key types or both Convex auth methods were configured, they become separate
connections; the previous effective preference remains the default. Unknown or
malformed legacy data fails closed for review rather than being discarded.

No other application's store is imported automatically. Restore a backup only after
reviewing newer v2 changes; restoring old bytes is not a merge and would discard those
newer records. Stale forms carry connection UID/revision and cannot overwrite a
concurrently rotated, deleted or recreated identity. Deleting a folder-bound connection
or a Composio broker with linked dependants is refused until its references are handled.

## Security and verification limits

Credentials use protected filesystem permissions, atomic replacement and cross-process
locks. **This is not encryption at rest** and cannot protect against a compromised
owner/root account. Machine metadata schemas reject secret-shaped inputs recursively.

A setup token is a short-lived delegated write capability, not a separate cookie login.
Its hash is stored with the issuing principal and exact connection, with a ten-minute
expiry, bounded attempts, strict request sizes/Origins, and single-use successful save.
The bearer must remain private; requiring the Owner cookie inside a third-party iframe
would break the deliberate cookie-less secret submission boundary.

Tests cover legacy migration/backup, cross-user multi-deployment selection, actual
provider-client credential routing, folder/default precedence, external-source refusal,
confirmation/secret rejection, hosted identity/leases, stale setup grants, replay,
CLI/API/MCP parity and desktop/mobile/fullscreen browser behavior using synthetic data.
A real provider OAuth authorization or a user's save inside the actual ChatGPT host
is a separate user-authorized verification step, not implied by unit tests.

Official contracts: [MCP Apps](https://github.com/modelcontextprotocol/ext-apps),
[OpenAI plugin UI](https://developers.openai.com/plugins/reference), and
[Composio connected accounts](https://docs.composio.dev/docs/auth-configuration/connected-accounts).

## Move identities between standalone projects

Open **Integrations sidebar → Transfer & backup** or `/integrations?transfer=1`.

- **Encrypted JSON** is the default/recommended backup and may carry selected direct
  credential values behind a separate backup passphrase.
- **Metadata JSON** never contains credential values.
- **Raw JSON** and **.env** are deliberate plaintext exports. They are Owner-only and
  require the current MSO owner password. The server issues a 90-second, one-time grant
  bound to the selected connection tree; the grant is consumed by one download and the
  password is not stored in the export state or audit log.
- **All connections / Custom selection…** uses a checkbox tree of credential owner →
  provider → named connection. Raw formats include direct stored values only; external
  OAuth/provider sessions are never converted into local secrets.

Imports remain preview-first, create-only, unverified, and never overwrite existing
connections or silently change defaults/folder bindings. **Share linked access** keeps
one owner/backing secret; **Copy to another owner** creates an independent connection
and copies direct values only when explicitly selected. See [Integration Bundle v1]
(INTEGRATION-PORTABILITY.md) for portable bundle details.

## Hostinger Mail API

Hostinger is one provider with two direct connection methods:

- **Account API token** — existing Hostinger account credential. It can keep serving VPS/DNS and can enumerate Mail API orders when that account has Hostinger Email.
- **Scoped Mail API token** — a dedicated named connection bound to one Hostinger mail order. Store the Mail API token together with that order ID; MSO refuses a different order at execution time.

The native connection executor supports read-only mail-order/plan/resource/log operations plus reviewed non-secret mailbox management for aliases, forwarders, autoreplies, catch-alls and mailbox deletion. Mailbox creation/password rotation, webhook creation/regeneration, and Mail API-token creation are deliberately not accepted through model/tool JSON because those operations create or consume secret values. Use a private Hostinger/browser flow for those secrets.

Official reference: <https://developers.hostinger.com/> → **Mail**. The API documents Mail Orders, Mailboxes, Aliases, Autoreplies, Forwarders, Catchalls, Webhooks, API Tokens and Logs under `/api/mail/v1`.

## Telegram and Discord for Channels

Telegram and Discord are native direct Integration providers used by MSO Channels. Channel configuration never stores bot credentials.

Telegram direct connections store the Bot API token plus an optional webhook secret. Verification uses Bot API `getMe`; the webhook secret becomes mandatory only when the connection is used for inbound Channels delivery.

Discord direct connections store the bot token and may also store the non-secret application ID and Interactions Ed25519 public key. Verification uses Discord REST bot identity. The public key is required before signed Discord Interactions can be accepted. Gateway event ingestion is intentionally not implied by a verified Discord connection.

The Channels application resolves an exact credential user + named connection. If no compatible connection exists, setup remains in Integrations rather than exposing a token field inside Channels. See [CHANNELS.md](./CHANNELS.md).


## MCP servers and custom APIs

| Provider | What it reaches | How it signs in |
| --- | --- | --- |
| Custom MCP (`mcp`) | Any public HTTPS MCP server you name | Access token, OAuth sign-in, or no credential for an open server |
| ElevenLabs MCP (`elevenlabs-mcp`) | [ElevenLabs' hosted server](https://elevenlabs.io/docs/agents-platform/operate/hosted-mcp), global or a data-residency region | OAuth sign-in only |
| OpenAI Docs MCP (`openai-mcp`) | [OpenAI's public documentation server](https://developers.openai.com/learn/docs-mcp) | No credential. It cannot reach an OpenAI account |
| Custom API (`custom-api`) | One public HTTPS address you name | API key in the header you choose |

The two vendor entries have fixed addresses. All three MCP entries use `mcp.tools.list`
and `mcp.tool`, with the same optional `allowedTools` list. For the Custom MCP token
method, `headerName` sends the token in another credential header than `Authorization`.

**OAuth sign-in.** Save the connection, choose **Sign in**, check the host MSO shows, and
approve access there. MSO reads the server's published OAuth details, requires PKCE S256,
and identifies itself with a public client document or by dynamic registration. The
connection renews its token when the server allows it. `mcp.disconnect` deletes MSO's
tokens; it does not remove MSO from the service's own account settings. Sign-in needs:

- an Owner on the installation's own address, with `OS_PUBLIC_ORIGIN` set to a public HTTPS origin;
- that address reachable by the sign-in service, which may fetch
  `/api/integrations/mcp/client-metadata`. The document holds no secret.

Tokens are never exported, moved or shared with another credential user. A server that
accepts only pre-registered apps cannot be used this way; use an access token.

**Custom API.** `custom-api.request` takes `{ method, path, query, body }`. MSO refuses a
path that leaves the saved address, a method the owner did not allow (blank allows GET
only) and private network addresses, and does not follow redirects. Requests may hold
64 KiB and answers are cut at 256 KiB. The key is removed from answers. Without a test
path the connection is saved unverified. As with `mcp.tool`, arguments with a
secret-shaped name such as `token` or `password` are refused, so an API that needs such a
body field cannot be called.

## Native Google OAuth: Search Console and GA4

MSO can own Google authorization directly; Composio is optional, not required.
Configure a same-owner `google-oauth-app` once through private setup, then bind
`google-search-console` or `google-analytics` named connections and authorize the
intended account in the native Owner browser. These private reporting APIs are
OAuth-only in this slice; an API key or GA measurement ID is not a substitute.

`mso integrations authorize <user> <provider> <connection>` opens the native
consent entrypoint without returning an OAuth code or state. Google web callback
routes are browser-bound protocol controls, unlike device-code provider flows.
The existing generic `integration_execute` exposes schema-listed read operations,
verification, app binding and local disconnect. No per-provider global MCP tool
or parallel credential store is added.

App configuration is not verified account access. Native Google user grants are
never shared, copied to another owner or exported, including encrypted/raw
credential formats. Read [Native Google integrations](./INTEGRATIONS-NATIVE-GOOGLE.md)
for setup, states, operations, security and the remaining Composio-class parity roadmap.
