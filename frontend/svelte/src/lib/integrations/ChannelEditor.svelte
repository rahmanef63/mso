<script lang="ts">
  import type { ChannelCredentialOption, ChannelDraft, ChannelGroupOption, ChannelWorkflowOption } from "./channels-api.ts";
  import {
    channelHealth, draftDirty, draftValid, healthLabel, healthTone, inboundPath, missingGroupTarget, splitCredential,
    targetHint, type ChannelDraftState,
  } from "./channels-draft.ts";
  import type { ChannelRecordView } from "./channels-api.ts";
  import { onMount, tick, untrack } from "svelte";

  let {
    row = null,
    credentials,
    workflows,
    groups,
    busy = false,
    error = "",
    blocked = false,
    onSave,
    onCancel,
    onRefresh,
  }: {
    row?: ChannelRecordView | null;
    credentials: ChannelCredentialOption[];
    workflows: ChannelWorkflowOption[];
    groups: ChannelGroupOption[];
    busy?: boolean;
    error?: string;
    blocked?: boolean;
    onSave: (draft: ChannelDraft) => void;
    onCancel: () => void;
    onRefresh?: () => void;
  } = $props();

  // The draft is seeded once from the row the editor was opened for: remounting on a new
  // row is the caller's contract (`{#if editor}`), so capturing the initial value is intended.
  let initial = $state<ChannelDraftState>(untrack(() => ({
    name: row?.name ?? "",
    provider: row?.provider ?? "telegram",
    credential: row ? `${row.credentialUser}::${row.credentialConnection}` : "",
    defaultTarget: row?.defaultTarget ?? "",
    workflowId: row?.workflowId ?? "",
    agentGroupId: row?.agentGroupId ?? "",
    enabled: row?.enabled ?? true,
  })));
  let draft = $state<ChannelDraftState>({ ...initial });
  let confirmDiscard = $state(false);
  let attempted = $state(false);
  let modal: HTMLDialogElement;
  let keep = $state<HTMLButtonElement>();
  let cancelButton: HTMLButtonElement;
  onMount(() => {
    modal.showModal();
    return () => modal?.close();
  });

  let options = $derived(credentials.filter((option) => option.provider === draft.provider));
  let credentialAvailable = $derived(options.some(option => `${option.user}::${option.connection}` === draft.credential));
  let hint = $derived(targetHint(draft.provider));
  let valid = $derived(draftValid(draft));
  let targetMissing = $derived(missingGroupTarget(draft));
  let dirty = $derived(draftDirty(draft, initial));

  $effect(() => {
    if (!dirty) return;
    const preventUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", preventUnload);
    return () => window.removeEventListener("beforeunload", preventUnload);
  });

  function changeProvider(next: "telegram" | "discord") {
    draft = { ...draft, provider: next, credential: "", defaultTarget: "", agentGroupId: "" };
  }

  function cancel() {
    if (busy) return;
    if (dirty) {
      confirmDiscard = true;
      void tick().then(() => keep?.focus());
      return;
    }
    confirmDiscard = false;
    onCancel();
  }

  function keepEditing() {
    confirmDiscard = false;
    void tick().then(() => cancelButton?.focus());
  }

  function requestClose(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    if (confirmDiscard) keepEditing();
    else cancel();
  }

  function submit(event: Event) {
    event.preventDefault();
    attempted = true;
    const parts = splitCredential(draft.credential);
    if (!valid || !parts || busy || blocked || confirmDiscard || !credentialAvailable) return;
    onSave({
      name: draft.name, provider: draft.provider,
      credentialUser: parts.user, credentialConnection: parts.connection,
      enabled: draft.enabled, defaultTarget: draft.defaultTarget,
      workflowId: draft.workflowId, agentGroupId: draft.agentGroupId,
    });
  }

  const health = $derived(row
    ? channelHealth({
        enabled: row.enabled, connectionState: row.connectionState, connectionError: row.connectionError,
        lastCheckOk: row.lastCheck ? row.lastCheck.ok : null,
      })
    : null);
</script>
<dialog class="feature-dialog" bind:this={modal} aria-labelledby="channel-editor-title" oncancel={requestClose}
  onkeydown={event => { if (event.key === "Escape") requestClose(event); }}>
