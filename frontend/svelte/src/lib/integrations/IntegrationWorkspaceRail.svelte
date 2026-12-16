<script lang="ts">
  /**
   * Far-left user workspace rail for the integrations console.
   *
   * One button per credential owner, plus an inline popover that creates a new
   * workspace. The rail never filters to "all users": a mixed count would hide
   * which account owns a connection, so every selection names exactly one owner.
   */
  import { ApiError } from "../host-api.ts";
  import { userHue, userInitials, type IntegrationUserFacet } from "./integrations-filters.ts";
  import { createIntegrationUser } from "./integrations-setup-api.ts";
  import { validateWorkspaceId } from "./integrations-view-state.ts";

  let {
    facets,
    activeOwner,
    loading = false,
    onSelectOwner,
    onUserCreated,
  }: {
    facets: IntegrationUserFacet[];
    activeOwner: string | null;
    loading?: boolean;
    onSelectOwner: (userId: string) => void;
    onUserCreated: (userId: string, label: string) => void;
  } = $props();

  let showCreate = $state(false);
  let userId = $state("");
  let label = $state("");
  let busy = $state(false);
  let error = $state("");
  let addButton = $state<HTMLButtonElement | null>(null);
  let idInput = $state<HTMLInputElement | null>(null);
  let activeController: AbortController | undefined;
  let dialog = $state<HTMLDialogElement>();

  $effect(() => () => {
    activeController?.abort();
    activeController = undefined;
  });

  $effect(() => {
    if (showCreate && dialog) {
      dialog.showModal();
      idInput?.focus();
    }
  });

  function toggleCreate() {
    if (showCreate) {
      closeCreate();
      return;
    }
    showCreate = true;
    error = "";
  }

  function closeCreate() {
    dialog?.close();
    activeController?.abort();
    activeController = undefined;
    showCreate = false;
    userId = "";
    label = "";
    error = "";
    busy = false;
    addButton?.focus();
  }

  async function submitCreate(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;

    const validation = validateWorkspaceId(userId, facets.map((f) => f.id));
    if (validation) {
      error = validation;
      return;
    }

    error = "";
    busy = true;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;

    const submittedId = userId.trim();
    const submittedLabel = label.trim() || submittedId;

    try {
      const created = await createIntegrationUser({ user: submittedId, label: submittedLabel }, controller.signal);
      if (controller.signal.aborted) return;
      closeCreate();
      onUserCreated(created.user, submittedLabel);
    } catch (cause) {
      if (controller.signal.aborted) return;
      error = cause instanceof ApiError ? cause.message : "Could not create user workspace.";
    } finally {
      if (activeController === controller) {
        activeController = undefined;
        busy = false;
      }
    }
  }
</script>

<aside class="int-rail" aria-label="User workspaces">
  <div class="int-rail-sticky">
    <div class="int-rail-list" role="group" aria-label="Credential owner">
      {#each facets as facet (facet.id)}
        <div class="int-rail-item">
          <button
            type="button"
            class="int-rail-btn"
            aria-pressed={activeOwner === facet.id}
            aria-busy={loading && activeOwner === facet.id}
            aria-label={`${userInitials(facet.id)} ${facet.label} ${facet.connectionCount} ${facet.connectionCount === 1 ? "connection" : "connections"}${facet.isDefault ? " (default)" : ""}`}
            title={`${facet.label} (${facet.id}) · ${facet.connectionCount} connected`}
            style={`--hue:${userHue(facet.id)}`}
            onclick={() => onSelectOwner(facet.id)}
          >
            <span class="int-rail-avatar" aria-hidden="true">{userInitials(facet.id)}</span>
            <span class="int-workspace-name">{facet.label}</span>
            {#if facet.isDefault}
              <span class="int-rail-default" aria-hidden="true"></span>
            {/if}
            <span class="int-rail-count" aria-hidden="true">{facet.connectionCount}</span>
          </button>
        </div>
      {/each}
    </div>

    <button
      bind:this={addButton}
      type="button"
      class="int-rail-add"
      aria-label="Create user workspace"
      aria-expanded={showCreate}
      title="Create user workspace"
      onclick={toggleCreate}
    >+</button>
  </div>

  {#if showCreate}
    <dialog
      bind:this={dialog}
      class="feature-dialog"
      aria-label="Create user workspace"
      oncancel={event => { event.preventDefault(); if (!busy) closeCreate(); }}
    >
      <p class="int-rail-popover-title">New user workspace</p>
      {#if error}
        <p class="feedback error" role="alert">{error}</p>
      {/if}
      <form class="int-rail-form" onsubmit={(e) => void submitCreate(e)}>
        <div class="int-rail-field">
          <label for="int-new-workspace-id">Workspace id</label>
          <input
            bind:this={idInput}
            id="int-new-workspace-id"
            bind:value={userId}
            placeholder="team-ops"
            autocomplete="off"
            disabled={busy}
          />
        </div>
        <div class="int-rail-field">
          <label for="int-new-workspace-label">Display label</label>
          <input
            id="int-new-workspace-label"
            bind:value={label}
            placeholder="Team Ops"
            autocomplete="off"
            disabled={busy}
          />
        </div>
        <div class="int-rail-form-actions">
          <button type="button" class="int-btn-secondary" disabled={busy} onclick={closeCreate}>
            Cancel
          </button>
          <button type="submit" class="int-btn-primary" disabled={busy || !userId.trim()}>
            {busy ? "Creating..." : "Create workspace"}
          </button>
        </div>
      </form>
    </dialog>
  {/if}
</aside>

<style>
  dialog { width: 24rem; overflow-wrap: anywhere; }
  .int-rail-form { margin-top: var(--feature-gap); }
  .int-rail-field { min-width: 0; }
</style>
