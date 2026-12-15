<script lang="ts">
  import "./WindowsTaskbar.css";
  import { CHROME_PROFILES, isChromeChoice, type ChromeChoice, type ChromeProfile } from "./chrome-profile.ts";
  import type { DockAppDef } from "./shell-registry.ts";
  import TaskbarApps from "./TaskbarApps.svelte";
  import type { WindowState } from "./window-store.ts";
  import WindowsCalendarFlyout from "./WindowsCalendarFlyout.svelte";
  import type { NotificationItem } from "./notifications-store.ts";

  let {
    authenticated, role = null, dockApps, openWindows = [], focusedApp = null, startOpen = false,
    chromeChoice, resolvedChrome, signingOut = false, onToggleStart, onOpenApp, onToggleApp,
    onCommandPalette, onMissionControl, onControlCenter, onShortcuts, onChromeChange,
    onRestoreWindow, onMinimizeAll, onSignOut, onAppContextMenu, notifications = [], onDismissNotification,
  }: {
    authenticated: boolean;
    role?: string | null;
    dockApps: readonly DockAppDef[];
    openWindows?: readonly WindowState[];
    focusedApp?: string | null;
    startOpen?: boolean;
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    signingOut?: boolean;
    onToggleStart: () => void;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onToggleApp?: (item: DockAppDef) => void;
    onCommandPalette: () => void;
    onMissionControl: () => void;
    onControlCenter: () => void;
    onShortcuts: () => void;
    onChromeChange: (choice: ChromeChoice) => void;
    onRestoreWindow: (id: string) => void;
    onMinimizeAll: () => void;
    onSignOut: () => void;
    onAppContextMenu?: (event: MouseEvent, item: DockAppDef) => void;
    notifications?: readonly NotificationItem[];
    onDismissNotification?: (id: string) => void;
  } = $props();

  let clockNow = $state(new Date());
  let panel = $state<"calendar" | "tools" | null>(null);
  let tray = $state<HTMLElement>();
  let clock = $state<HTMLButtonElement>();
  let tools = $state<HTMLButtonElement>();
  let width = $state(0);
  let trayWidth = $state(0);
  let launcherWidth = $state(0);
  let centerWidth = $derived(width - trayWidth * (width > 560 ? 2 : 1) - 18);
  let compact = $derived(centerWidth < 176);
  let timeText = $derived(clockNow.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
  let dateText = $derived(clockNow.toLocaleDateString(undefined, { month: "numeric", day: "numeric", year: "numeric" }));

  $effect(() => {
    const timer = setInterval(() => { clockNow = new Date(); }, 30_000);
    return () => clearInterval(timer);
  });

  function closeOutside(event: Event) {
    if (!tray?.contains(event.target as Node)) panel = null;
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key !== "Escape" || !panel) return;
    (panel === "calendar" ? clock : tools)?.focus();
    panel = null;
  }

  function handleContextMenu(event: MouseEvent, item: DockAppDef) {
    if (!onAppContextMenu) return;
    event.preventDefault();
    onAppContextMenu(event, item);
  }

  function handleAppClick(item: DockAppDef) {
    if (onToggleApp) onToggleApp(item);
    else onOpenApp(item.app, item.title, item.payload, item.multi);
  }
</script>

<svelte:window onkeydown={handleKey} onpointerdown={closeOutside} onfocusin={closeOutside} />
<div class="win-taskbar-shell" bind:clientWidth={width}>
  <nav class="app-dock win-taskbar" aria-label="Workspace apps">
    <div class="tb-main">
      <div class="tb-launchers" bind:clientWidth={launcherWidth}>
        <button type="button" class="tb-icon-btn tb-start-btn" aria-label="Start"
          aria-expanded={startOpen} aria-haspopup="dialog" title="Start" onclick={onToggleStart}>
          <svg viewBox="0 0 24 24" class="win-logo" aria-hidden="true" fill="var(--accent)">
            <path d="M2 2h9.4v9.4H2zM12.6 2H22v9.4h-9.4zM2 12.6h9.4V22H2zM12.6 12.6H22V22h-9.4z" />
          </svg>
        </button>
        {#if !compact}
          <button type="button" class="tb-search-btn" aria-label="Search commands" title="Search commands" onclick={onCommandPalette}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <circle cx="9" cy="9" r="5.5" />
              <path d="M13.5 13.5 17 17" stroke-linecap="round" />
            </svg>
            <span class="tb-search-text">Search</span>
          </button>
          <button type="button" class="tb-icon-btn" aria-label="Task View" title="Task View" onclick={onMissionControl}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" class="tb-glyph" aria-hidden="true">
              <rect x="3" y="5" width="11" height="9" rx="1.75" />
              <rect x="10" y="10" width="11" height="9" rx="1.75" />
            </svg>
          </button>
        {/if}
      </div>
      <TaskbarApps available={centerWidth - launcherWidth} {dockApps} {openWindows} {focusedApp}
        onClick={handleAppClick} {onRestoreWindow} onContextMenu={handleContextMenu} />
    </div>

    <div class="tb-tray" bind:this={tray} bind:clientWidth={trayWidth}>
      <button type="button" class="tb-icon-btn" aria-label="System tray" title="System tray"
        bind:this={tools} aria-expanded={panel === "tools"} onclick={() => { panel = panel === "tools" ? null : "tools"; }}>
        <svg class="tb-glyph" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="m5 12 5-5 5 5" />
        </svg>
      </button>
      <div class="tb-flyout tb-tools" hidden={panel !== "tools"} role="group" aria-label="System tray">
        <label>Shell
          <select aria-label="Shell chrome" value={chromeChoice} onchange={(event) => {
            const value = event.currentTarget.value;
            if (isChromeChoice(value)) { panel = null; onChromeChange(value); }
          }}>
            <option value="auto">Auto ({resolvedChrome})</option>
            {#each CHROME_PROFILES as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
          </select>
        </label>
        {#if compact}
          <button type="button" onclick={() => { panel = null; onCommandPalette(); }}>Search commands</button>
          <button type="button" onclick={() => { panel = null; onMissionControl(); }}>Task View</button>
        {/if}
        <button type="button" onclick={() => { panel = null; onShortcuts(); }}>Keyboard shortcuts</button>
        {#if authenticated}
          <button type="button" disabled={signingOut} onclick={() => { panel = null; onSignOut(); }}>
            {signingOut ? "Signing out..." : "Sign out"}
            {#if role}<small>{role}</small>{/if}
          </button>
        {/if}
      </div>
      <button type="button" class="tb-icon-btn" aria-label="Controls" title="Controls" onclick={() => { panel = null; onControlCenter(); }}>
        <svg class="tb-glyph" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M2 6h3m4 0h9M2 14h9m4 0h3"/><circle cx="7" cy="6" r="2"/><circle cx="13" cy="14" r="2"/>
        </svg>
      </button>
      <div class="clock-anchor">
        <button type="button" class="tray-clock" bind:this={clock} aria-expanded={panel === "calendar"}
          title="Calendar and notifications" aria-label={timeText + ", " + dateText + ", Calendar and notifications"}
          onclick={() => { panel = panel === "calendar" ? null : "calendar"; }}>
          <span>{timeText}</span>
          <span>{dateText}</span>
        </button>
        {#if panel === "calendar"}
          <WindowsCalendarFlyout now={clockNow} {notifications} onDismiss={(id) => onDismissNotification?.(id)} />
        {/if}
      </div>
      <button type="button" class="tb-show-desktop" aria-label="Show desktop" title="Show desktop"
        onclick={() => { panel = null; onMinimizeAll(); }}></button>
    </div>
  </nav>
</div>
