<script lang="ts">
  import UtilityIcon from "./UtilityIcon.svelte";
  import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
  import { CHROME_PROFILES, type ChromeProfile } from "./chrome-profile.ts";
  import type { ShellLayoutState, WindowState } from "./window-store.ts";

  let {
    layout,
    resolvedChrome,
    viewportWidth,
    role,
  }: {
    layout: ShellLayoutState;
    resolvedChrome: ChromeProfile;
    viewportWidth: number;
    role: string | null;
  } = $props();

  let view = $state<{ bridge: ShellBridge; refreshCount: number }>({
    bridge: detectShellBridge(),
    refreshCount: 0,
  });

  let rows = $derived<WindowState[]>(
    layout.order
      .map((id) => layout.windows[id])
      .filter((win): win is WindowState => Boolean(win))
      .sort((a, b) => b.z - a.z),
  );
  let focusedWindow = $derived<WindowState | null>(
    layout.focused ? (layout.windows[layout.focused] ?? null) : null,
  );
  let runtimeLabel = $derived(
    view.bridge.surface === "tauri-desktop" ? "Tauri desktop"
      : view.bridge.surface === "rust-host" ? "Rust host" : "Web",
  );
  let shellLabel = $derived(CHROME_PROFILES.find((profile) => profile.id === resolvedChrome)?.label);

  function refreshBridge() {
    view.bridge = detectShellBridge();
    view.refreshCount += 1;
  }

  function windowFlags(win: WindowState): string {
    const flags: string[] = [];
    if (layout.focused === win.id) flags.push("Focused");
    if (win.minimized) flags.push("Minimized");
    if (win.maximized) flags.push("Maximized");
    return flags.length > 0 ? flags.join(", ") : "Open";
  }
</script>

<div class="utility-panel">
  <span class="sr-only" role="status">{view.refreshCount ? `Runtime refreshed (${view.refreshCount})` : ""}</span>
  <div class="inspector-layout">
    <section class="runtime" aria-labelledby="inspector-runtime">
      <header class="utility-toolbar">
        <h2 id="inspector-runtime">Current runtime</h2>
        <button type="button" class="utility-icon" aria-label="Refresh runtime" title="Refresh runtime" onclick={refreshBridge}>
          <UtilityIcon name="refresh" size={16} />
          <span>Refresh</span>
        </button>
      </header>
      <dl class="utility-properties">
        <div><dt>Surface</dt><dd>{runtimeLabel}</dd></div>
        <div><dt>API origin</dt><dd>{view.bridge.apiBaseOrigin ?? "Same origin"}</dd></div>
        <div><dt>Shell</dt><dd>{shellLabel}</dd></div>
        <div><dt>Viewport width</dt><dd>{Number.isFinite(viewportWidth) ? `${Math.round(viewportWidth)} px` : "Unknown"}</dd></div>
        <div><dt>Device role</dt><dd>{role ?? "Signed out"}</dd></div>
        <div><dt>Focused window</dt><dd>{focusedWindow ? focusedWindow.title : "None"}</dd></div>
      </dl>
    </section>

    <section class="window-stack" aria-labelledby="inspector-stack">
      <h3 class="utility-heading" id="inspector-stack">Open windows <small>{rows.length}</small></h3>
      <p class="utility-caption stack-order">Front to back</p>
      <ol class="utility-group" aria-label="Open windows, front to back">
        {#each rows as win (win.id)}
          <li class:focused={layout.focused === win.id}>
            <div>
              <strong>{win.title}</strong>
              <p class="utility-caption"><code>{win.id}</code> · Layer {win.z}</p>
            </div>
            <span>{windowFlags(win)}</span>
          </li>
        {:else}
          <li>No open windows.</li>
        {/each}
      </ol>
    </section>
  </div>
</div>

<style>
  .inspector-layout {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
    gap: var(--feature-gap);
    align-items: start;
  }
  .runtime {
    padding: var(--feature-gap);
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    background: var(--feature-panel);
    overflow-wrap: anywhere;
  }
  .runtime dl.utility-properties > div { flex-wrap: wrap; row-gap: 0.125rem; }
  .runtime dt { flex: 0 1 auto; }
  .runtime dd { margin-inline-start: auto; max-width: 100%; }
  .window-stack { background: none; padding: 0; min-width: 0; }
  .stack-order { margin-block-end: 0.5rem; }
  button.utility-icon {
    display: inline-flex;
    gap: 0.375rem;
    padding-inline: var(--ui-control-padding);
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--feature-gap);
    padding: var(--feature-gap);
    overflow-wrap: anywhere;
  }
  li span { text-align: end; font-size: var(--feature-command-type); }
  li.focused span { color: var(--feature-action); font-weight: 600; }
</style>
