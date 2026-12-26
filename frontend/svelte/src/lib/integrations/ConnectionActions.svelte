<script lang="ts">
  import { ApiError, type IntegrationConnectionSummary } from "./integrations-api.ts";
  import {
    clearConnectionCredentials,
    copyConnection,
    deleteConnection,
    renameConnection,
    setDefaultConnection,
    shareConnection,
    unshareConnection,
    type ConnectionRef,
  } from "./integrations-manage-api.ts";

  // Actions on one named connection: make default, rename, copy or share to another
  // owner, unshare, clear stored credentials and delete. Destructive actions ask for a
  // second press. Every write targets the row's own owner, not the owner on screen.
  let {
    row,
    users,
    onChanged,
  }: {
    row: IntegrationConnectionSummary;
    users: string[];
    onChanged: (message: string, owner?: string) => void;
  } = $props();

  type Pending = "delete" | "clear" | "unshare";
  type Form = "rename" | "copy" | "share";

  let form = $state<Form | null>(null);
  let pending = $state<Pending | null>(null);
  let busy = $state(false);
  let error = $state("");
  let label = $state("");
  let target = $state("");
  let targetConnection = $state("");
  let copyCredentials = $state(false);
  let makeDefault = $state(false);

  let shared = $derived(row.sharedFrom !== undefined);
  let direct = $derived(row.source === "direct");
  let google = $derived(row.provider.startsWith("google-"));
  let shareable = $derived(!google && row.mcpSignIn === undefined);
  let otherOwners = $derived(users.filter((user) => user !== row.user));
  let ref = $derived<ConnectionRef>({ user: row.user, provider: row.provider, connection: row.id });
  let idPrefix = $derived(`conn-${row.user}-${row.provider}-${row.id}`.replace(/[^A-Za-z0-9_-]/g, "_"));

  function openForm(next: Form) {
    error = "";
    pending = null;
    form = next;
    label = row.label;
    target = otherOwners[0] ?? "";
    targetConnection = row.id;
    copyCredentials = false;
    makeDefault = false;
  }

  function close() {
    form = null;
    pending = null;
    error = "";
  }

  // A write is durable once sent, so it is not aborted when the pane changes: it
  // finishes and reports which owner it changed.
  async function run(task: (signal: AbortSignal) => Promise<void>, message: string, owner = row.user) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await task(new AbortController().signal);
      form = null;
      pending = null;
      onChanged(message, owner);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "The change could not be saved.";
    } finally {
      busy = false;
    }
  }

  function confirmPending() {
    const name = row.label;
    if (pending === "delete") void run((s) => deleteConnection(ref, s), `Connection ${name} deleted.`);
    if (pending === "clear") void run((s) => clearConnectionCredentials(ref, null, s), `Credentials cleared from ${name}.`);
    if (pending === "unshare") void run((s) => unshareConnection(ref, s), `Shared alias ${name} removed.`);
  }

  function submitForm() {
    if (form === "rename") void run((s) => renameConnection(ref, label, s), `Connection renamed to ${label.trim()}.`);
    if (form === "copy") {
      const input = { target, targetConnection, label, copyCredentials: direct && copyCredentials, makeDefault };
      void run((s) => copyConnection(ref, input, s), `Connection copied to ${target}.`);
    }
    if (form === "share") {
      void run((s) => shareConnection(ref, { target, label, makeDefault }, s), `Connection shared with ${target}.`);
    }
  }

  let pendingText = $derived<Record<Pending, string>>({
    delete: "Delete this connection? Its stored credentials are removed too.",
    clear: google ? "Clear stored Google settings and remove authorization from MSO?" : "Remove every stored credential field from this connection?",
    unshare: "Remove this shared alias? The original connection stays with its owner.",
  });
</script>

