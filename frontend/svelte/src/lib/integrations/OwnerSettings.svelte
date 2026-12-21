<script lang="ts">
  import { ApiError, type IntegrationUserProfile } from "./integrations-api.ts";
  import { deleteOwner, duplicateOwner, renameOwner, setDefaultOwner } from "./integrations-manage-api.ts";

  // Settings for the credential owner on screen: set as default, rename, duplicate
  // and delete. After a rename, duplicate or delete the console moves to the owner
  // that now holds the work, so `onOwnerChanged` names it (null means the default).
  let {
    profile,
    onOwnerChanged,
  }: {
    profile: IntegrationUserProfile;
    onOwnerChanged: (message: string, nextOwner: string | null, originalOwner: string) => void;
  } = $props();

  let form = $state<"rename" | "duplicate" | null>(null);
  let confirmingDelete = $state(false);
  let busy = $state(false);
  let error = $state("");
  let target = $state("");
  let label = $state("");
  let copyCredentials = $state(false);

  function openForm(next: "rename" | "duplicate") {
    error = "";
    confirmingDelete = false;
    form = next;
    target = next === "rename" ? profile.id : `${profile.id}-copy`;
    label = next === "rename" ? profile.label : `${profile.label} copy`;
    copyCredentials = false;
  }

  function close() {
    form = null;
    confirmingDelete = false;
    error = "";
  }

  async function run(task: (signal: AbortSignal) => Promise<void>, message: string, nextOwner: string | null) {
    if (busy) return;
    const originalOwner = profile.id;
    busy = true;
    error = "";
    try {
      await task(new AbortController().signal);
      close();
      onOwnerChanged(message, nextOwner, originalOwner);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "The change could not be saved.";
    } finally {
      busy = false;
    }
  }

  function submit() {
    const id = profile.id;
    const next = target.trim();
    if (form === "rename") void run((s) => renameOwner(id, next, label, s), `Owner ${id} renamed to ${next}.`, next);
    if (form === "duplicate") {
      void run((s) => duplicateOwner(id, next, label, copyCredentials, s), `Owner ${id} copied to ${next}.`, next);
    }
  }
</script>

<section class="owner-settings" aria-labelledby="owner-settings-title">
  <h3 id="owner-settings-title">Credential owner</h3>
  <p class="owner-settings-name">
    <strong>{profile.label}</strong> <code>{profile.id}</code>
    {#if profile.isDefault}<span class="int-pill" data-tone="ok">default</span>{/if}
    <span class="int-hint">{profile.connectionCount} connection(s)</span>
  </p>
  <p class="int-hint">Owners keep service accounts apart. They do not give anyone access to MSO itself.</p>

  {#if confirmingDelete}
    <p role="alert">Delete owner {profile.id} and all of its connections? Folder routes are removed. Demo logins remain under this ID.</p>
    <div class="owner-settings-row">
      <button type="button" class="int-btn-secondary owner-danger" disabled={busy}
        onclick={() => void run((s) => deleteOwner(profile.id, s), `Owner ${profile.id} deleted.`, null)}>
        {busy ? "Working..." : "Confirm delete"}
      </button>
      <button type="button" class="int-btn-secondary" disabled={busy} onclick={close}>Cancel</button>
    </div>
  {:else if form}
    <form class="owner-settings-form" onsubmit={(event) => { event.preventDefault(); submit(); }}>
      <div class="field">
        <label for="owner-target">{form === "rename" ? "New owner id" : "Id for the copy"}</label>
        <input id="owner-target" bind:value={target} autocomplete="off" />
      </div>
      <div class="field">
        <label for="owner-label">Display label</label>
        <input id="owner-label" bind:value={label} maxlength="120" autocomplete="off" />
      </div>
      {#if form === "rename"}
        <p class="int-hint">Renaming disconnects Google accounts. Demo logins stay under the old owner ID. Move or remove them before renaming.</p>
      {/if}
      {#if form === "duplicate"}
        <label class="owner-settings-check">
          <input type="checkbox" bind:checked={copyCredentials} /> Copy saved credentials too
        </label>
      {/if}
      <div class="owner-settings-row">
        <button type="submit" class="int-btn-primary" disabled={busy || !target.trim() || !label.trim()}>
          {busy ? "Working..." : form === "rename" ? "Rename owner" : "Duplicate owner"}
        </button>
        <button type="button" class="int-btn-secondary" disabled={busy} onclick={close}>Cancel</button>
      </div>
    </form>
  {:else}
    <div class="owner-settings-row" role="group" aria-label={`Actions for owner ${profile.id}`}>
      {#if !profile.isDefault}
        <button type="button" class="int-btn-secondary" disabled={busy}
          onclick={() => void run((s) => setDefaultOwner(profile.id, s), `${profile.label} is now the default owner.`, profile.id)}>
          Set as default
        </button>
      {/if}
      <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => openForm("rename")}>Rename</button>
      <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => openForm("duplicate")}>Duplicate</button>
      <button type="button" class="int-btn-secondary owner-danger" disabled={busy}
        onclick={() => { error = ""; confirmingDelete = true; }}>Delete owner</button>
    </div>
  {/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
</section>

<style>
  .owner-settings,
  .owner-settings-form {
    display: grid;
    gap: 0.5rem;
  }

  .owner-settings-form {
    max-width: 28rem;
  }

  .owner-settings-name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin: 0;
  }

  .owner-settings-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .owner-settings-check {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.8125rem;
  }

  .owner-danger {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 40%, transparent);
  }
</style>
