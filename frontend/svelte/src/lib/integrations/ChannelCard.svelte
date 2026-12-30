<script lang="ts">
  import { tick } from "svelte";
  import type { ChannelRecordView } from "./channels-api.ts";
  import { channelHealth, healthLabel, healthTone, inboundPath, targetHint } from "./channels-draft.ts";
  import type { ChannelTestFeedback } from "./integrations-api.ts";

  let {
    row,
    workflowName,
    feedback = null,
    busy = false,
    onEdit,
    onToggle,
    onDelete,
    onTest,
    onSend,
  }: {
    row: ChannelRecordView;
    workflowName: string | null;
    feedback?: ChannelTestFeedback | null;
    busy?: boolean;
    onEdit: () => void;
    onToggle: (enabled: boolean) => void;
    onDelete: () => void;
    onTest: () => void;
    onSend: (target: string, text: string) => void;
  } = $props();

  let targetOverride = $state<string>();
  let target = $derived(targetOverride ?? row.defaultTarget ?? "");
  let text = $state("Hello from MSO");
  let confirmDelete = $state(false);
  let deleteButton: HTMLButtonElement;
  let keepButton = $state<HTMLButtonElement>();
  let hint = $derived(targetHint(row.provider));
  let health = $derived(channelHealth({
    enabled: row.enabled, connectionState: row.connectionState, connectionError: row.connectionError,
    lastCheckOk: row.lastCheck ? row.lastCheck.ok : null,
  }));
  let testing = $derived(feedback?.status === "testing");

  function formatTime(iso: string | null): string {
    if (!iso) return "No activity yet";
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? iso : new Date(parsed).toLocaleString();
  }

  function toggle(event: Event & { currentTarget: HTMLInputElement }) {
    const enabled = event.currentTarget.checked;
    event.currentTarget.checked = row.enabled;
    onToggle(enabled);
  }

  function deleteConfirmed() {
    confirmDelete = false;
    onDelete();
  }
</script>

