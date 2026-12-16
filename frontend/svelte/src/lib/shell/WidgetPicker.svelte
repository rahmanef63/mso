<script lang="ts">
  import type { ChromeProfile } from "./chrome-profile.ts";
  import type { SysStats } from "../host-api.ts";
  import { readLocalWidget, readWidget } from "./widget-data.ts";
  import { WIDGET_META, type WidgetId, type WidgetState } from "./widget-registry.ts";

  let {
    chrome,
    config,
    now,
    stats,
    onClose,
    onToggle,
    onVisibilityChange,
  }: {
    chrome: ChromeProfile;
    config: WidgetState;
    now: Date;
    stats: SysStats | null;
    onClose: () => void;
    onToggle: (id: WidgetId) => void;
    onVisibilityChange: (on: boolean) => void;
  } = $props();

  const titleId = $props.id();
  let done = $state<HTMLButtonElement>();
  let mobile = $derived(chrome === "ios" || chrome === "android");
  let widgets = $derived(WIDGET_META.filter((widget) => widget.description || config.enabled.includes(widget.id)));

  function open(dialog: HTMLDialogElement) {
    dialog.showModal();
    done?.focus({ preventScroll: true });
    return () => dialog.close();
  }

  function handleBackdrop(event: MouseEvent & { currentTarget: HTMLDialogElement }) {
    if (event.target !== event.currentTarget) return;
    const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
  }

  function handleToggle(id: WidgetId, available: boolean) {
    // Removing a legacy entry takes its button out of the list.
    if (!available) done?.focus();
    onToggle(id);
  }
</script>

