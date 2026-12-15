<script lang="ts">
  import UtilityIcon from "./UtilityIcon.svelte";
  import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
  import type { ChromeProfile } from "./chrome-profile.ts";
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
      .filter((win): win is WindowState => Boolean(win)),
  );
  let focusedWindow = $derived<WindowState | null>(
    layout.focused ? (layout.windows[layout.focused] ?? null) : null,
  );
  let runtimeLabel = $derived(
    view.bridge.surface === "tauri-desktop"
      ? "tauri-desktop"
      : view.bridge.surface === "rust-host"
        ? "rust-host"
        : "web",
  );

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
  <header class="utility-toolbar">
    <h2>Runtime</h2>
    <button class="utility-icon" aria-label="Refresh bridge" title="Refresh bridge" onclick={refreshBridge}>
      <UtilityIcon name="refresh" />
    </button>
  </header>
  <span class="sr-only" role="status">{view.refreshCount ? `Bridge refreshed (${view.refreshCount})` : ""}</span>
  <dl class="utility-properties" aria-label="Runtime metrics">
    <div><dt>Surface</dt><dd>{runtimeLabel}</dd></div>
    <div><dt>API origin</dt><dd>{view.bridge.apiBaseOrigin ?? "Same origin"}</dd></div>
    <div><dt>Shell</dt><dd>{resolvedChrome}</dd></div>
    <div><dt>Viewport width</dt><dd>{Number.isFinite(viewportWidth) ? `${Math.round(viewportWidth)} px` : "Unknown"}</dd></div>
    <div><dt>Session role</dt><dd>{role ?? "Signed out"}</dd></div>
    <div><dt>Focused window</dt><dd>{focusedWindow ? `${focusedWindow.title} (${focusedWindow.id})` : "None"}</dd></div>
  </dl>

  <section aria-labelledby="inspector-stack">
    <h3 class="utility-heading" id="inspector-stack">Window stack <small>{rows.length} open</small></h3>
    <ol class="utility-group" aria-label="Open windows">
      {#each rows as win (win.id)}
        <li class:focused={layout.focused === win.id}>
          <div>
            <strong>{win.title}</strong>
            <p class="utility-caption">{win.app} · ID {win.id} · Z {win.z}</p>
          </div>
          <span>{windowFlags(win)}</span>
        </li>
      {:else}
        <li>No open windows.</li>
      {/each}
    </ol>
  </section>
</div>

<style>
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
