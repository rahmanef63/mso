<script lang="ts">
  import {
    ApiError,
    PROJECT_MCP_HOST,
    PROJECT_MCP_MAX_SERVERS,
    applyProjectMcp,
    inspectProjectMcp,
    isValidProjectMcpAlias,
    normalizeProjectMcpUrl,
    type ProjectMcpInspect,
    type ProjectMcpMutation,
    type ProjectMcpPluginId,
  } from "./settings-extra-api.ts";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let isOwner = $derived(role === "owner");
  let project = $state(PROJECT_MCP_HOST);
  let inspected = $state<ProjectMcpInspect | null>(null);
  /** The target `inspected` describes. Writes go here, whatever the field says now. */
  let target = $state("");
  let loading = $state(false);
  let busy = $state(false);
  let loadError = $state<string | null>(null);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  let serverAlias = $state("");
  let serverUrl = $state("");
  let serverPlugin = $state<"" | ProjectMcpPluginId>("");
  let credentialUser = $state("");
  let credentialConnection = $state("");
  let pendingDelete = $state<string | null>(null);

  let atCapacity = $derived((inspected?.servers.length ?? 0) >= PROJECT_MCP_MAX_SERVERS);

  function formatError(err: unknown, fallback: string): string {
    return err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback;
  }

  async function inspect(requested = project.trim()) {
    if (!isOwner) return;
    loading = true;
    pendingDelete = null;
    loadError = null;
    error = null;
    try {
      inspected = await inspectProjectMcp(requested, new AbortController().signal);
      target = requested;
    } catch (err) {
      inspected = null;
      loadError = formatError(err, "Could not inspect project MCP servers.");
    } finally {
      loading = false;
    }
  }

  async function mutate(mutation: ProjectMcpMutation, success: string): Promise<boolean> {
    if (!isOwner || !inspected || busy) return false;
    busy = true;
    error = null;
    notice = null;
    try {
      const next = await applyProjectMcp(
        { project: target, revision: inspected.revision, mutation },
        new AbortController().signal,
      );
      // A mutation that cannot re-read returns an empty revision; re-inspect so the
      // next write can never run against a stale revision.
      inspected = next.revision ? next : null;
      notice = success;
      if (!next.revision) await inspect(target);
      return true;
    } catch (err) {
      error = formatError(err, "Could not update project MCP servers.");
      return false;
    } finally {
      busy = false;
    }
  }

  async function handleUpsert(event: SubmitEvent) {
    event.preventDefault();
    if (!isOwner || busy) return;
    const alias = serverAlias.trim();
    if (!isValidProjectMcpAlias(alias)) {
      error = "Server alias must be 1 to 64 letters, numbers, dots, dashes, or underscores.";
      return;
    }
    let saved: boolean;
    if (serverPlugin) {
      if (serverPlugin === "batonly" && (!credentialUser.trim() || !credentialConnection.trim())) {
        error = "Batonly needs an exact credential user and connection.";
        return;
      }
      saved = await mutate(
        {
          action: "upsert",
          server: alias,
          plugin: serverPlugin,
          ...(credentialUser.trim() ? { user: credentialUser.trim() } : {}),
          ...(credentialConnection.trim() ? { connection: credentialConnection.trim() } : {}),
        },
        `Saved ${alias} from the reviewed plugin catalog.`,
      );
    } else {
      const url = normalizeProjectMcpUrl(serverUrl);
      if (!url) {
        error = "Enter an https endpoint without credentials, a query string, or a fragment.";
        return;
      }
      saved = await mutate(
        {
          action: "upsert",
          server: alias,
          url,
          ...(credentialUser.trim() ? { user: credentialUser.trim() } : {}),
          ...(credentialConnection.trim() ? { connection: credentialConnection.trim() } : {}),
        },
        `Saved ${alias}.`,
      );
    }
    if (!saved) return;
    serverAlias = "";
    serverUrl = "";
    serverPlugin = "";
    credentialUser = "";
    credentialConnection = "";
  }

  async function handleDelete(alias: string) {
    pendingDelete = null;
    await mutate({ action: "delete", server: alias }, `Removed ${alias}.`);
  }
</script>