{#snippet widgetGlyph(id: WidgetId)}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {#if id === "cpu"}
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="0.5" />
      <path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3" />
    {:else if id === "mem"}
      <path d="M3 7h18v9H3zM7 10v3m5-3v3m5-3v3M7 16v2m5-2v2m5-2v2" />
    {:else if id === "disk"}
      <rect x="4" y="7" width="16" height="11" rx="2" />
      <path d="M4 14h16m-12 2h.01m3.5 0h.01" />
    {:else if id === "net"}
      <path d="M8 5v14m-4-4 4 4 4-4m4 4V5m-4 4 4-4 4 4" />
    {:else if id === "uptime"}
      <circle cx="12" cy="13.5" r="6.5" />
      <path d="M10 3h4m-2 0v4m5 1 2-2m-7 4v3.5l2 1.5" />
    {:else if id === "clock"}
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7v5l3 2" />
    {:else if id === "calendar"}
      <rect x="4" y="6" width="16" height="14" rx="2" />
      <path d="M8 4v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2" />
    {:else}
      <rect x="5" y="5" width="14" height="14" rx="3" />
      <path d="M9 12h6" />
    {/if}
  </svg>
{/snippet}

<dialog
  class="widget-picker"
  data-chrome={chrome}
  aria-labelledby={titleId}
  {@attach open}
  oncancel={(event) => { event.preventDefault(); onClose(); }}
  onclick={handleBackdrop}
  onkeydown={(event) => event.stopPropagation()}
>
  <header>
    <h2 id={titleId}>{mobile ? "Widgets" : chrome === "windows" ? "Manage widgets" : "Edit Widgets"}</h2>
    <button type="button" bind:this={done} onclick={onClose}>Done</button>
  </header>

  <div class="picker-content">
    {#if config.enabled.length > 0}
      <label class="widget-visibility">
        {mobile ? "Show widgets" : "Show desktop widgets"}
        <input type="checkbox" checked={config.on} onchange={(event) => onVisibilityChange(event.currentTarget.checked)} />
      </label>
    {/if}

    <ul>
      {#each widgets as widget (widget.id)}
        {@const added = config.enabled.includes(widget.id)}
        {@const reading = readLocalWidget(widget.id, now) ?? readWidget(widget.id, stats)}
        <li>
          <div class="widget-glyph">{@render widgetGlyph(widget.id)}</div>
          <div class="widget-info">
            <h3>{widget.title}</h3>
            <p>{widget.description ?? "Unavailable in this version"}</p>
            {#if reading}
              <div class="widget-preview">
                <span>{reading.value}</span>
                {#if reading.pct !== null}
                  <div class="preview-track" aria-hidden="true">
                    <div class="preview-fill" style:width={`${reading.pct}%`}></div>
                  </div>
                {/if}
              </div>
            {/if}
          </div>
          <button
            type="button"
            class="widget-choice"
            class:added
            aria-label={`${added ? "Remove" : "Add"} ${widget.title}`}
            onclick={() => handleToggle(widget.id, Boolean(widget.description))}
          >{added ? "Remove" : "Add"}</button>
        </li>
      {/each}
    </ul>
  </div>
</dialog>

<style>
  .widget-picker {
    --picker-radius: 0.875rem;
    --picker-padding: 1rem;
    width: min(36rem, calc(100% - 2rem));
    max-width: none;
    max-height: min(42rem, calc(100dvh - 2rem));
    padding: 0;
    overflow: hidden;
    color: var(--text);
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: var(--picker-radius);
    box-shadow: var(--shadow-win);
  }

  .widget-picker[open] {
    display: flex;
    flex-direction: column;
  }

  .widget-picker::backdrop {
    background: rgb(0 0 0 / 0.36);
  }

  .widget-picker[data-chrome="windows"] {
    --picker-radius: 0.5rem;
    width: min(26rem, calc(100% - 2rem));
    margin-inline: auto 1rem;
  }

  .widget-picker[data-chrome="dashboard"] {
    --picker-radius: 0.5rem;
    --picker-padding: 0.75rem;
    width: min(31rem, calc(100% - 2rem));
  }

  .widget-picker:is([data-chrome="ios"], [data-chrome="android"]) {
    --picker-radius: 1.25rem 1.25rem 0 0;
    width: min(34rem, 100%);
    max-height: 88dvh;
    margin-block: auto 0;
  }

  .widget-picker[data-chrome="android"] {
    --picker-radius: 1.75rem 1.75rem 0 0;
    --picker-padding: 1.25rem;
  }

  header,
  .widget-visibility {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  header {
    flex: none;
    padding: 0.625rem var(--picker-padding);
    border-bottom: 1px solid var(--border);
  }

  h2, h3, p, ul {
    margin: 0;
  }

  header button {
    font-weight: 600;
  }

  .picker-content {
    min-height: 0;
    padding: var(--picker-padding);
    padding-bottom: max(var(--picker-padding), env(safe-area-inset-bottom));
    overflow: auto;
    overscroll-behavior: contain;
  }

  .widget-visibility {
    min-height: 2.75rem;
    margin-bottom: 0.75rem;
    font-size: 0.875rem;
  }

  .widget-visibility input {
    width: 1.25rem;
    min-height: 1.25rem;
    margin: 0;
    accent-color: var(--accent);
  }

  ul {
    display: grid;
    gap: 0.5rem;
    padding: 0;
    list-style: none;
  }

  [data-chrome="macos"] ul {
    grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr));
  }

  li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.625rem;
    min-width: 0;
    padding: 0.625rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0.5rem;
  }

  [data-chrome="macos"] li {
    min-height: 5.5rem;
    border-radius: 0.75rem;
  }

  [data-chrome="android"] li {
    border-radius: 1rem;
  }

  .widget-glyph {
    display: grid;
    place-items: center;
    width: 2.125rem;
    aspect-ratio: 1;
    color: var(--text);
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: 0.625rem;
  }

  .widget-glyph svg {
    width: 1.25rem;
    height: 1.25rem;
  }

  .widget-info {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .widget-info p {
    font-size: 0.8rem;
    color: var(--muted);
  }

  .widget-preview {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    margin-top: 0.15rem;
    color: var(--text);
    font-size: 0.8rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .preview-track {
    flex: 1;
    max-width: 4rem;
    height: 0.25rem;
    overflow: hidden;
    background: var(--border);
    border-radius: 1rem;
  }

  .preview-fill {
    height: 100%;
    background: var(--accent);
  }

  .widget-choice {
    min-width: 4.75rem;
    background: var(--panel-solid);
  }

  .widget-choice:not(.added) {
    color: var(--accent-text);
    background: var(--accent);
  }

  .widget-choice:focus-visible,
  header button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  :is([data-chrome="ios"], [data-chrome="android"]) button {
    min-height: 2.75rem;
  }
</style>
