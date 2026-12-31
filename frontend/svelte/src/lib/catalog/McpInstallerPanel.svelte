<script lang="ts">
  import { onMount } from "svelte";
  import {
    BUILTIN_MCP, createMcpController, matchesMcpServer, validateMcpInstall,
    type McpMutationInput, type McpPluginId, type McpServerRow, type McpState,
  } from "./catalog-mcp-api.ts";
  import { trustTone } from "./catalog-model.ts";

  let { isOwner }: { isOwner: boolean } = $props();

  let view = $state<McpState>({ kind: "idle" });
  let query = $state("");
  let target = $state("@host");
  let targetDraft = $state("");
  let pendingRemove = $state<string | null>(null);
  let formError = $state<string | null>(null);
  let controller: ReturnType<typeof createMcpController> | undefined;

  let alias = $state("");
  let endpoint = $state("");
  let user = $state("");
  let connection = $state("");
  let selectedPlugin = $state<McpPluginId | "">("");

  let ready = $derived(view.kind === "ready" ? view : null);
  let installed = $derived<McpServerRow[]>(ready?.snapshot.servers ?? []);
  let visibleInstalled = $derived(installed.filter((server) => matchesMcpServer(server, query)));
  let installedNames = $derived(new Set(installed.map((server) => server.name)));
  let busy = $derived(Boolean(ready?.busy));

  let formProblem = $derived.by<string | null>(() => {
    if (selectedPlugin === "batonly") {
      return validateMcpInstall({ server: alias, plugin: "batonly", user: user.trim(), connection: connection.trim() });
    }
    if (selectedPlugin === "si-coder") return validateMcpInstall({ server: alias, plugin: "si-coder" });
    if (!alias.trim() && !endpoint.trim()) return "Enter an alias and an HTTPS endpoint, or pick a reviewed plugin.";
    return validateMcpInstall({
      server: alias,
      url: endpoint,
      ...(user.trim() ? { user: user.trim(), connection: connection.trim() } : {}),
    });
  });

  let pluginInstalled = $derived((id: McpPluginId) => installed.some((server) => server.plugin === id));

  function refresh() {
    void controller?.refresh();
  }

  function useTarget(next: string) {
    target = next;
    pendingRemove = null;
    formError = null;
    void controller?.setTarget(next);
  }

  function install() {
    formError = null;
    const input: McpMutationInput = selectedPlugin
      ? { server: alias.trim(), plugin: selectedPlugin, ...(user.trim() ? { user: user.trim(), connection: connection.trim() } : {}) }
      : { server: alias.trim(), url: endpoint.trim(), ...(user.trim() ? { user: user.trim(), connection: connection.trim() } : {}) };
    const problem = validateMcpInstall(input);
    if (problem) { formError = problem; return; }
    if (installedNames.has(input.server)) { formError = "That alias is already installed on this target."; return; }
    void controller?.install(input);
    alias = ""; endpoint = ""; user = ""; connection = "";
  }

  function remove(server: string) {
    pendingRemove = null;
    void controller?.remove(server);
  }

  onMount(() => {
    if (!isOwner) return;
    controller = createMcpController((next) => { view = next; });
    void controller.refresh();
    return () => controller?.dispose();
  });
</script>