<div class="settings-card" data-project-mcp-state={loading ? "loading" : inspected ? "ready" : "idle"}>
  <div class="head-row">
    <h3 class="card-heading">Project MCP Servers</h3>
    {#if inspected}
      <span class="pill">{inspected.servers.length} / {PROJECT_MCP_MAX_SERVERS}</span>
    {/if}
  </div>
  <p class="status-msg">
    Bindings declared in a project's .mcp.json. Use @host for servers installed on this MSO host.
    Config, environment, headers, and credentials stay server-side; only aliases and transports
    are shown. Mutations require the revision from the last inspect.
  </p>

  {#if !isOwner}
    <p class="feedback pending">Owner role is required to manage project MCP servers.</p>
  {:else}
    <div class="field-grid">
      <div class="field">
        <label for="project-mcp-target">Project</label>
        <input
          id="project-mcp-target"
          type="text"
          bind:value={project}
          disabled={loading || busy}
          placeholder="@host or an exact project id"
        />
      </div>
      <div class="action-row">
        <button type="button" disabled={loading || busy || !project.trim()} onclick={() => void inspect()}>
          {loading ? "Inspecting..." : inspected ? "Re-inspect" : "Inspect"}
        </button>
      </div>
    </div>

    {#if loadError}
      <p class="feedback error" role="alert">{loadError}</p>
    {/if}
    {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}

    {#if inspected}
      <p class="status-msg">
        Target: <code>{target}</code>. Scope: <code>{inspected.installationScope}</code>{#if inspected.project} ({inspected.project}){/if}.
        Revision <code>{inspected.revision.slice(0, 12)}</code>.
      </p>

      {#if inspected.servers.length === 0}
        <p class="status-msg">No MCP servers declared for this target.</p>
      {:else}
        <ul class="item-list" aria-label="Project MCP servers">
          {#each inspected.servers as server (server.name)}
            <li class="item-row">
              <div class="item-copy">
                <div class="badge-row">
                  <strong>{server.name}</strong>
                  <span class="pill">{server.transport}</span>
                  <span class="pill" data-tone={server.auth === "none" ? "warn" : "ok"}>{server.auth}</span>
                  {#if server.plugin}<span class="pill">{server.plugin}</span>{/if}
                </div>
                {#if server.credentialAuthority}
                  <span class="meta-line">Credentials: {server.credentialAuthority}</span>
                {/if}
              </div>
              {#if pendingDelete === server.name}
                <div class="action-row">
                  <button type="button" class="danger" disabled={busy} onclick={() => void handleDelete(server.name)}>
                    {busy ? "Removing..." : "Confirm remove"}
                  </button>
                  <button type="button" disabled={busy} onclick={() => { pendingDelete = null; }}>Cancel</button>
                </div>
              {:else}
                <button type="button" class="danger" disabled={busy} onclick={() => { pendingDelete = server.name; }}>
                  Remove
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      {#if atCapacity}
        <p class="status-msg">This target already holds the maximum of {PROJECT_MCP_MAX_SERVERS} MCP servers. Remove one before adding another.</p>
      {:else}
        <form class="field-grid" onsubmit={(e) => void handleUpsert(e)} novalidate>
          <div class="field">
            <label for="project-mcp-alias">Server alias</label>
            <input id="project-mcp-alias" type="text" maxlength={64} bind:value={serverAlias} disabled={busy} placeholder="sqlite" required />
          </div>
          <div class="field">
            <label for="project-mcp-plugin">Reviewed plugin (optional)</label>
            <select id="project-mcp-plugin" bind:value={serverPlugin} disabled={busy}>
              <option value="">None, use an https endpoint</option>
              <option value="si-coder">si-coder</option>
              <option value="batonly">batonly</option>
            </select>
          </div>
          {#if !serverPlugin}
            <div class="field field-wide">
              <label for="project-mcp-url">HTTPS endpoint</label>
              <input id="project-mcp-url" type="url" bind:value={serverUrl} disabled={busy} placeholder="https://mcp.example.com/mcp" />
            </div>
          {/if}
          <div class="field">
            <label for="project-mcp-user">Credential user (optional)</label>
            <input id="project-mcp-user" type="text" maxlength={64} bind:value={credentialUser} disabled={busy} placeholder="rahman" />
          </div>
          <div class="field">
            <label for="project-mcp-connection">Connection (optional)</label>
            <input id="project-mcp-connection" type="text" maxlength={64} bind:value={credentialConnection} disabled={busy} placeholder="batonly-main" />
          </div>
          <div class="action-row">
            <button type="submit" class="primary" disabled={busy}>
              {busy ? "Saving..." : "Save server"}
            </button>
          </div>
        </form>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .settings-card {
    display: grid;
    gap: 0.75rem;
    padding: 0.875rem 1rem;
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    min-width: 0;
  }
  .card-heading { margin: 0; font-size: 0.875rem; font-weight: 600; color: var(--text); }
  .head-row { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .status-msg { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .badge-row { display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }
  .pill {
    display: inline-block;
    padding: 0.125rem 0.5rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    font-size: 0.72rem;
    color: var(--muted);
  }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .field-grid {
    display: grid;
    gap: 0.625rem;
    grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr));
    min-width: 0;
  }
  .field-wide { grid-column: 1 / -1; }
  .field { display: grid; gap: 0.25rem; min-width: 0; }
  .field label { font-size: 0.78rem; color: var(--muted); }
  .field input,
  .field select {
    min-height: 2.25rem;
    padding: 0.35rem 0.5rem;
    font: inherit;
    font-size: 0.875rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    min-width: 0;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }
  .action-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; align-self: end; }
  button {
    min-height: 2.25rem;
    padding: 0.35rem 0.75rem;
    font: inherit;
    font-size: 0.8125rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }
  button.primary { color: var(--accent-text); background: var(--accent); border-color: transparent; }
  button.danger { color: var(--danger); border-color: var(--danger); }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .item-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  .item-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.625rem;
    flex-wrap: wrap;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
    min-width: 0;
  }
  .item-copy { display: grid; gap: 0.15rem; min-width: 0; }
  .meta-line { font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .feedback { margin: 0; font-size: 0.8125rem; }
  .feedback.ok { color: var(--ok); }
  .feedback.error { color: var(--danger); }
  .feedback.pending { color: var(--muted); }
  @media (pointer: coarse) {
    button, .field input, .field select { min-height: 2.75rem; }
  }
</style>
