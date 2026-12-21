<script lang="ts">
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import { keepDockPopoverVisible } from "./dock-layout.ts";
  import type { DockAppDef } from "./shell-registry.ts";
  import type { windowLabels } from "./taskbar-preview.ts";
  import type { WindowState } from "./window-store.ts";

  // The three popovers the macOS dock opens above a slot: an app folder, a stack of minimized
  // windows, and the open windows of a running app. MacosDock decides which one is open and
  // what each action does; this component draws it.
  type Labels = ReturnType<typeof windowLabels>;
  type Props =
    | {
        kind: "group";
        label: string;
        items: readonly DockAppDef[];
        openAppSet: ReadonlySet<string>;
        onClose: () => void;
        onOpenMember: (item: DockAppDef) => void;
        onContextMenu: (event: MouseEvent, item: DockAppDef) => void;
      }
    | {
        kind: "stack";
        windows: readonly WindowState[];
        labels: Labels;
        onClose: () => void;
        onRestore: (id: string) => void;
      }
    | {
        kind: "app";
        item: DockAppDef;
        windows: readonly WindowState[];
        labels: Labels;
        onPointerEnter: () => void;
        onPointerLeave: () => void;
        onNewWindow: () => void;
        onFocus: (id: string) => void;
        onCloseWindow?: (id: string) => void;
      };

  let p: Props = $props();
</script>

{#if p.kind === "group"}
<div
  class="dock-popover dock-group-popover"
  use:keepDockPopoverVisible
  role="dialog"
  tabindex="-1"
  aria-label={`${p.label} apps`}
>
  <div class="dock-popover-head">
    <span class="dock-popover-title">{p.label}</span>
    <button
      type="button"
      class="dock-popover-close"
      aria-label={`Close ${p.label} folder`}
      onclick={p.onClose}
    >
      Close
    </button>
  </div>
  <div class="dock-group-items">
    {#each p.items as member (member.app)}
      {@const memberRunning = p.openAppSet.has(member.app)}
      <button
        type="button"
        class="dock-group-app-btn"
        title={member.title}
        onclick={() => p.onOpenMember(member)}
        oncontextmenu={(e) => p.onContextMenu(e, member)}
      >
        <span class="dock-group-app-icon">
          <AppSquircleIcon app={member.app} />
        </span>
        <span class="dock-group-app-label">{member.title}</span>
        {#if memberRunning}
          <span class="dock-group-running-pill">Open</span>
        {/if}
      </button>
    {/each}
  </div>
</div>
{:else if p.kind === "stack"}
<div class="dock-popover dock-window-stack" use:keepDockPopoverVisible role="dialog" aria-label="Minimized windows">
  <div class="dock-popover-head">
    <span class="dock-popover-title">Minimized windows</span>
    <button type="button" class="dock-popover-close" onclick={p.onClose}>Close</button>
  </div>
  <div class="dock-win-list">
    {#each p.windows as item (item.id)}
      <button
        type="button"
        class="dock-win-focus"
        aria-label={`Restore ${p.labels.get(item.id) ?? item.title}`}
        onclick={() => p.onRestore(item.id)}
      >
        <span class="dock-group-app-icon"><AppSquircleIcon app={item.app} /></span>
        {p.labels.get(item.id) ?? item.title}
      </button>
    {/each}
  </div>
</div>
{:else}
<div
  class="dock-popover dock-windows-popover"
  use:keepDockPopoverVisible
  role="dialog"
  tabindex="-1"
  aria-label={`${p.item.title} open windows`}
  onpointerenter={p.onPointerEnter}
  onpointerleave={p.onPointerLeave}
>
  <div class="dock-popover-head">
    <span class="dock-popover-title">{p.item.title}</span>
    {#if p.item.multi}
      <button
        type="button"
        class="dock-popover-action"
        onclick={p.onNewWindow}
      >
        New window
      </button>
    {/if}
  </div>
  <div class="dock-win-list">
    {#each p.windows as win (win.id)}
      <div class="dock-win-row">
        <button
          type="button"
          class="dock-win-focus"
          onclick={() => p.onFocus(win.id)}
        >
          <span class="dock-win-title">{p.labels.get(win.id)}</span>
          {#if win.minimized}
            <span class="dock-win-badge">Minimized</span>
          {/if}
        </button>
        {#if p.onCloseWindow}
          <button
            type="button"
            class="dock-win-close"
            aria-label={`Close ${p.labels.get(win.id)}`}
            onclick={() => p.onCloseWindow?.(win.id)}
          >
            ×
          </button>
        {/if}
      </div>
    {/each}
  </div>
</div>
{/if}

<style>
  .dock-window-stack {
    width: min(17rem, calc(100vw - 6rem));
  }

  .dock-window-stack .dock-win-focus {
    min-height: 44px;
    overflow-wrap: anywhere;
  }

  .dock-popover {
    max-height: calc(100dvh - 9rem);
    overflow-y: auto;
    position: absolute;
    bottom: calc(100% + 14px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 30;
    min-width: min(16rem, calc(100vw - 6rem));
    max-width: min(20rem, calc(100vw - 24px));
    padding: 8px;
    border-radius: 12px;
    background: var(--panel-solid, #ffffff);
    color: var(--text, #1c1c1e);
    border: 1px solid var(--border, rgba(60, 60, 67, 0.16));
    box-shadow: var(--shadow-pop);
    display: grid;
    gap: 6px;
    text-align: left;
  }

  :global(.pos-left) .dock-popover {
    bottom: auto;
    left: calc(100% + 14px);
    top: 50%;
    transform: translateY(-50%);
  }

  :global(.pos-right) .dock-popover {
    bottom: auto;
    left: auto;
    right: calc(100% + 14px);
    top: 50%;
    transform: translateY(-50%);
  }

  .dock-popover-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 2px;
  }

  .dock-popover-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text, #1c1c1e);
  }

  .dock-popover-close,
  .dock-popover-action {
    min-height: 24px;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid var(--border, rgba(60, 60, 67, 0.16));
    background: var(--surface, #f2f2f7);
    color: var(--text, #1c1c1e);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .dock-popover-action {
    background: var(--accent, #1f6df0);
    color: var(--accent-text, #ffffff);
    border-color: transparent;
  }

  .dock-group-items {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    max-height: 240px;
    overflow-y: auto;
  }

  .dock-group-app-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 4px 6px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text, #1c1c1e);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .dock-group-app-btn:hover,
  .dock-group-app-btn:focus-visible {
    background: var(--surface, #f2f2f7);
  }

  .dock-group-app-icon {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    overflow: hidden;
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .dock-group-app-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dock-group-running-pill {
    margin-left: auto;
    font-size: 10px;
    font-weight: 600;
    color: var(--muted);
  }

  .dock-win-list {
    display: grid;
    gap: 3px;
    max-height: 200px;
    overflow-y: auto;
  }

  .dock-win-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .dock-win-focus {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 28px;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text, #1c1c1e);
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
    cursor: pointer;
  }

  .dock-win-focus:hover,
  .dock-win-focus:focus-visible {
    background: var(--surface, #f2f2f7);
  }

  .dock-win-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dock-win-badge {
    margin-left: auto;
    font-size: 10px;
    color: var(--muted, #52525b);
  }

  .dock-win-close {
    width: 24px;
    height: 24px;
    min-height: 24px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted, #52525b);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
  }

  .dock-win-close:hover,
  .dock-win-close:focus-visible {
    background: var(--danger-bg, rgba(215, 0, 21, 0.12));
    color: var(--danger, #d70015);
  }
</style>