<div class="conn-actions">
  {#if pending}
    <p class="conn-actions-question" role="alert">{pendingText[pending]}</p>
    <div class="conn-actions-row">
      <button type="button" class="int-btn-secondary conn-danger" disabled={busy} onclick={confirmPending}>
        {busy ? "Working..." : `Confirm ${pending}`}
      </button>
      <button type="button" class="int-btn-secondary" disabled={busy} onclick={close}>Cancel</button>
    </div>
  {:else if form}
    <form class="conn-actions-form" onsubmit={(event) => { event.preventDefault(); submitForm(); }}>
      {#if form !== "rename"}
        <div class="field">
          <label for={`${idPrefix}-target`}>Target owner</label>
          <select id={`${idPrefix}-target`} bind:value={target}>
            {#each otherOwners as user (user)}<option value={user}>{user}</option>{/each}
          </select>
        </div>
      {/if}
      {#if form === "copy"}
        <div class="field">
          <label for={`${idPrefix}-id`}>New connection id</label>
          <input id={`${idPrefix}-id`} bind:value={targetConnection} autocomplete="off" />
        </div>
      {/if}
      <div class="field">
        <label for={`${idPrefix}-label`}>{form === "share" ? "Alias label" : form === "copy" ? "Copy label" : "New label"}</label>
        <input id={`${idPrefix}-label`} bind:value={label} maxlength="120" autocomplete="off" />
      </div>
      {#if form === "copy" && direct}
        <label class="conn-actions-check">
          <input type="checkbox" bind:checked={copyCredentials} /> Copy saved credentials
        </label>
      {/if}
      {#if form !== "rename"}
        <label class="conn-actions-check">
          <input type="checkbox" bind:checked={makeDefault} /> Make it the default for {target || "that owner"}
        </label>
      {/if}
      {#if form === "share"}
        <p class="int-hint">A shared alias is read-only. The credential stays with {row.user}.</p>
      {/if}
      <div class="conn-actions-row">
        <button type="submit" class="int-btn-primary" disabled={busy || !label.trim() || (form !== "rename" && !target)}>
          {busy ? "Working..." : form === "rename" ? "Save label" : form === "copy" ? "Copy connection" : "Share"}
        </button>
        <button type="button" class="int-btn-secondary" disabled={busy} onclick={close}>Cancel</button>
      </div>
    </form>
  {:else}
    <div class="conn-actions-row" role="group" aria-label={`Actions for ${row.label}`}>
      {#if !row.isDefault}
        <button type="button" class="int-btn-secondary" disabled={busy}
          onclick={() => void run((s) => setDefaultConnection(ref, s), `${row.label} is now the default.`)}>Make default</button>
      {/if}
      {#if !shared}
        <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => openForm("rename")}>Rename</button>
        {#if otherOwners.length > 0}
          <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => openForm("copy")}>Copy to owner</button>
          {#if direct && shareable}
            <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => openForm("share")}>Share</button>
          {/if}
        {/if}
        {#if direct && row.hasStoredFields}
          <button type="button" class="int-btn-secondary conn-danger" disabled={busy}
            onclick={() => { error = ""; pending = "clear"; }}>Clear credentials</button>
        {/if}
        <button type="button" class="int-btn-secondary conn-danger" disabled={busy}
          onclick={() => { error = ""; pending = "delete"; }}>Delete</button>
      {:else}
        <button type="button" class="int-btn-secondary conn-danger" disabled={busy}
          onclick={() => { error = ""; pending = "unshare"; }}>Unshare</button>
      {/if}
    </div>
  {/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
</div>

<style>
  .conn-actions {
    display: grid;
    gap: 0.5rem;
    flex-basis: 100%;
  }

  .conn-actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .conn-actions-form {
    display: grid;
    gap: 0.5rem;
    max-width: 28rem;
  }

  .conn-actions-check {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.8125rem;
  }

  .conn-actions-question {
    margin: 0;
    font-size: 0.8125rem;
  }

  .conn-danger {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 40%, transparent);
  }
</style>
