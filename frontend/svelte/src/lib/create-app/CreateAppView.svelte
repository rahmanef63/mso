<script lang="ts">
  import { tick } from "svelte";
  import {
    createShellAppsController, isPlainHttpUrl, type ShellAppsState,
  } from "./create-app-api.ts";
  import { TILE_CATEGORIES, slugifyAppId, validateDraft, type LaunchMode } from "./create-app-draft.ts";
  import AppDraftForm from "./AppDraftForm.svelte";
  import ShellAppRegistry from "./ShellAppRegistry.svelte";
  import { deleteWinStateKey, getWinState, setWinState } from "../shell/window-feature-state";

  let { role = null, winId }: { role?: "viewer" | "operator" | "owner" | null; winId?: string } = $props();
  const uid = $props.id();
  type DraftState = { appId: string; title: string; description: string; url: string; mode: LaunchMode; categoryId: string };

  let view = $state<ShellAppsState>({ kind: "loading" });
  let appId = $state("");
  let title = $state("");
  let description = $state("");
  let url = $state("");
  let mode = $state<LaunchMode>("embed");
  let categoryId = $state<string>(TILE_CATEGORIES[0]!.id);
  let touched = $state(false);

  let confirmRemoveId = $state<string | null>(null);
  let controller: ReturnType<typeof createShellAppsController> | undefined;
  let registryPanel = $state<HTMLElement>();

  let isOwner = $derived(role === "owner");
  let slug = $derived(slugifyAppId(appId || title));
  let issues = $derived(validateDraft({ id: slug, title, description, url, mode }));
  let registryOpen = $state(false);
  let canSave = $derived(view.kind === "ready" && view.snapshot.configurable && !view.busy);
  let canSubmit = $derived(issues.length === 0);
  let draftInput = $derived({ id: slug, title: title.trim(), description: description.trim(), url: url.trim(), mode });
  let manifest = $derived(JSON.stringify({
    ...draftInput,
    url: isPlainHttpUrl(draftInput.url) ? new URL(draftInput.url).href : "",
  }, null, 2));
  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    return view.snapshot.apps.length === 0 ? "empty" : "ready";
  });

  export function refresh() {
    if (isOwner) void controller?.refresh();
  }

  $effect(() => {
    if (!isOwner) {
      resetDraft();
      registryOpen = false;
      confirmRemoveId = null;
      view = { kind: "loading" };
      deleteWinStateKey(winId, "create-app.draft");
      return;
    }
    const saved = getWinState<DraftState | null>(winId, "create-app.draft", null);
    if (saved) ({ appId, title, description, url, mode, categoryId } = saved);
    const next = createShellAppsController((state) => { view = state; });
    controller = next;
    void next.refresh();
    return () => {
      next.dispose();
      if (controller === next) controller = undefined;
    };
  });

  $effect(() => {
    if (isOwner) setWinState(winId, "create-app.draft", { appId, title, description, url, mode, categoryId });
  });

  function resetDraft() {
    appId = "";
    title = "";
    description = "";
    url = "";
    mode = "embed";
    categoryId = TILE_CATEGORIES[0]!.id;
    touched = false;
  }

  async function handleCreate(event: SubmitEvent) {
    event.preventDefault();
    if (!isOwner || !canSave) return;
    touched = true;

    if (!canSubmit) {
      const form = event.currentTarget as HTMLFormElement;
      await tick();
      form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
      return;
    }

    if (await controller?.create(draftInput)) {
      resetDraft();
      registryOpen = true;
      await tick();
      registryPanel?.focus();
    }
  }
</script>