<article class="card" data-tone={healthTone(health)}>
  <header class="card-head">
    <div class="card-title">
      <h3>{row.name}</h3>
      <span class="pill" data-tone={healthTone(health)}>{healthLabel(health)}</span>
    </div>
    <label class="card-switch" for={`enabled-${row.id}`}>
      <span>Enabled<span class="sr-only"> for {row.name}</span></span>
      <input
        id={`enabled-${row.id}`}
        type="checkbox"
        checked={row.enabled}
        disabled={busy}
        onchange={toggle}
      />
    </label>
  </header>

  <dl class="card-facts">
    <div><dt>Inbound</dt><dd>{row.provider === "telegram" ? "Telegram webhook" : "Discord interactions"}</dd></div>
    <div><dt>Workflow</dt><dd>{workflowName ?? (row.workflowId ? "Missing or inactive" : "Not linked")}</dd></div>
    <div><dt>Default target</dt><dd>{row.defaultTarget || "Not set"}</dd></div>
    <div><dt>Last activity</dt><dd>{formatTime(row.lastActivityAt)}</dd></div>
  </dl>

  <details class="card-route">
    <summary>Webhook and credentials</summary>
    <p class="card-endpoint">
      <code>{inboundPath(row.provider, row.id)}</code>
    </p>
    <p class="card-meta">Credential · {row.credentialUser} / {row.credentialConnection}</p>
  </details>
  {#if row.connectionError}<p class="card-error">Connection error: {row.connectionError}</p>{/if}
  {#if row.lastCheck}
    <p class="card-check" data-tone={row.lastCheck.ok ? "ok" : "danger"}>
      {row.lastCheck.ok ? "Verified" : "Failed"} {formatTime(row.lastCheck.at)}: {row.lastCheck.detail}
    </p>
  {/if}

  <details class="card-compose">
    <summary>Send a test message</summary>
    <div class="card-send">
      <div class="field">
        <label for={`target-${row.id}`}>{hint.label}</label>
        <input id={`target-${row.id}`} value={target} oninput={event => { targetOverride = event.currentTarget.value; }} placeholder={row.defaultTarget ?? hint.placeholder} autocomplete="off" />
      </div>
      <div class="field">
        <label for={`text-${row.id}`}>Test message</label>
        <input
          id={`text-${row.id}`}
          bind:value={text}
          maxlength={row.provider === "telegram" ? 4096 : 2000}
          autocomplete="off"
        />
      </div>
      <button type="button" disabled={busy || !text.trim() || !(target.trim() || row.defaultTarget) || !row.enabled} onclick={() => onSend(target, text)}>Send message</button>
    </div>
    {#if !row.enabled}<p class="card-meta">Enable the channel to send a test.</p>{/if}
  </details>

  {#if feedback}
    <p
      class="feedback card-feedback"
      class:ok={feedback.status === "ok"}
      class:error={feedback.status === "error"}
      class:pending={feedback.status === "testing"}
      role={feedback.status === "error" ? "alert" : "status"}
    >{feedback.message}</p>
  {/if}

  <footer class="card-foot">
    <button type="button" disabled={busy} onclick={onEdit}>Edit</button>
    <button type="button" disabled={busy || testing} onclick={onTest} title="Test connectivity">
      {#if testing}Testing...{:else}Test<span class="test-label">&nbsp;connectivity</span>{/if}
    </button>
    <button type="button" class="card-delete" bind:this={deleteButton} disabled={busy}
      aria-label={`Delete ${row.name}`} title="Delete channel" aria-expanded={confirmDelete}
      onclick={() => { confirmDelete = !confirmDelete; if (confirmDelete) void tick().then(() => keepButton?.focus()); }}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><use href="#g-trash" /></svg>
    </button>
  </footer>

  {#if confirmDelete}
    <div class="card-confirm">
      <p role="alert">Delete {row.name}? Inbound events stop immediately. Bot credentials stay in Integrations.</p>
      <div class="card-confirm-actions">
        <button type="button" class="danger" disabled={busy} onclick={deleteConfirmed}>Delete channel</button>
        <button type="button" bind:this={keepButton} onclick={() => { confirmDelete = false; deleteButton.focus(); }}>Keep channel</button>
      </div>
    </div>
  {/if}
</article>

<style>
  .card { display: grid; gap: var(--feature-gap); padding: var(--feature-gap, 0.75rem); border: var(--feature-rule); border-radius: var(--feature-panel-radius); background: var(--feature-panel); min-width: 0; overflow-wrap: anywhere; align-content: start; container-type: inline-size; }
  .card[data-tone="danger"] { border-color: color-mix(in srgb, var(--danger) 45%, var(--border)); }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .card-title h3, .card-confirm p { margin: 0; }
  .card-title { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; min-width: 0; }
  .card-switch { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.8125rem; cursor: pointer; min-height: var(--ui-control-height); }
  .card-route, .card-compose { border-top: 1px solid var(--sep); min-width: 0; }
  summary { cursor: pointer; padding-block: 0.65rem; font-size: 0.875rem; font-weight: 600; min-height: var(--ui-control-height); }
  .card-switch input { width: 1.25rem; height: 1.25rem; min-height: 0; }
  .card-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr)); gap: 0.375rem; margin: 0; }
  .card-facts > div { padding: 0; min-width: 0; }
  .card-facts dt { font-size: 0.8125rem; color: var(--muted); font-weight: 500; text-transform: none; letter-spacing: normal; }
  .card-facts dd { margin: 0.1rem 0 0; font-size: 0.8125rem; font-weight: 600; overflow-wrap: anywhere; color: var(--text); }
  .card-endpoint { margin: 0; padding: 0.375rem 0.5rem; border: 1px solid var(--border); border-radius: var(--ui-control-radius); background: var(--surface); }
  .card-endpoint code { font-size: 0.7rem; overflow-wrap: anywhere; color: var(--muted); }
  .card-meta { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .card-error { margin: 0; font-size: 0.75rem; color: var(--danger); }
  .card-check { margin: 0; font-size: 0.75rem; color: var(--muted); }
  .card-check[data-tone="danger"] { color: var(--danger); }
  .card-send { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr)); gap: 0.5rem; align-items: end; }
  .card-send .field input { width: 100%; min-width: 0; min-height: var(--ui-control-height); }
  .card-send button { align-self: end; }
  .card-feedback { margin: 0; padding: 0.5rem 0.625rem; font-size: 0.8125rem; }
  .card-confirm { margin: 0; padding: 0.5rem 0.625rem; border: 1px solid var(--danger); border-radius: var(--feature-panel-radius); background: var(--danger-bg); color: var(--text); font-size: 0.8125rem; }
  .card-confirm-actions { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.5rem; }
  .card-foot { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0.5rem; align-items: start; }
  .card-foot button { justify-self: start; min-width: 0; white-space: normal; }
  .card-foot .card-delete {
    display: grid;
    place-items: center;
    min-width: var(--ui-control-height);
    padding-inline: 0;
    color: var(--danger);
  }
  .pill { display: inline-block; padding: 0.0625rem 0.4375rem; border: 1px solid var(--border); border-radius: 999px; font-size: 0.7rem; color: var(--muted); }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .pill[data-tone="danger"] { color: var(--danger); background: var(--danger-bg); border-color: var(--danger); }
  .card-meta { margin-top: 0.5rem; }
  .card-send .field { min-width: 0; }
  @container (max-width: 20rem) {
    .test-label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  @container (max-width: 36rem) {
    .card-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
</style>
