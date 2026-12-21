<script lang="ts">
  import { ApiError, type IntegrationConnectionSummary } from "./integrations-api.ts";
  import type { IntegrationFolderBinding } from "./integrations-schema.ts";
  import { preservesPins } from "./integrations-routing-schema.ts";
  import { mapFolder, unmapFolder } from "./integrations-manage-api.ts";

  // Folder routes decide which credential owner, and optionally which named
  // connection, an agent working in a folder uses. New routes go to the owner on
  // screen; the list shows every route so a folder is never routed twice unseen.
  let {
    owner,
    connections,
    bindings,
    onChanged,
  }: {
    owner: string;
    connections: IntegrationConnectionSummary[];
    bindings: IntegrationFolderBinding[];
    onChanged: (message: string) => void;
  } = $props();

  let path = $state("");
  let pin = $state("");
  let removing = $state<string | null>(null);
  let busy = $state(false);
  let error = $state("");

  let hasPins = $derived(preservesPins(bindings, owner, path));
  let choices = $derived(connections.map((row) => ({ key: `${row.provider}/${row.id}`, row })));

  async function run(task: (signal: AbortSignal) => Promise<void>, message: string) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await task(new AbortController().signal);
      removing = null;
      onChanged(message);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "The change could not be saved.";
    } finally {
      busy = false;
    }
  }

  function save() {
    if (hasPins && !pin) return;
    const chosen = choices.find((choice) => choice.key === pin)?.row;
    const folder = path.trim();
    const target = chosen ? { provider: chosen.provider, connection: chosen.id } : null;
    void run(async (s) => {
      await mapFolder(owner, folder, target, s);
      path = "";
      pin = "";
    }, `${folder} now uses owner ${owner}.`);
  }

  const pinned = (binding: IntegrationFolderBinding) =>
    Object.entries(binding.connections).map(([provider, id]) => `${provider}=${id}`).join(", ");
</script>

<section class="routing" aria-labelledby="folder-routing-title">
  <h3 id="folder-routing-title">Folder routing</h3>
  <p class="int-hint">An agent working inside a routed folder uses that owner's connections.</p>

  {#if bindings.length === 0}
    <p class="int-hint">No folder is routed yet.</p>
  {:else}
    <ul class="routing-list">
      {#each bindings as binding (binding.path)}
        <li>
          <code>{binding.path}</code>
          <span>{pinned(binding) ? `${binding.user} · ${pinned(binding)}` : binding.user}</span>
          {#if removing === binding.path}
            <button type="button" class="int-btn-secondary routing-danger" disabled={busy}
              onclick={() => void run((s) => unmapFolder(binding.path, s), `Route for ${binding.path} removed.`)}>
              Confirm remove
            </button>
            <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => { removing = null; }}>Cancel</button>
          {:else}
            <button type="button" class="int-btn-secondary" disabled={busy}
              aria-label={`Remove route for ${binding.path}`} onclick={() => { error = ""; removing = binding.path; }}>Remove</button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form class="routing-form" onsubmit={(event) => { event.preventDefault(); save(); }}>
    <div class="field">
      <label for="routing-path">Folder path</label>
      <input id="routing-path" bind:value={path} placeholder="/home/user/project" autocomplete="off" />
    </div>
    <div class="field">
      <label for="routing-pin">Pin a connection (optional)</label>
      <select id="routing-pin" bind:value={pin}>
        <option value="">No new pin</option>
        {#each choices as choice (choice.key)}<option value={choice.key}>{choice.key} ({choice.row.label})</option>{/each}
      </select>
    </div>
    {#if hasPins && !pin}
      <p class="int-hint">This route has pinned connections. To use the owner's defaults, remove the route first, then add it again.</p>
    {:else}
      <p class="int-hint">Existing pins for this owner stay in place unless you replace them.</p>
    {/if}
    <button type="submit" class="int-btn-primary" disabled={busy || !path.trim() || (hasPins && !pin)}>
      {busy ? "Working..." : `Route to ${owner}`}
    </button>
  </form>
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
</section>

<style>
  .routing,
  .routing-form {
    display: grid;
    gap: 0.5rem;
  }

  .routing-form {
    max-width: 28rem;
  }

  .routing-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }

  .routing-list li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    overflow-wrap: anywhere;
  }

  .routing-danger {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 40%, transparent);
  }
</style>
