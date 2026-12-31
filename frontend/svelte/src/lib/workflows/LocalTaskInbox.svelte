<script lang="ts">
  import { onMount } from "svelte";
  import { readLocalAgentQueue, readLocalInbox, type LocalAgentRow, type LocalInboxRow } from "./task-workspace-api.ts";

  let agents = $state<LocalAgentRow[]>([]), messages = $state<LocalInboxRow[]>([]), selected = $state("");
  let error = $state(""), loading = $state(false);
  let active: AbortController | undefined;

  async function load(id: string) {
    active?.abort();
    const request = active = new AbortController();
    selected = id; loading = true; error = "";
    try {
      const [queue, inbox] = await Promise.all([
        readLocalAgentQueue(request.signal),
        id ? readLocalInbox(id, request.signal) : Promise.resolve([]),
      ]);
      if (!request.signal.aborted) { agents = queue; messages = inbox; }
    } catch (cause) {
      if (!request.signal.aborted) error = cause instanceof Error ? cause.message : "Inbox unavailable.";
    } finally { if (!request.signal.aborted) loading = false; }
  }

  onMount(() => { void load(""); return () => active?.abort(); });
</script>

<div class="local-inbox" aria-busy={loading}>
  <div class="inbox-controls">
    <label>Agent
      <select aria-label="Agent" value={selected} onchange={event => void load(event.currentTarget.value)}>
        <option value="">Choose an agent</option>
        {#each agents as agent (agent.id)}
          <option value={agent.id}>{agent.label} ({agent.queuedCount} queued)</option>
        {/each}
      </select>
    </label>
    <button type="button" disabled={loading} onclick={() => void load(selected)}>Refresh inbox</button>
  </div>
  {#if error}<p class="feedback error" role="alert">{error}</p>
  {:else if loading}<p role="status">Loading local inbox…</p>
  {:else if agents.length === 0}<p>No local agents for this device. Open an MSO agent session to get started.</p>
  {:else if selected}
    {@const agent = agents.find(row => row.id === selected)}
    {#if agent}<p>{agent.status} · {agent.queuedCount} queued · {agent.standbyArmed ? "Standby armed" : agent.consumerConnected ? "Receiver connected" : "Receiver disconnected"}</p>{/if}
    {#if !messages.length}<p>This inbox is empty.</p>
    {:else}
      <ul aria-label="Inbox messages">
        {#each messages as item (item.id)}
          <li>
            <strong>{item.senderLabel}</strong>
            <small>{item.intent} · {item.executionState ?? item.state} · {new Date(item.createdAt).toLocaleString()}</small>
            <p>{item.text}</p>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>

<style>
  .local-inbox { display: grid; gap: 0.75rem; }
  .inbox-controls { display: flex; align-items: end; flex-wrap: wrap; gap: 0.75rem; }
  label { display: grid; min-width: 0; gap: 0.3rem; }
  select { max-width: 100%; }
  ul { display: grid; gap: 0.6rem; list-style: none; padding: 0; }
  li { border: 1px solid var(--border); border-radius: var(--ui-control-radius); padding: 0.75rem; overflow-wrap: anywhere; }
  small { display: block; color: var(--muted); }
  p { margin: 0; }
  li p { white-space: pre-wrap; margin-top: 0.45rem; }
</style>
