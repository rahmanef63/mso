# Disposable agent browser: a local pilot, not a service

This pilot adds a typed action surface for an operator-controlled, non-sensitive test page. The human Browser app, Camoufox service and its profiles are unchanged. No part attaches to an existing browser, installs a daemon or registers a new MCP tool.

## Run it against a page you own

Use the repository's Playwright development dependency and a compatible Chromium build, as a non-root user with Chromium sandbox support. Start with a synthetic HTTP fixture bound to loopback. Point the launcher at an operator-maintained policy file **outside the agent's write-accessible roots**:

```json
{
  "origins": ["http://127.0.0.1:4101"],
  "controls": {
    "next": {"role":"button","name":"Next","action":"click"},
    "query": {"role":"textbox","name":"Query","action":"type"},
    "report": {"role":"link","name":"Download report","action":"download"}
  },
  "artifactRoot": "/path/to/operator-owned-private-output",
  "timeoutMs": 5000
}
```

The policy must match the actual accessible roles and names. `artifactRoot` must already exist and be private if the policy permits downloads. Mark a non-sensitive, non-input status region on the fixture, for example `<output data-mso-agent-observe>Ready</output>`. Snapshots return *only* those opted-in regions and the names of available controls, not the body, arbitrary HTML, screenshots or form values.

```sh
node scripts/mso-browser-local.mjs /path/to/policy.json
```

Send one JSON object per line on stdin. Read the full next line on stdout before sending a dependent operation:

```json
{"op":"open","url":"http://127.0.0.1:4101/demo"}
```

Copy the actual `tabId` and `revision` from its response; they change across tabs or snapshots. The following placeholders are **not** real tokens:

```json
{"op":"click","tabId":"<tab>","revision":"<revision-from-open>","target":"next","id":"step-1"}
{"op":"type","tabId":"<tab>","revision":"<revision-from-click>","target":"query","text":"demo","id":"step-2"}
{"op":"snapshot","tabId":"<tab>"}
```

Other operations: `list` returns only that session's tab IDs; `navigate` requires a fresh revision, URL and action ID; `close` requires a tab, revision and action ID. `download` clicks a specifically approved control and waits for the bound URL's completed stream (not just a started event). The reply contains its artifact ID, byte count, SHA-256, and, in the stdio launcher, a separate `stored:true` *after* writing. For a link, the file URL is the target href. A button requires an exact operator-provided `downloadUrl`; `expectedSha256` on either kind of control optionally enforces a known file's integrity. Do not infer a visually correct image/video, a Drive upload or a remote commit from a local receipt. The launcher creates a private child directory with files named by artifact ID, never by a supplied path or browser filename.

The same submitted mutation ID cannot click/type twice. The response includes `outcome:not_started|unknown|applied` on errors. If observation fails after an action, request a fresh snapshot, not another click. A duplicate ID for the same intent returns the original outcome and any retained artifact receipt; using it with a different input/tab/operation returns an error, not another tab's information. Closing or revoking a session invalidates those receipts. Identifiers are not a host authentication system.

## Operator pause and limits

- For a supervised Linux process, `--headed --operator-fd3` allows an *independent, supervisor-owned* input descriptor 3 with newline-delimited `pause` / `resume`; do **not** hand this descriptor or the launcher shell to the model. The agent-facing stdin implements neither operation. There is no network listener, CDP endpoint or VNC credential.
- An idle pause freezes agent operations while retaining that headed fixture window for the operator. If an action is in flight, the disposable context closes instead; its outcome can be unknown. A detected credential/challenge page pauses rather than attempting a login or interacting with the challenge. Resuming always starts a new empty context. It does not resume an authenticated tab: this deliberately differs from OpenBot.
- No preexisting profiles, auth headers or cookies are forwarded. The fixture bridge forwards only anonymous GET/HEAD requests to exact trusted origins, disables service workers, subframes and browser WebSockets, and refuses redirects. The resource budgets are 8 MiB per response/artifact and 32 MiB transferred per context. These guard intercepted requests; they are **not** an OS egress firewall or a guarantee on total browser memory/disk.
- Limit each run to 4 tabs, 16 queued calls, 512 submitted actions and 4 retained artifacts. Close stdin when done. Use a hard runtime limit in the trusted process supervisor for startup, idle life and shutdown; command deadlines are not a driver-kill guarantee.
- This is **process/closure isolation for local cooperative fixture workers**, not tenant/principal authentication or protection against other programs with shell access as the same Unix user. On any public/authenticated account or multi-tenant MSO deployment: first provide enforced process/egress isolation, trusted server-side identity and lease revocation, auditable permissions and a dedicated operator UI. Do not expose the stdio protocol as an unauthenticated service or share the personal Browser app.

## Register a one-shot test function

The [optional example project](../../examples/agent-browser-project/README.md) exposes a fixed, synthetic journey through MSO's existing project-function contract. Its one-shot process does not grant or persist an interactive Concept Agent browser.

## What remains for a real Concept Agent

This branch deliberately does **not** widen the `mso-readonly` profile. Its schema and runtime in
[`profile-schema.ts`](../../lib/agent/profile-schema.ts) and [`profile-runtime.ts`](../../lib/agent/profile-runtime.ts)
currently filter an explicit list of read-scoped tools. Clicks, text entry and externally visible downloads must not be relabeled as read.

Before implementing multi-turn access to authenticated sites:

1. Introduce a new **opt-in** profile capability with an explicit allowlist of sites and actions. Keep existing profiles unchanged. The host must derive actor, tenant, profile version and run/lease from live authorization, never from model arguments. Reject two agent workers presenting the same identity unless the host can distinguish them.
2. Route the typed capability through [the canonical tool catalog](../../lib/mcp/tools.ts), transport scopes, exact tool/target checks and sanitized audit events. The optional project demo uses the documented [service-token constraints](../../lib/mcp/service-token.ts); this is **not** a shortcut for giving Concept shell execution.
3. Run a dedicated browser broker under a separate service identity with confined process, network, ephemeral profile and artifact storage. Keep human Camoufox/noVNC unchanged. Add owner-authenticated pause/resume/revoke UI separate from the human [Browser app](../../frontend/svelte/src/lib/runtime-apps/CamoufoxApp.svelte), with a visible tab owner and lease lifetime. Test both Bun and Rust-host paths where they proxy the new entry point.
4. Verify negative and positive paths on a synthetic tenant before a pilot: unauthorized/no-grant, tenant and tab mismatch, expired revision, live revocation while queued/dispatched, stale or wrong-file receipt, OS-sandbox refusal, pause and recovery, and driver crash cleanup. Then exercise the exact Concept Agent entry point with its *own* grant, preserving a known-version rollback. An exec-scoped project function, an isolated Playwright result or a successful host health probe is not evidence that this final path works.

## Verification

```sh
node --test scripts/agent-browser-transport.test.mjs scripts/agent-browser-project.test.mjs scripts/camoufox-page-kit-reliability.test.mjs
node scripts/e2e/agent-browser-local-contract.cjs
node scripts/e2e/agent-browser-local-real.cjs
```

The transport test uses real HTTP **on loopback** and a Playwright transport double; the contract program uses a synthetic browser. Only the last command can establish actual browser rendering/interaction on the chosen engine. Distinguish a missing browser executable or unsupported kernel sandbox from a successful browser run. The local runner additionally needs the repository's Playwright package/browser installed. No test here proves the live MSO host, concept-agent UI, a private authenticated workflow or restart persistence.