<section class="mcp" aria-labelledby="mcp-installer-title" data-mcp-state={view.kind}>
  <header class="mcp-head">
    <div class="mcp-title-group">
      <h3 id="mcp-installer-title">MCP extensions</h3>
      {#if ready}<span class="pill" data-tone="neutral">{installed.length} installed</span>{/if}
    </div>
    <button type="button" disabled={busy || view.kind === "loading"} onclick={refresh}>
      {view.kind === "loading" ? "Loading..." : "Refresh"}
    </button>
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to install MCP servers. Sign in from an Owner device.
    </p>
  {:else}
    <p class="mcp-intro">
      Installs one reviewed plugin or one HTTPS endpoint into this host's MCP manifest, or into one exact project.
      Host installs never propagate to projects, and removing a binding leaves provider data and credentials untouched.
    </p>

    <div class="mcp-target">
      <button type="button" aria-pressed={target === "@host"} disabled={busy} onclick={() => useTarget("@host")}>This MSO host</button>
      <div class="field">
        <label for="mcp-target-project">Exact project</label>
        <input id="mcp-target-project" bind:value={targetDraft} disabled={busy} placeholder="Project name, ID or path" />
      </div>
      <button type="button" disabled={busy || !targetDraft.trim()} onclick={() => useTarget(targetDraft.trim())}>Use project</button>
      <p class="mcp-target-label">Target: {target === "@host" ? "This MSO host" : target}</p>
    </div>

    <div class="field">
      <label for="mcp-filter">Search MCP servers</label>
      <input id="mcp-filter" type="search" bind:value={query} placeholder="Alias, transport, auth or plugin" />
    </div>

    <div role="status" aria-live="polite">
      {#if view.kind === "loading"}
        <p>Reading MCP installations...</p>
      {:else if view.kind === "error"}
        <p class="feedback error" role="alert">{view.message}</p>
      {:else if ready}
        {#if ready.notice}<p class="feedback ok" role="status">{ready.notice}</p>{/if}
        {#if ready.error}<p class="feedback error" role="alert">{ready.error}</p>{/if}
        <h4>Installed on this target ({installed.length})</h4>
        {#if installed.length === 0}
          <p class="mcp-hint">No MCP is installed on this target.</p>
        {:else if visibleInstalled.length === 0}
          <p class="mcp-hint">No installed MCP matches this search.</p>
        {:else}
          <ul class="mcp-list" aria-label="Installed MCP servers">
            {#each visibleInstalled as server (server.name)}
              <li>
                <div class="mcp-row-head">
                  <strong>{server.name}</strong>
                  <span class="pill" data-tone="neutral">{server.transport}</span>
                  <span class="pill" data-tone={trustTone(server.auth === "none" ? "local" : "official")}>{server.auth}</span>
                  {#if server.plugin}<span class="pill" data-tone="ok">{server.plugin}</span>{/if}
                </div>
                {#if pendingRemove === server.name}
                  <p class="mcp-hint">Removing {server.name} only unbinds it here. Credentials and remote service data stay as they are.</p>
                  <div class="mcp-actions">
                    <button type="button" class="danger" disabled={busy} onclick={() => remove(server.name)}>Confirm remove</button>
                    <button type="button" disabled={busy} onclick={() => { pendingRemove = null; }}>Keep installed</button>
                  </div>
                {:else}
                  <div class="mcp-actions">
                    <button type="button" class="danger" disabled={busy} onclick={() => { pendingRemove = server.name; }}>Remove</button>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        <h4>Reviewed plugins</h4>
        <ul class="mcp-list" aria-label="Reviewed MCP plugins">
          {#each BUILTIN_MCP as plugin (plugin.id)}
            <li>
              <div class="mcp-row-head">
                <strong>{plugin.name}</strong>
                <span class="pill" data-tone="neutral">{plugin.transport}</span>
                {#if pluginInstalled(plugin.id)}<span class="pill" data-tone="ok">installed</span>{/if}
              </div>
              <p class="mcp-hint">{plugin.description}</p>
              {#if plugin.requiresConnection}
                <button type="button" disabled={busy} onclick={() => { selectedPlugin = plugin.id; alias = alias || plugin.id; }}>
                  Use this plugin
                </button>
              {:else}
                <button type="button" disabled={busy || pluginInstalled(plugin.id)}
                  onclick={() => { selectedPlugin = plugin.id; alias = alias || plugin.id; }}>
                  {pluginInstalled(plugin.id) ? "Already installed" : "Use this plugin"}
                </button>
              {/if}
            </li>
          {/each}
        </ul>

        <h4>{selectedPlugin ? "Install reviewed plugin" : "Install remote MCP"}</h4>
        <div class="mcp-form">
          <div class="field">
            <label for="mcp-alias">Alias on this target</label>
            <input id="mcp-alias" bind:value={alias} maxlength="64" disabled={busy}
              placeholder="my-mcp" oninput={() => { formError = null; }} />
          </div>
          {#if selectedPlugin}
            <p class="mcp-hint">
              {selectedPlugin === "batonly"
                ? "Batonly resolves its endpoint from the reviewed catalogue and needs one exact MSO credential user and connection."
                : "SI-Coder resolves its local entrypoint from the reviewed catalogue. No endpoint or credential is sent."}
            </p>
            <button type="button" disabled={busy} onclick={() => { selectedPlugin = ""; }}>Clear plugin</button>
          {:else}
            <div class="field">
              <label for="mcp-endpoint">HTTPS endpoint</label>
              <input id="mcp-endpoint" bind:value={endpoint} maxlength="2048" disabled={busy}
                placeholder="https://service.example/mcp" oninput={() => { formError = null; }} />
            </div>
          {/if}
          <div class="field">
            <label for="mcp-user">Credential user (optional)</label>
            <input id="mcp-user" bind:value={user} disabled={busy} placeholder="Exact MSO credential user" />
          </div>
          <div class="field">
            <label for="mcp-connection">Named connection (optional)</label>
            <input id="mcp-connection" bind:value={connection} disabled={busy} placeholder="Exact private MCP connection" />
          </div>

          {#if formError}<p class="feedback error" role="alert">{formError}</p>
          {:else if formProblem}<p class="mcp-hint">{formProblem}</p>{/if}

          <div class="mcp-actions">
            <button type="button" class="primary" disabled={busy || formProblem !== null} onclick={install}>
              {busy ? "Working..." : selectedPlugin ? "Install plugin" : "Install remote MCP"}
            </button>
          </div>
        </div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .mcp { display: grid; gap: 0.625rem; min-width: 0; }
  .mcp-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .mcp-title-group { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; min-width: 0; }
  .mcp-intro { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .mcp-target { display: grid; gap: 0.375rem; grid-template-columns: 1fr; align-items: end; }
  .mcp-target-label { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .field { display: grid; gap: 0.125rem; min-width: 0; }
  label { font-size: 0.8125rem; font-weight: 600; color: var(--text); }
  input { width: 100%; min-width: 0; }
  h4 { margin: 0.5rem 0 0; font-size: 0.8125rem; }
  .mcp-hint { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .mcp-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.5rem; }
  .mcp-list li {
    display: grid;
    gap: 0.25rem;
    padding: 0.625rem;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--panel-solid);
    min-width: 0;
  }
  .mcp-row-head { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; }
  .mcp-actions { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  .mcp-actions button, .mcp-list li > button, .mcp-target button { min-height: var(--ui-control-height); font-size: 0.8125rem; }
  .mcp-target button[aria-pressed="true"] { background: var(--panel-solid); color: var(--text); border-color: var(--accent); font-weight: 600; }
  .mcp-form { display: grid; gap: 0.375rem; min-width: 0; }
  .danger { border-color: var(--danger); color: var(--danger); }
  .pill {
    display: inline-block;
    padding: 0.125rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    font-size: 0.75rem;
    color: var(--muted);
  }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .pill[data-tone="danger"] { color: var(--danger); background: var(--danger-bg); border-color: var(--danger); }
  @container feature (min-width: 640px) {
    .mcp-target { grid-template-columns: auto minmax(0, 1fr) auto; }
    .mcp-target-label { grid-column: 1 / -1; }
  }
  button, input { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, input):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
