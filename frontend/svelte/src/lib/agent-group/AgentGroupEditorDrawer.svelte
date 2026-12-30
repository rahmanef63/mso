<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import type { AgentGroupView } from "./agent-group-api.ts";
  import { draftFrom, emptyDraft, validateDraft, MAX_GROUP_MEMBERS, MAX_GROUP_ROUNDS, type AgentGroupDraft } from "./agent-group-mutations.ts";

  let { group, busy, error, onsubmit, onclose }: {
    group: AgentGroupView | null;
    busy: boolean;
    error: string;
    onsubmit: (draft: AgentGroupDraft) => void;
    onclose: () => void;
  } = $props();

  let draft = $state<AgentGroupDraft>(untrack(() => (group ? draftFrom(group) : emptyDraft())));
  let localError = $state("");
  let dialog: HTMLDialogElement;
  onMount(() => {
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("#ag-name")?.focus();
    return () => dialog.close();
  });

  let title = $derived(group ? `Edit group: ${group.name}` : "New agent group");

  function addMember() {
    draft = { ...draft, members: [...draft.members, { name: "", profile: "" }] };
    void tick().then(() => dialog.querySelector<HTMLInputElement>(`#ag-member-name-${draft.members.length - 1}`)?.focus());
  }

  function removeMember(index: number) {
    draft = { ...draft, members: draft.members.filter((_member, i) => i !== index) };
  }

  function patchMember(index: number, patch: { name?: string; profile?: string }) {
    draft = {
      ...draft,
      members: draft.members.map((member, i) => (i === index ? { ...member, ...patch } : member)),
    };
  }

  function submit(event: Event) {
    event.preventDefault();
    if (busy) return;
    const problem = validateDraft(draft);
    if (problem) { localError = problem; return; }
    localError = "";
    onsubmit(draft);
  }
</script>

<dialog class="feature-dialog ag-editor" bind:this={dialog} aria-labelledby="ag-editor-title"
  onclose={onclose} oncancel={(event) => { if (busy) event.preventDefault(); }}>
  <form class="ag-editor-body" onsubmit={submit}>
    <header class="ag-editor-head">
      <h3 id="ag-editor-title">{title}</h3>
      <button type="button" disabled={busy} onclick={() => dialog.close()} aria-label="Close group editor">Close</button>
    </header>

    {#if localError}<p class="feedback error" role="alert">{localError}</p>{/if}
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}

    <div class="ag-editor-fields">
      <div class="field">
        <label for="ag-name">Group name</label>
        <input id="ag-name" type="text" bind:value={draft.name} maxlength="120" required />
      </div>
      <div class="field">
        <label for="ag-rounds">Max rounds</label>
        <input id="ag-rounds" type="number" min="1" max={MAX_GROUP_ROUNDS} bind:value={draft.maxRounds} required />
      </div>
      <label class="ag-check">
        <input type="checkbox" bind:checked={draft.enabled} />
        Group is enabled
      </label>
    </div>

    <fieldset class="ag-members">
      <legend>Members ({draft.members.length})</legend>
      {#each draft.members as member, index (index)}
        <div class="ag-member-row">
          <div class="field">
            <label for={`ag-member-name-${index}`}>Name</label>
            <input
              id={`ag-member-name-${index}`}
              type="text" required maxlength="60"
              value={member.name}
              oninput={(event) => patchMember(index, { name: event.currentTarget.value })}
              placeholder="Architect"
            />
          </div>
          <div class="field">
            <label for={`ag-member-profile-${index}`}>Hermes profile</label>
            <input
              id={`ag-member-profile-${index}`}
              type="text" required maxlength="64" spellcheck="false" autocapitalize="none"
              value={member.profile}
              oninput={(event) => patchMember(index, { profile: event.currentTarget.value })}
              placeholder="architect"
            />
          </div>
          <button type="button" class="danger" aria-label={`Remove agent ${member.name || index + 1}`}
            disabled={draft.members.length <= 1 || busy} onclick={() => removeMember(index)}>Remove</button>
        </div>
      {/each}
      <button type="button" disabled={busy || draft.members.length >= MAX_GROUP_MEMBERS} onclick={addMember}>Add agent</button>
    </fieldset>

    <p class="ag-hint">Each member runs as its own Hermes profile. Telegram mirroring is configured from Channels.</p>

    <footer class="ag-editor-foot">
      <button type="button" onclick={() => dialog.close()} disabled={busy}>Cancel</button>
      <button type="submit" class="primary" disabled={busy}>{busy ? "Saving..." : "Save group"}</button>
    </footer>
  </form>
</dialog>

<style>
  .ag-editor { width: min(38rem, 94vw); }
  .ag-editor-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--feature-gap); overflow-wrap: anywhere; }
  .ag-editor-body .field { display: grid; gap: .25rem; min-width: 0; }
  .ag-editor-body .field label { font-weight: 600; }
  .ag-editor-head, .ag-editor-foot { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .ag-editor-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr)); gap: 0.625rem; align-items: end; }
  .ag-editor-fields .field input { width: 100%; min-width: 0; }
  .ag-check { display: inline-flex; align-items: center; gap: 0.375rem; font-size: 0.875rem; color: var(--muted); min-height: var(--ui-control-height); }
  .ag-check input { width: 1rem; height: 1rem; min-height: 0; padding: 0; }
  .ag-members { display: grid; gap: 0.5rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); padding: 0.625rem; min-width: 0; }
  .ag-members legend { font-size: 0.8125rem; font-weight: 600; color: var(--text); padding: 0 0.25rem; }
  .ag-member-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 0.5rem; align-items: end; }
  .ag-member-row .field input { width: 100%; min-width: 0; }
  .ag-hint { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .ag-members { container-type: inline-size; }
  @container (max-width: 26rem) {
    .ag-member-row { grid-template-columns: minmax(0,1fr); border-bottom: var(--feature-rule); padding-bottom: var(--feature-gap); }
  }
  button { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, input, textarea):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
