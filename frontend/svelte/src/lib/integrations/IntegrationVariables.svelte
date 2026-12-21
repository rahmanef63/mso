<script lang="ts">
  import { ApiError, type IntegrationConnectionSummary } from "./integrations-api.ts";
  import type { IntegrationVariable } from "./integrations-schema.ts";
  import { deleteVariable, setVariable } from "./integrations-manage-api.ts";

  // Integration variables are names that point at one named connection, so a
  // workflow can say DEPLOY_TOKEN instead of an owner and connection id. They hold
  // no secret. New variables point at a connection of the owner on screen.
  let {
    owner,
    connections,
    variables,
    onChanged,
  }: {
    owner: string;
    connections: IntegrationConnectionSummary[];
    variables: Record<string, IntegrationVariable>;
    onChanged: (message: string) => void;
  } = $props();

  let key = $state("");
  let target = $state("");
  let removing = $state<string | null>(null);
  let busy = $state(false);
  let error = $state("");

  let entries = $derived(Object.entries(variables).sort(([a], [b]) => a.localeCompare(b)));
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
    const chosen = choices.find((choice) => choice.key === target)?.row;
    if (!chosen) {
      error = "Choose the connection this variable points at.";
      return;
    }
    const name = key.trim();
    void run(async (s) => {
      await setVariable(name, { user: owner, provider: chosen.provider, connection: chosen.id }, s);
      key = "";
      target = "";
    }, `Variable ${name} saved.`);
  }
</script>

<section class="variables" aria-labelledby="variables-title">
  <h3 id="variables-title">Integration variables</h3>
  <p class="int-hint">A variable is a name for one connection. It stores no credential.</p>

  {#if entries.length === 0}
    <p class="int-hint">No variables yet.</p>
  {:else}
    <ul class="variables-list">
      {#each entries as [name, ref] (name)}
        <li>
          <code>{name}</code>
          <span>{ref.user} · {ref.provider}/{ref.connection}</span>
          {#if removing === name}
            <button type="button" class="int-btn-secondary variables-danger" disabled={busy}
              onclick={() => void run((s) => deleteVariable(name, s), `Variable ${name} removed.`)}>Confirm remove</button>
            <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => { removing = null; }}>Cancel</button>
          {:else}
            <button type="button" class="int-btn-secondary" disabled={busy}
              aria-label={`Remove variable ${name}`} onclick={() => { error = ""; removing = name; }}>Remove</button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form class="variables-form" onsubmit={(event) => { event.preventDefault(); save(); }}>
    <div class="field">
      <label for="variable-key">Variable name</label>
      <input id="variable-key" bind:value={key} placeholder="DEPLOY_TOKEN" autocomplete="off" />
    </div>
    <div class="field">
      <label for="variable-target">Connection</label>
      <select id="variable-target" bind:value={target}>
        <option value="" disabled>Choose a connection of {owner}</option>
        {#each choices as choice (choice.key)}<option value={choice.key}>{choice.key} ({choice.row.label})</option>{/each}
      </select>
    </div>
    <button type="submit" class="int-btn-primary" disabled={busy || !key.trim() || !target}>
      {busy ? "Working..." : "Save variable"}
    </button>
  </form>
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
</section>

<style>
  .variables,
  .variables-form {
    display: grid;
    gap: 0.5rem;
  }

  .variables-form {
    max-width: 28rem;
  }

  .variables-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }

  .variables-list li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    overflow-wrap: anywhere;
  }

  .variables-danger {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 40%, transparent);
  }
</style>