<section aria-labelledby={`${uid}-title`} aria-busy={isOwner && view.kind === "loading"} data-create-app-state={stateTag}>
  <header class="feature-header ca-bar">
    <div class="ca-flex">
      <h2 class="app-title" id={`${uid}-title`}>Create App</h2>
    </div>
    {#if isOwner}
      <button type="button" disabled={view.kind === "loading" || (view.kind === "ready" && view.busy)} onclick={refresh}>
        {view.kind === "loading" ? "Loading..." : "Refresh"}
      </button>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to register or remove shell apps. Sign in from an Owner device to manage external apps.
    </p>
  {:else}
    {#if view.kind === "ready" && !view.snapshot.configurable}
      <p class="utility-caption" role="status">Preview only. Your deployment manages installed apps.</p>
    {/if}
    <div class="ca-switch tabs" role="group" aria-label="App builder">
      <button type="button" aria-pressed={!registryOpen} disabled={view.kind === "ready" && view.busy}
        onclick={() => { registryOpen = false; confirmRemoveId = null; }}>App draft</button>
      <button type="button" aria-pressed={registryOpen} disabled={view.kind === "ready" && view.busy}
        onclick={() => { registryOpen = true; }}>Installed apps</button>
    </div>
    {#if !registryOpen}
    <div class="ca-layout">
      <form onsubmit={handleCreate} novalidate class="ca-form">
        <fieldset class="ca-inputs" disabled={view.kind === "ready" && view.busy}>
          <AppDraftForm
          {appId} {title} {description} {url} {mode} {categoryId} {issues} {touched}
          onCategorySelect={(id) => { categoryId = id; }}
          onModeSelect={(next) => { mode = next; }}
          onChange={(field, value) => {
            if (field === "id") appId = value;
            if (field === "title") title = value;
            if (field === "description") description = value;
            if (field === "url") url = value;
          }}
          />
        </fieldset>

        {#if view.kind === "ready" && view.error}<p class="feedback error" role="alert">{view.error}</p>{/if}
        {#if view.kind === "error"}<p class="feedback error" role="alert">{view.message}</p>{/if}

        <div class="ca-actions">
          {#if view.kind === "ready" && view.snapshot.configurable}
          <button type="submit" class="primary" disabled={!canSave}>
            {view.kind === "ready" && view.busy ? "Saving..." : "Create app"}
          </button>
          {/if}
          {#if appId || title || description || url || mode !== "embed" || categoryId !== TILE_CATEGORIES[0]!.id}
            <button type="button" disabled={view.kind === "ready" && view.busy} onclick={resetDraft}>Clear draft</button>
          {/if}
          {#if touched && !canSubmit}<span class="ca-hint">{issues.length} field{issues.length === 1 ? "" : "s"} need attention</span>{/if}
        </div>
      </form>
      <section class="ca-manifest" aria-label="Manifest preview">
        <h3>Manifest preview</h3>
        <pre>{manifest}</pre>
      </section>
    </div>
    {:else}
    <section class="ca-registry-panel" bind:this={registryPanel} tabindex="-1" aria-label="Installed apps">
      {#if view.kind === "loading"}
        <p class="ca-hint" role="status">Loading registered shell apps...</p>
      {:else if view.kind === "error"}
        <p class="feedback error" role="alert">{view.message}</p>
      {:else}
        <ShellAppRegistry
          snapshot={view.snapshot}
          busy={view.busy}
          {confirmRemoveId}
          notice={view.notice}
          error={view.error}
          onRequestRemove={(id) => { confirmRemoveId = id; }}
          onCancelRemove={() => { confirmRemoveId = null; }}
          onRemove={async (id) => {
            const removed = await controller?.remove(id);
            if (removed) confirmRemoveId = null;
            return Boolean(removed);
          }}
        />
      {/if}
    </section>
    {/if}
  {/if}
</section>

<style>
  .ca-bar { flex-wrap: wrap; gap: 0.5rem; }
  .ca-flex { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; min-width: 0; }
  .ca-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1rem; margin-top: 1rem; min-width: 0; }
  .ca-form { display: grid; gap: 0.75rem; align-content: start; min-width: 0; }
  .ca-hint { font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .ca-actions { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .ca-inputs { margin: 0; padding: 0; border: none; min-width: 0; }
  .ca-switch { display: flex; flex-wrap: wrap; gap: 0.25rem; margin-block-start: var(--feature-gap); }
  .ca-switch [aria-pressed="true"] { background: var(--feature-action); color: var(--accent-text); }
  .ca-manifest { min-width: 0; align-self: start; background: var(--feature-panel); padding: var(--feature-gap, 0.75rem);
    border: var(--feature-rule); border-radius: var(--feature-panel-radius); }
  .ca-manifest pre { font: 0.875em/1.55 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; margin-bottom: 0; }
  .ca-registry-panel { min-width: 0; margin-block-start: var(--feature-gap); }
  @container feature (max-width: 47rem) {
    .ca-layout { grid-template-columns: minmax(0, 1fr); }
    .ca-switch button { flex: 1 1 auto; }
  }
  button, input, select, textarea { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, input, select, textarea):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
