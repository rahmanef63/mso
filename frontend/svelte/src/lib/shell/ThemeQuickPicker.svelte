<script lang="ts">
  import { untrack } from "svelte";
  import type { DeviceRole } from "../host-api.ts";
  import { createPrefsController, type PrefsState } from "../settings/prefs-api.ts";
  import ThemePresetGallery from "../settings/ThemePresetGallery.svelte";
  import { saveThemePreset } from "../settings/theme-presets.ts";

  let { open, role, onClose, onReturnFocus }: {
    open: boolean;
    role: DeviceRole | null;
    onClose: () => void;
    onReturnFocus?: () => void;
  } = $props();

  const headingId = $props.id();
  let dialog = $state<HTMLDialogElement>();
  let view = $state.raw<PrefsState>({ kind: "loading" });
  let controller: ReturnType<typeof createPrefsController> | undefined;
  let saving = $derived(view.kind === "ready" && view.saving);

  $effect(() => {
    if (!open || !dialog) return;
    const element = dialog;
    const previouslyFocused = document.activeElement;
    const restoreFocus = untrack(() => onReturnFocus);
    const nextController = createPrefsController((next) => { view = next; });
    controller = nextController;
    element.showModal();
    void nextController.refresh();
    return () => {
      nextController.dispose();
      controller = undefined;
      element.close();
      if (restoreFocus) restoreFocus();
      else if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  });

  function closePicker() {
    if (!saving) onClose();
  }

  function selectPreset(name: string | null) {
    if (role !== "owner" || !controller || view.kind !== "ready" || view.saving) return;
    if (name === view.prefs.tweaks?.preset) return;
    void saveThemePreset(controller, view.prefs.tweaks, name);
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby={headingId}
  data-theme-quick-picker
  onkeydown={(event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    closePicker();
  }}
  oncancel={(event) => { event.preventDefault(); closePicker(); }}
  onpointerdown={(event) => { if (event.target === dialog) closePicker(); }}
>
  <div class="picker-content">
    <header>
      <h2 id={headingId}>Theme presets</h2>
      <button type="button" disabled={saving} onclick={closePicker}>Done</button>
    </header>

    {#if role !== "owner"}
      <p class="feedback">Owner access is required to change shared theme presets.</p>
    {/if}
    {#if view.kind === "loading"}
      <p class="feedback" role="status">Loading theme preferences…</p>
    {:else if view.kind === "error"}
      <p class="feedback error" role="alert">{view.message}</p>
      <button type="button" onclick={() => void controller?.refresh()}>Retry</button>
    {:else}
      {#if saving || view.notice}
        <p class="feedback" role="status">{saving ? "Saving theme preset…" : view.notice}</p>
      {/if}
      {#if view.actionError}<p class="feedback error" role="alert">{view.actionError}</p>{/if}
      <div class="gallery">
        <ThemePresetGallery
          activePreset={view.prefs.tweaks?.preset ?? null}
          disabled={role !== "owner" || saving}
          onSelect={selectPreset}
        />
      </div>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(28rem, calc(100% - 2rem));
    max-height: min(34rem, calc(100dvh - 2rem));
    padding: 0;
    color: var(--text);
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: 0.875rem;
    box-shadow: var(--shadow-pop);
  }

  dialog::backdrop { background: rgb(0 0 0 / 32%); }

  .picker-content {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    max-height: inherit;
    padding: 0.875rem;
  }

  header { display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; }
  h2, .feedback { margin: 0; }
  .feedback { color: var(--muted); font-size: 0.875rem; }
  .error { color: var(--danger); }
  .gallery { min-height: 0; overflow-y: auto; padding: 0.25rem; }
  button { min-height: var(--ui-control-height); }
</style>
