<script lang="ts">
  import { PREVIEW_WIDTHS, type PreviewDevice } from "./demo-adapter.ts";

  const options = [
    { id: "desktop", label: "Fit window", width: 0 },
    { id: "tablet", label: "Tablet", width: PREVIEW_WIDTHS.tablet },
    { id: "phone", label: "Phone", width: PREVIEW_WIDTHS.phone },
  ] as const;

  function resolveDefaultSha(): string {
    try {
      const sha = (globalThis as Record<string, unknown>).__MSO_BUILD_SHA__;
      if (typeof sha === "string" && sha.trim()) return sha.trim();
    } catch { /* ignore */ }
    return "dev";
  }

  let {
    height = $bindable(0),
    visible = true,
    reserveInset = false,
    viewportWidth,
    buildSha = resolveDefaultSha(),
    previewDevice = "desktop",
    onPreviewDeviceChange,
  }: {
    height?: number;
    visible?: boolean;
    reserveInset?: boolean;
    viewportWidth: number;
    buildSha?: string;
    previewDevice?: PreviewDevice;
    onPreviewDeviceChange?: (device: PreviewDevice) => void;
  } = $props();

  let active = $derived(previewDevice !== "desktop" && PREVIEW_WIDTHS[previewDevice] < viewportWidth ? previewDevice : "desktop");
  let displaySha = $derived(buildSha.trim() || "dev");

  function selectDevice(device: PreviewDevice) {
    if (device !== previewDevice) onPreviewDeviceChange?.(device);
  }
</script>

{#if visible}
  <aside bind:offsetHeight={height} class="demo-banner" class:reserve-inset={reserveInset} role="region" aria-label="Demo mode banner" data-preview-device={previewDevice}>
    <div class="demo-banner-info">
      <span class="demo-badge">Demo</span>
      <span class="demo-copy">
        Offline synthetic data <span class="build">· Build <code>{displaySha}</code></span>
      </span>
    </div>

    {#if viewportWidth > PREVIEW_WIDTHS.phone}
    <div class="demo-viewport-controls" role="group" aria-label="Viewport preview size">
      <span class="demo-viewport-label">Viewport</span>
      {#each options.filter(o => o.width < viewportWidth) as option (option.id)}
        <button
          type="button"
          class="demo-viewport-btn"
          class:active={active === option.id}
          aria-pressed={active === option.id}
          title={`${option.label} (${option.width || viewportWidth}px)`}
          onclick={() => selectDevice(option.id)}
        >
          {option.label}
          <span class="demo-width-hint">{option.width || viewportWidth}px</span>
        </button>
      {/each}
    </div>
    {/if}
  </aside>
{/if}

<style>
  .demo-banner {
    position: relative;
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 0.5rem 0.875rem; padding: 0.375rem 0.75rem;
    background: var(--panel-solid, #ffffff); color: var(--text, #1c1c1f);
    border-bottom: 1px solid var(--border, rgba(0, 0, 0, 0.14));
    font-size: 0.8125rem; line-height: 1.35; z-index: 60;
  }
  /* The measured banner occupies the top of the real screen above the mock device. */
  .demo-banner.reserve-inset {
    padding-top: calc(0.375rem + env(safe-area-inset-top, 0px));
    padding-left: max(0.75rem, env(safe-area-inset-left, 0px));
    padding-right: max(0.75rem, env(safe-area-inset-right, 0px));
  }
  .demo-banner-info { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
  .demo-badge {
    display: inline-flex; align-items: center; padding: 0.125rem 0.45rem; border-radius: 999px;
    background: var(--accent, #1f6df0); color: var(--accent-text, #ffffff);
    font-size: 0.75rem; font-weight: 600; letter-spacing: 0.02em;
  }
  .demo-copy { color: var(--text, #1c1c1f); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .demo-copy code { font-family: var(--font-mono, ui-monospace, monospace); font-size: 0.75rem; font-weight: 600; }
  .demo-viewport-controls { display: inline-flex; align-items: center; gap: 0.25rem; flex-wrap: wrap; }
  .demo-viewport-label { margin-right: 0.25rem; color: var(--muted, #52525b); font-size: 0.75rem; font-weight: 600; }
  .demo-viewport-btn {
    display: inline-flex; align-items: center; gap: 0.25rem; min-height: 2rem; padding: 0.2rem 0.5rem;
    border: 1px solid var(--border, rgba(0, 0, 0, 0.16)); border-radius: var(--ui-control-radius);
    background: transparent; color: var(--text, #1c1c1f);
    font: inherit; font-size: 0.75rem; font-weight: 500; cursor: pointer;
  }
  .demo-viewport-btn.active {
    background: var(--accent, #1f6df0); border-color: var(--accent, #1f6df0); color: var(--accent-text, #ffffff);
  }
  .demo-viewport-btn:focus-visible { outline: 2px solid var(--accent, #1f6df0); outline-offset: 2px; }
  .demo-width-hint { opacity: 0.82; font-size: 0.6875rem; }
  @media (max-width: 740px) {
    .build { display: none; }
  }
  @media (max-width: 540px) {
    .demo-viewport-label, .demo-width-hint { display: none; }
    .demo-viewport-controls { margin-inline-start: auto; }
    .demo-viewport-btn { justify-content: center; min-height: 44px; }
  }
</style>
