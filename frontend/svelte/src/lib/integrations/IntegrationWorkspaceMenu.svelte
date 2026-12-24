<script lang="ts">
  /**
   * The workspace dropdown at the top of the integrations sidebar.
   *
   * One radio item per credential owner, then "New workspace". There is no
   * "all users" item: a mixed count would hide which account owns a connection,
   * so every selection names exactly one owner.
   */
  import "./IntegrationWorkspace.css";
  import { tick } from "svelte";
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
  let idInput = $state<HTMLInputElement | null>(null);
  let activeController: AbortController | undefined;
  let dialog = $state<HTMLDialogElement>();
  let open = $state(false);
  let root = $state<HTMLElement | null>(null);
  let trigger = $state<HTMLButtonElement | null>(null);
  let menu = $state<HTMLDivElement | null>(null);
  let active = $derived(facets.find((facet) => facet.id === activeOwner) ?? null);

  const connectionText = (count: number) => `${count} ${count === 1 ? "connection" : "connections"}`;

  async function openMenu() {
    open = true;
    await tick();
    (menu?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu?.querySelector<HTMLElement>("button"))?.focus();
  }

  function closeMenu(refocus = true) {
    open = false;
    if (refocus) trigger?.focus();
  }

  function choose(id: string) {
    closeMenu();
    onSelectOwner(id);
  }

  function onMenuKeydown(event: KeyboardEvent) {
    const items = Array.from(menu?.querySelectorAll<HTMLElement>("button") ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next !== undefined) items[(next + items.length) % items.length]?.focus();
    else if (event.key === "Escape") closeMenu();
    else if (event.key === "Tab") { closeMenu(); return; }
    else return;
    event.preventDefault();
    // The window shell also listens for Escape.
    event.stopPropagation();
  }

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

  function openCreate() {
    open = false;
    error = "";
    showCreate = true;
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
    trigger?.focus();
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

<svelte:window onpointerdown={(event) => { if (open && !root?.contains(event.target as Node)) closeMenu(false); }} />

<div class="int-ws" bind:this={root}>
  <button
    bind:this={trigger}
    type="button"
    class="int-ws-btn"
    aria-haspopup="menu"
    aria-expanded={open}
    aria-busy={loading}
    aria-label={active ? `Workspace: ${active.label}, ${connectionText(active.connectionCount)}` : "Choose a workspace"}
    onclick={() => { if (open) closeMenu(); else void openMenu(); }}
    onkeydown={(event) => { if (!open && event.key === "ArrowDown") { event.preventDefault(); void openMenu(); } }}
  >
    {#if active}
      <span class="int-ws-avatar" aria-hidden="true" style={`--hue:${userHue(active.id)}`} data-initials={userInitials(active.id)}></span>
    {/if}
    <span class="int-ws-text">
      <span class="int-ws-name">{active?.label ?? "Workspace"}</span>
      <span class="int-ws-meta">{active ? connectionText(active.connectionCount) : "Choose one"}</span>
    </span>
    <svg class="int-ws-chevron" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m3.5 4.5 2.5-2.5 2.5 2.5M3.5 7.5 6 10l2.5-2.5" />
    </svg>
  </button>

  {#if open}
    <div bind:this={menu} class="int-ws-menu" role="menu" aria-label="Workspaces" tabindex="-1" onkeydown={onMenuKeydown}>
      <div class="int-ws-list" role="group" aria-label="Credential owner">
        {#each facets as facet (facet.id)}
          <button
            type="button"
            class="int-ws-item"
            role="menuitemradio"
            aria-checked={activeOwner === facet.id}
            aria-label={`${facet.label}, ${connectionText(facet.connectionCount)}${facet.isDefault ? ", default" : ""}`}
            tabindex="-1"
            onclick={() => choose(facet.id)}
          >
            <span class="int-ws-avatar" aria-hidden="true" style={`--hue:${userHue(facet.id)}`} data-initials={userInitials(facet.id)}></span>
            <span class="int-ws-text">
              <span class="int-ws-name">{facet.label}</span>
              <span class="int-ws-meta">{connectionText(facet.connectionCount)}{facet.isDefault ? " · default" : ""}</span>
            </span>
            {#if activeOwner === facet.id}
              <svg class="int-ws-check" viewBox="0 0 12 12" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 6.3 4.8 9 9.8 3.2" /></svg>
            {/if}
          </button>
        {/each}
      </div>
      <div class="int-ws-sep" role="separator"></div>
      <button type="button" class="int-ws-item" role="menuitem" tabindex="-1" onclick={openCreate}>
        <span class="int-ws-avatar int-ws-plus" aria-hidden="true">+</span>
        <span class="int-ws-name">New workspace</span>
      </button>
    </div>
  {/if}

  {#if showCreate}
    <dialog
      bind:this={dialog}
      class="feature-dialog"
      aria-label="Create user workspace"
      oncancel={event => { event.preventDefault(); if (!busy) closeCreate(); }}
    >
      <p class="int-ws-title">New user workspace</p>
      {#if error}
        <p class="feedback error" role="alert">{error}</p>
      {/if}
      <form class="int-ws-form" onsubmit={(e) => void submitCreate(e)}>
        <div class="int-ws-field">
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
        <div class="int-ws-field">
          <label for="int-new-workspace-label">Display label</label>
          <input
            id="int-new-workspace-label"
            bind:value={label}
            placeholder="Team Ops"
            autocomplete="off"
            disabled={busy}
          />
        </div>
        <div class="int-ws-form-actions">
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
</div>
