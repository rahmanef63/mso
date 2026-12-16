<script lang="ts">
  import { LIVE_WALLPAPERS, type LiveWallpaperId } from "./live-wallpaper-prefs.ts";

  let { choice, disabled = false, onSelect }: {
    choice: LiveWallpaperId | null;
    disabled?: boolean;
    onSelect: (next: LiveWallpaperId | null) => void;
  } = $props();

  const options = [{ id: null, label: "Off" }, ...LIVE_WALLPAPERS];
</script>

<fieldset {disabled}>
  <legend>Live wallpaper</legend>
  <div class="choices">
    {#each options as option (option.label)}
      <button
        type="button"
        aria-pressed={choice === option.id}
        onclick={() => { if (choice !== option.id) onSelect(option.id); }}
      >
        {option.label}
      </button>
    {/each}
  </div>
</fieldset>

<style>
  fieldset { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
  legend { padding: 0; margin-block-end: 0.375rem; color: var(--label); font-size: 0.875rem; font-weight: 500; }
  .choices { display: flex; flex-wrap: wrap; gap: 0.375rem; }
  button { min-height: var(--ui-control-height); }
  button[aria-pressed="true"] {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, var(--panel-solid));
    color: var(--text);
  }
</style>