<form class="editor" onsubmit={submit}>
  <header class="feature-header">
    <h3 id="channel-editor-title">{row ? "Edit channel" : "Add channel"}</h3>
    {#if health}<span class="pill" data-tone={healthTone(health)}>{healthLabel(health)}</span>{/if}
  </header>
  <fieldset class="fields" disabled={busy}>
  <div class="field">
    <label for="channel-name">Name</label>
    <input id="channel-name" bind:value={draft.name} maxlength="120" placeholder="Support bot" autocomplete="off" aria-invalid={attempted && !draft.name.trim()} />
    {#if attempted && !draft.name.trim()}<span class="invalid" role="alert">Enter a channel name.</span>{/if}
  </div>

  <div class="field">
    <label for="channel-provider">Provider</label>
    <select id="channel-provider" value={draft.provider} onchange={(event) => changeProvider(event.currentTarget.value as "telegram" | "discord")}>
      <option value="telegram">Telegram</option>
      <option value="discord">Discord</option>
    </select>
  </div>

  <div class="field">
    {#if options.length === 0}
      <p class="editor-empty">
        No {draft.provider} bot connection is available. Create and verify one in Integrations first.
      </p>
    {:else}
      <label for="channel-credential">Integration connection</label>
      <select id="channel-credential" bind:value={draft.credential} required>
        <option value="">Choose a connection</option>
        {#each options as option (`${option.user}:${option.connection}`)}
          <option value={`${option.user}::${option.connection}`}>{option.userLabel} / {option.label} · {option.state}</option>
        {/each}
      </select>
    {/if}
  </div>

  <div class="field">
    <label for="channel-target">{hint.label}</label>
    <input id="channel-target" bind:value={draft.defaultTarget} placeholder={hint.placeholder} autocomplete="off"
      aria-required={draft.provider === "telegram" && Boolean(draft.agentGroupId)}
      aria-invalid={attempted && targetMissing} aria-describedby={attempted && targetMissing ? "channel-target-error" : undefined} />
    {#if attempted && targetMissing}<span id="channel-target-error" class="invalid" role="alert">Enter the chat that may start this Agent group.</span>{/if}
  </div>

  <div class="field">
    <label for="channel-workflow">Inbound workflow</label>
    <select id="channel-workflow" bind:value={draft.workflowId}>
      <option value="">Receive only (no workflow)</option>
      {#each workflows as workflow (workflow.id)}<option value={workflow.id}>{workflow.name}</option>{/each}
    </select>
    <p class="editor-help">Only active workflows with a Channel Trigger node are listed.</p>
  </div>

  {#if draft.provider === "telegram"}
  <div class="field">
    <label for="channel-group">Agent group (Telegram discussion)</label>
    <select id="channel-group" bind:value={draft.agentGroupId}>
      <option value="">Not linked</option>
      {#each groups as group (group.id)}<option value={group.id}>{group.name}</option>{/each}
    </select>
    {#if draft.agentGroupId}
      <p class="editor-help">Only the default chat above can start this group. The Telegram connection also needs a webhook secret, saved in Integrations.</p>
    {/if}
  </div>
  {/if}

  </fieldset>
  <label class="editor-toggle" for="channel-enabled">
    <span>
      <span class="editor-toggle-title">Enabled</span>
      <span class="editor-help">Allow outbound sends and verified inbound events.</span>
    </span>
    <input id="channel-enabled" type="checkbox" bind:checked={draft.enabled} disabled={busy} />
  </label>

  {#if row}
    <p class="editor-help">
      Inbound endpoint: <code>{inboundPath(draft.provider, row.id)}</code>
    </p>
  {/if}

  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if onRefresh}<button type="button" onclick={onRefresh}>Reload channels</button>{/if}
  {#if confirmDiscard}
    <p class="feedback pending" role="alert">
      Discard unsaved changes to this channel?
      <span class="editor-confirm-actions">
        <button type="button" class="danger" onclick={() => { confirmDiscard = false; onCancel(); }}>Discard</button>
        <button type="button" bind:this={keep} onclick={keepEditing}>Keep editing</button>
      </span>
    </p>
  {/if}

  <div class="actions">
    <button type="submit" class="primary" disabled={busy || !options.length || blocked || confirmDiscard}>{busy ? "Saving..." : row ? "Save channel" : "Create channel"}</button>
    <button type="button" bind:this={cancelButton} disabled={busy} onclick={cancel}>Cancel</button>
  </div>
</form>
</dialog>

<style>
  dialog { width: 39rem; }
  .editor { display: grid; gap: var(--feature-gap); min-width: 0; overflow-wrap: anywhere; }
  .fields { border: 0; margin: 0; padding: 0; min-width: 0; display: grid; gap: var(--feature-gap); grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr)); align-items: start; }
  .invalid { color: var(--danger); }
  .editor-help { margin: 0; font-size: 0.75rem; color: var(--muted); }
  .editor-help code { font-size: 0.7rem; overflow-wrap: anywhere; }
  .editor-empty { margin: 0; padding: 0.5rem; border: 1px dashed var(--border); border-radius: var(--feature-panel-radius); font-size: 0.8125rem; color: var(--muted); }
  .editor-toggle { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.5rem 0.625rem; border: 1px solid var(--border); border-radius: var(--ui-control-radius); }
  .editor-toggle-title { display: block; font-size: 0.875rem; font-weight: 600; color: var(--text); }
  .editor-toggle input { width: 1.25rem; height: 1.25rem; min-height: 0; }
  .editor-confirm-actions { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.5rem; }
  .field input, .field select { width: 100%; min-width: 0; min-height: var(--ui-control-height); }
  .field input[aria-invalid="true"] { border-color: var(--danger); }  .pill { display: inline-block; padding: 0.125rem 0.5rem; border: 1px solid var(--border); border-radius: 999px; font-size: 0.7rem; color: var(--muted); }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .pill[data-tone="danger"] { color: var(--danger); background: var(--danger-bg); border-color: var(--danger); }
</style>
