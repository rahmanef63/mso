<script lang="ts">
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

<div class="inspector-panel">
  <header class="feature-header">
    <div>
      <h3 class="sr-only">Shell inspector</h3>
      <p class="insp-sub">Runtime and open windows</p>
    </div>
    <button type="button" onclick={refreshBridge}>Refresh bridge</button>
  </header>

  <dl class="insp-metrics" aria-label="Runtime metrics">
    <div class="metric">
      <dt>Runtime mode</dt>
      <dd>{runtimeLabel}</dd>
    </div>
    <div class="metric">
      <dt>API origin</dt>
      <dd>{view.bridge.apiBaseOrigin ?? "Same origin"}</dd>
    </div>
    <div class="metric">
      <dt>Chrome profile</dt>
      <dd>{resolvedChrome}</dd>
    </div>
    <div class="metric">
      <dt>Viewport width</dt>
      <dd>{Number.isFinite(viewportWidth) ? `${Math.round(viewportWidth)} px` : "Unknown"}</dd>
    </div>
    <div class="metric">
      <dt>Session role</dt>
      <dd>{role ?? "Signed out"}</dd>
    </div>
    <div class="metric">
      <dt>Open windows</dt>
      <dd>{rows.length}</dd>
    </div>
    <div class="metric">
      <dt>Focused window</dt>
      <dd>{focusedWindow ? `${focusedWindow.id} (${focusedWindow.app})` : "None"}</dd>
    </div>
  </dl>

  <div class="insp-section">
    <h4>Window stack</h4>
    {#if rows.length === 0}
      <p class="insp-empty">No open windows in the current workspace layout.</p>
    {:else}
      <ul class="window-list" aria-label="Open windows">
        {#each rows as win (win.id)}
          <li>
            <strong>{win.title}</strong>
            <span>{windowFlags(win)}</span>
            <small>{win.app} · ID {win.id} · Z {win.z}</small>
          </li>
        {/each}
      </ul>
      <div class="table-wrap">
        <table class="insp-table">
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">App</th>
              <th scope="col">Title</th>
              <th scope="col">Z</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {#each rows as win (win.id)}
              <tr class:is-focused={layout.focused === win.id}>
                <td><code>{win.id}</code></td>
                <td>{win.app}</td>
                <td>{win.title}</td>
                <td class="num">{win.z}</td>
                <td>{windowFlags(win)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</div>

<style>
  .inspector-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--feature-gap, 1rem); min-width: 0; }
  .insp-sub { margin: 0.125rem 0 0; font-size: 0.8125rem; color: var(--muted); }
  .insp-metrics {
    margin: 0;
    grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));
    gap: 0.625rem;
  }
  .insp-metrics .metric { padding: var(--feature-gap, 0.75rem); min-width: 0; overflow-wrap: anywhere; }
  .insp-metrics .metric:last-child { grid-column: 1 / -1; }
  .insp-metrics dd { font-size: 0.9375rem; }
  .insp-section { display: grid; gap: 0.5rem; min-width: 0; }
  .insp-section h4 { margin: 0; font-size: 0.875rem; font-weight: 600; color: var(--text); }
  .insp-empty { margin: 0; font-size: 0.875rem; color: var(--muted); }
  .table-wrap {
    overflow-x: auto; border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.5rem);
    background: var(--feature-panel, var(--surface));
  }
  .insp-table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
  .insp-table th, .insp-table td {
    padding: 0.5rem 0.625rem; text-align: left; border-bottom: 1px solid var(--border);
  }
  .insp-table th { font-weight: 600; color: var(--muted); background: var(--panel); }
  .insp-table tbody tr:last-child td { border-bottom: 0; }
  .insp-table tr.is-focused td { font-weight: 600; }
  .insp-table .num { font-variant-numeric: tabular-nums; }
  .insp-table code { font-size: 0.8125rem; }
  .window-list { display: none; }
  @container feature (max-width: 34rem) {
    .table-wrap { display: none; }
    .window-list { display: block; padding: 0; margin: 0; list-style: none; }
    .window-list li {
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 0.75rem;
      overflow-wrap: anywhere; padding: 0.75rem 0; border-top: 1px solid var(--border);
    }
    .window-list strong { flex: 1 1 8rem; }
    .window-list span { font-size: 0.875rem; }
    .window-list small { width: 100%; color: var(--muted); }
  }
</style>
