<script lang="ts">
  import { CHROME_PROFILES, type ChromeChoice, type ChromeProfile } from "./chrome-profile.ts";
  import MacosMenubarAiUsage from "./MacosMenubarAiUsage.svelte";
  import MacosMenubarStatusItems from "./MacosMenubarStatusItems.svelte";
  import type { WindowState } from "./window-store.ts";

  type ThemeMode = "system" | "light" | "dark";
  type MenuId = "mso" | "app" | "file" | "edit" | "view" | "window" | "help";


  let {
    authenticated,
    role = null,
    focusedTitle = "Desktop",
    focusedWinId = null,
    openWindows = [],
    chromeChoice,
    resolvedChrome,
    themeMode = "system",
    signingOut = false,
    showSystemMonitor = false,
    showAiUsage = false,
    onOpenApp,
    onCommandPalette,
    onControlCenter,
    onShortcuts,
    onChromeChange,
    onShellMenu,
    onThemeChange, onShowThemes, onNotifications, onToggleCorners, hotCorners,
    onCycleWallpaper,
    onLock,
    onForceQuit,
    onSignOut,
    onLaunchpad,
    onMissionControl,
    onMinimizeFocused,
    onMaximizeFocused,
    onCloseFocused,
    onFocusWindow,
    onCascade,
    onTile,
    onMinimizeAll,
  }: {
    authenticated: boolean;
    role?: string | null;
    focusedTitle?: string;
    focusedWinId?: string | null;
    openWindows?: readonly WindowState[];
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    themeMode?: ThemeMode;
    signingOut?: boolean;
    showSystemMonitor?: boolean;
    showAiUsage?: boolean;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onCommandPalette: () => void;
    onControlCenter: () => void;
    onShortcuts: () => void;
    onChromeChange: (choice: ChromeChoice) => void;
    onShellMenu: (event: MouseEvent) => void;
    onShowThemes: () => void;
    onNotifications: () => void;
    onToggleCorners: () => void;
    hotCorners: boolean;
    onThemeChange: (mode: ThemeMode) => void;
    onCycleWallpaper: () => void;
    onLock: () => void;
    onForceQuit: () => void;
    onSignOut: () => void;
    onLaunchpad: () => void;
    onMissionControl: () => void;
    onMinimizeFocused: () => void;
    onMaximizeFocused: () => void;
    onCloseFocused: () => void;
    onFocusWindow: (id: string) => void;
    onCascade: () => void;
    onTile: () => void;
    onMinimizeAll: () => void;
  } = $props();


  let openMenu = $state<MenuId | null>(null);
  let barEl = $state<HTMLElement | null>(null);
  // Trailing menus drop out when the bar cannot hold them next to the status cluster, the way
  // macOS does. The order is lowest value first; a hidden group stays in the DOM with its real
  // width so the calculation does not depend on the previous result (no flapping).
  const MENU_HIDE_ORDER = ["help", "window", "view", "edit", "file", "app"] as const;
  let hiddenMenus = $state<string[]>([]);

  const menuWidthCache = new Map<string, number>();

  // Hiding order when the bar is too narrow, lowest value first. Status extras drop before
  // menus, the way macOS drops status items instead of painting over them.
  const FIT_HIDE_ORDER = ["telemetry", "help", "window", "view", "edit", "file", "app"] as const;

  function fitMenus(bar: HTMLElement) {
    const left = Array.from(bar.querySelectorAll<HTMLElement>(".menubar-left .menu-group"));
    const status = Array.from(bar.querySelectorAll<HTMLElement>(".menubar-right > *"));
    const parts = [
      ...left.map((el) => ({ key: el.dataset.menu ?? "", el })),
      ...status.map((el, index) => ({ key: el.dataset.status ?? `status-${index}`, el })),
    ];
    const widths = new Map<string, number>();
    let needed = 0;
    for (const part of parts) {
      if (!part.key) continue;
      const laidOut = getComputedStyle(part.el).visibility !== "hidden";
      const measured = part.el.getBoundingClientRect().width;
      if (laidOut && measured > 0) menuWidthCache.set(part.key, measured);
      const width = laidOut ? measured : (menuWidthCache.get(part.key) ?? measured);
      widths.set(part.key, width);
      needed += width;
    }
    // Child widths exclude the 1px menu gaps and the 10px status gaps.
    needed += left.length + status.length * 10;
    const available = bar.clientWidth - 24;
    const next: string[] = [];
    for (const key of FIT_HIDE_ORDER) {
      if (needed <= available) break;
      const width = widths.get(key);
      if (!width) continue;
      next.push(key);
      needed -= width;
    }
    bar.dataset.menuFit = JSON.stringify({ needed: Math.round(needed), available: Math.round(available), hidden: next });
    if (next.length !== hiddenMenus.length || next.some((key, index) => key !== hiddenMenus[index])) {
      hiddenMenus = next;
    }
  }

  $effect(() => {
    const bar = barEl;
    if (!bar) return;
    const right = bar.querySelector<HTMLElement>(".menubar-right");
    if (!right) return;
    let frame = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitMenus(bar));
    };
    const observer = new ResizeObserver(run);
    observer.observe(bar);
    observer.observe(right);
    run();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });
  let aiTriggerEl = $state<HTMLButtonElement | null>(null);
  let aiPopoverOpen = $state(false);

  let canShowAiUsage = $derived(authenticated && role === "owner" && showAiUsage);

  // The quota pill unmounts when it may not show, and its popover closes with it.
  $effect(() => {
    if (!canShowAiUsage) aiPopoverOpen = false;
  });

  function closeMenus(restore = false) {
    if (restore) {
      barEl?.querySelector<HTMLButtonElement>('.menu-trigger[aria-expanded="true"]')?.focus({ preventScroll: true });
    }
    openMenu = null;
  }

  function closeAiPopover(restoreFocus = false) {
    aiPopoverOpen = false;
    if (restoreFocus) aiTriggerEl?.focus();
  }

  function toggleMenu(id: MenuId) {
    aiPopoverOpen = false;
    openMenu = openMenu === id ? null : id;
  }

  function toggleAiPopover() {
    openMenu = null;
    aiPopoverOpen = !aiPopoverOpen;
  }


  function hoverMenu(id: MenuId) {
    if (openMenu !== null && openMenu !== id) {
      openMenu = id;
    }
  }

  function runAction(action: () => void) {
    closeMenus(true);
    action();
  }

  function runEditCommand(cmd: "undo" | "redo" | "cut" | "copy" | "selectAll") {
    closeMenus();
    if (typeof document !== "undefined" && typeof document.execCommand === "function") {
      try {
        document.execCommand(cmd);
      } catch {
        /* browser may block execCommand outside editable selection */
      }
    }
  }

  function handleWindowPointerDown(event: PointerEvent) {
    if (openMenu === null && !aiPopoverOpen) return;
    const target = event.target as Node | null;
    if (barEl && target && barEl.contains(target)) return;
    closeMenus();
    closeAiPopover(false);
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.defaultPrevented) return;
    if (openMenu && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      const panel = barEl?.querySelector<HTMLElement>(".menubar-left .menu-dropdown");
      if (!panel || !(event.target instanceof Node) || !panel.parentElement?.contains(event.target)) return;
      const items = [...panel.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')];
      if (!items.length) return;
      const index = items.findIndex((item) => item === document.activeElement);
      event.preventDefault();
      const previous = event.key === "ArrowUp";
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : index < 0 ? (previous ? items.length - 1 : 0) : (index + (previous ? -1 : 1) + items.length) % items.length;
      items[next].focus();
      return;
    }
    if (event.key !== "Escape") return;
    if (aiPopoverOpen) {
      event.preventDefault();
      closeAiPopover(true);
      return;
    }
    if (openMenu === null) return;
    event.preventDefault();
    closeMenus(true);
  }


  let hasFocused = $derived(Boolean(focusedWinId));
  let hasWindows = $derived(openWindows.length > 0);
</script>

<svelte:window onpointerdown={handleWindowPointerDown} onkeydown={handleWindowKeydown} />

<header class="macos-menubar workspace-header" bind:this={barEl}>
  <div class="menubar-left" role="menubar" aria-label="Application menus">
    <div class="menu-group">
      <button
        type="button"
        role="menuitem"
        class="menu-trigger menu-brand-trigger"
        class:open={openMenu === "mso"}
        aria-label="MSO menu"
        title={role ? `MSO (${role})` : "MSO"}
        aria-haspopup="menu"
        aria-expanded={openMenu === "mso"}
        onclick={() => toggleMenu("mso")}
        onmouseenter={() => hoverMenu("mso")}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" class="brand-glyph" fill="currentColor" aria-hidden="true">
          <path
            d="M15.9 12.7c0-2 1.5-2.9 1.6-3-0.9-1.3-2.2-1.4-2.7-1.5-1.1-0.1-2.2 0.7-2.8 0.7-0.6 0-1.5-0.6-2.4-0.6-1.2 0-2.4 0.7-3 1.8-1.3 2.2-0.3 5.5 0.9 7.3 0.6 0.9 1.3 1.9 2.2 1.8 0.9 0 1.2-0.6 2.3-0.6s1.4 0.6 2.4 0.5c1 0 1.6-0.9 2.2-1.8 0.7-1 1-2 1-2-0.1 0-1.9-0.7-1.9-2.9z"
          />
          <path
            d="M14.2 6.9c0.5-0.6 0.8-1.4 0.7-2.3-0.7 0-1.6 0.5-2.1 1.1-0.5 0.5-0.9 1.4-0.8 2.2 0.8 0.1 1.6-0.4 2.2-1z"
          />
        </svg>
      </button>

      {#if openMenu === "mso"}
        <div class="menu-dropdown" role="menu" aria-label="MSO">
          <button type="button" role="menuitem" onclick={() => runAction(() => onOpenApp("settings", "Settings"))}>
            <span>About This MSO</span>
            {#if authenticated && role}
              <kbd class="role-kbd">{role}</kbd>
            {/if}
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" onclick={() => runAction(() => onOpenApp("settings", "Settings"))}>
            <span>System Settings...</span>
            <kbd>Cmd+,</kbd>
          </button>
          <button type="button" role="menuitem" onclick={() => runAction(() => onOpenApp("store", "App Store"))}>
            <span>App Store...</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          {#if hiddenMenus.includes("view")}
            <button type="button" role="menuitem" onclick={(event) => runAction(() => onShellMenu(event))}>
              <span>Switch Shell...</span>
            </button>
          {/if}
          {#if hiddenMenus.includes("help")}
            <button type="button" role="menuitem" onclick={() => runAction(onShortcuts)}>
              <span>Keyboard Shortcuts</span><kbd>?</kbd>
            </button>
          {/if}
          <button type="button" role="menuitem" onclick={() => runAction(onForceQuit)}>
            <span>Force Quit...</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" onclick={() => runAction(onLock)}>
            <span>Lock Screen</span>
            <kbd>Ctrl+Cmd+Q</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            class="status-signout-btn" aria-label="Sign out"
            disabled={!authenticated || signingOut}
            onclick={() => runAction(onSignOut)}
          >
            <span>{signingOut ? "Signing out..." : "Sign out"}</span>
          </button>
        </div>
      {/if}
    </div>

    <div class="menu-group" data-menu="app" class:is-hidden={hiddenMenus.includes("app")}>
      <button
        type="button"
        role="menuitem"
        class="menu-trigger menu-app-trigger"
        class:open={openMenu === "app"}
        aria-haspopup="menu"
        aria-expanded={openMenu === "app"}
        onclick={() => toggleMenu("app")}
        onmouseenter={() => hoverMenu("app")}
      >
        <span class="app-title-text">{focusedTitle}</span>
      </button>

      {#if openMenu === "app"}
        <div class="menu-dropdown" role="menu" aria-label={focusedTitle}>
          <button type="button" role="menuitem" onclick={() => runAction(() => onOpenApp("settings", "Settings"))}>
            <span>Settings...</span>
            <kbd>Cmd+,</kbd>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" disabled={!hasFocused} onclick={() => runAction(onMinimizeFocused)}>
            <span>Minimize {focusedTitle}</span>
            <kbd>Cmd+M</kbd>
          </button>
          <button type="button" role="menuitem" disabled={!hasFocused} onclick={() => runAction(onMaximizeFocused)}>
            <span>Zoom</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" disabled={!hasFocused} onclick={() => runAction(onCloseFocused)}>
            <span>Quit {focusedTitle}</span>
            <kbd>Cmd+W</kbd>
          </button>
        </div>
      {/if}
    </div>

    <div class="menu-group" data-menu="file" class:is-hidden={hiddenMenus.includes("file")}>
      <button
        type="button"
        role="menuitem"
        class="menu-trigger"
        class:open={openMenu === "file"}
        aria-haspopup="menu"
        aria-expanded={openMenu === "file"}
        onclick={() => toggleMenu("file")}
        onmouseenter={() => hoverMenu("file")}
      >
        File
      </button>

      {#if openMenu === "file"}
        <div class="menu-dropdown" role="menu" aria-label="File">
          <button type="button" role="menuitem" onclick={() => runAction(() => onOpenApp("files", "Files", "~", true))}>
            <span>New Files Window</span>
            <kbd>Cmd+N</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            onclick={() => runAction(() => onOpenApp("editor", "Code Editor", undefined, true))}
          >
            <span>New Code Editor</span>
          </button>
          <button type="button" role="menuitem" onclick={() => runAction(() => onOpenApp("terminal", "Terminal"))}>
            <span>New Terminal</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button
            type="button"
            role="menuitem"
            onclick={() => runAction(() => onOpenApp("assistant", "Alfa Assistant"))}
          >
            <span>Alfa Assistant</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" disabled={!hasFocused} onclick={() => runAction(onCloseFocused)}>
            <span>Close Window</span>
            <kbd>Cmd+W</kbd>
          </button>
        </div>
      {/if}
    </div>

    <div class="menu-group" data-menu="edit" class:is-hidden={hiddenMenus.includes("edit")}>
      <button
        type="button"
        role="menuitem"
        class="menu-trigger"
        class:open={openMenu === "edit"}
        aria-haspopup="menu"
        aria-expanded={openMenu === "edit"}
        onclick={() => toggleMenu("edit")}
        onmouseenter={() => hoverMenu("edit")}
      >
        Edit
      </button>

      {#if openMenu === "edit"}
        <div class="menu-dropdown" role="menu" aria-label="Edit">
          <button type="button" role="menuitem" onclick={() => runEditCommand("undo")}>
            <span>Undo</span>
            <kbd>Cmd+Z</kbd>
          </button>
          <button type="button" role="menuitem" onclick={() => runEditCommand("redo")}>
            <span>Redo</span>
            <kbd>Shift+Cmd+Z</kbd>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" onclick={() => runEditCommand("cut")}>
            <span>Cut</span>
            <kbd>Cmd+X</kbd>
          </button>
          <button type="button" role="menuitem" onclick={() => runEditCommand("copy")}>
            <span>Copy</span>
            <kbd>Cmd+C</kbd>
          </button>
          <button type="button" role="menuitem" onclick={() => runEditCommand("selectAll")}>
            <span>Select All</span>
            <kbd>Cmd+A</kbd>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" onclick={() => runAction(onCommandPalette)}>
            <span>Find Command...</span>
            <kbd>Cmd+K</kbd>
          </button>
        </div>
      {/if}
    </div>

    <div class="menu-group" data-menu="view" class:is-hidden={hiddenMenus.includes("view")}>
      <button
        type="button"
        role="menuitem"
        class="menu-trigger"
        class:open={openMenu === "view"}
        aria-haspopup="menu"
        aria-expanded={openMenu === "view"}
        onclick={() => toggleMenu("view")}
        onmouseenter={() => hoverMenu("view")}
      >
        View
      </button>

      {#if openMenu === "view"}
        <div class="menu-dropdown" role="menu" aria-label="View">
          <button type="button" role="menuitem" onclick={() => runAction(() => onThemeChange("light"))}>
            <span class="menu-check" aria-hidden="true">{themeMode === "light" ? "✓" : ""}</span>
            <span>Use Light Appearance</span>
          </button>
          <button type="button" role="menuitem" onclick={() => runAction(() => onThemeChange("dark"))}>
            <span class="menu-check" aria-hidden="true">{themeMode === "dark" ? "✓" : ""}</span>
            <span>Use Dark Appearance</span>
          </button>
          <button type="button" role="menuitem" onclick={() => runAction(() => onThemeChange("system"))}>
            <span class="menu-check" aria-hidden="true">{themeMode === "system" ? "✓" : ""}</span>
            <span>Auto Appearance</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          {#if authenticated}
            <button type="button" role="menuitem" onclick={() => runAction(onShowThemes)}>Theme presets…</button>
            <button type="button" role="menuitem" onclick={() => runAction(onToggleCorners)}
              title="Upper right opens Mission Control, lower left opens Search, lower right shows the desktop">
              <span class="menu-check" aria-hidden="true">{hotCorners ? "✓" : ""}</span>
              <span>Hot Corners {hotCorners ? "(on)" : "(off)"}</span>
            </button>
          {/if}
          <div class="menu-section-label">Switch Shell</div>
          <button type="button" role="menuitem" onclick={() => runAction(() => onChromeChange("auto"))}>
            <span class="menu-check" aria-hidden="true">{chromeChoice === "auto" ? "✓" : ""}</span>
            <span>Auto ({resolvedChrome})</span>
          </button>
          {#each CHROME_PROFILES as profile (profile.id)}
            <button type="button" role="menuitem" onclick={() => runAction(() => onChromeChange(profile.id))}>
              <span class="menu-check" aria-hidden="true">{chromeChoice === profile.id ? "✓" : ""}</span>
              <span>{profile.label}</span>
            </button>
          {/each}
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" onclick={() => runAction(onLaunchpad)}>
            <span>Launchpad</span>
          </button>
          <button type="button" role="menuitem" onclick={() => runAction(onMissionControl)}>
            <span>Mission Control</span>
          </button>
          <button type="button" role="menuitem" onclick={() => runAction(onCycleWallpaper)}>
            <span>Change Wallpaper</span>
          </button>
        </div>
      {/if}
    </div>

    <div class="menu-group" data-menu="window" class:is-hidden={hiddenMenus.includes("window")}>
      <button
        type="button"
        role="menuitem"
        class="menu-trigger"
        class:open={openMenu === "window"}
        aria-haspopup="menu"
        aria-expanded={openMenu === "window"}
        onclick={() => toggleMenu("window")}
        onmouseenter={() => hoverMenu("window")}
      >
        Window
      </button>

      {#if openMenu === "window"}
        <div class="menu-dropdown" role="menu" aria-label="Window">
          <button type="button" role="menuitem" disabled={!hasFocused} onclick={() => runAction(onMinimizeFocused)}>
            <span>Minimize</span>
            <kbd>Cmd+M</kbd>
          </button>
          <button type="button" role="menuitem" disabled={!hasFocused} onclick={() => runAction(onMaximizeFocused)}>
            <span>Zoom</span>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" disabled={!hasWindows} onclick={() => runAction(onCascade)}>
            <span>Cascade Windows</span>
          </button>
          <button type="button" role="menuitem" disabled={!hasWindows} onclick={() => runAction(onTile)}>
            <span>Tile Windows</span>
          </button>
          <button type="button" role="menuitem" disabled={!hasWindows} onclick={() => runAction(onMinimizeAll)}>
            <span>Minimize All</span>
          </button>
          {#if openWindows.length > 0}
            <div class="menu-sep" role="separator"></div>
            {#each openWindows as win (win.id)}
              <button type="button" role="menuitem" onclick={() => runAction(() => onFocusWindow(win.id))}>
                <span class="menu-check" aria-hidden="true">
                  {win.id === focusedWinId ? "✓" : win.minimized ? "◆" : ""}
                </span>
                <span class="menu-win-title">{win.title}</span>
              </button>
            {/each}
          {/if}
        </div>
      {/if}
    </div>

    <div class="menu-group" data-menu="help" class:is-hidden={hiddenMenus.includes("help")}>
      <button
        type="button"
        role="menuitem"
        class="menu-trigger"
        class:open={openMenu === "help"}
        aria-haspopup="menu"
        aria-expanded={openMenu === "help"}
        onclick={() => toggleMenu("help")}
        onmouseenter={() => hoverMenu("help")}
      >
        Help
      </button>

      {#if openMenu === "help"}
        <div class="menu-dropdown" role="menu" aria-label="Help">
          <button type="button" role="menuitem" onclick={() => runAction(onCommandPalette)}>
            <span>Command Palette</span>
            <kbd>Cmd+K</kbd>
          </button>
          <button type="button" role="menuitem" onclick={() => runAction(onShortcuts)}>
            <span>Keyboard Shortcuts</span>
            <kbd>?</kbd>
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" role="menuitem" onclick={() => runAction(() => onOpenApp("docs", "Docs"))}>
            <span>{focusedTitle} Help</span>
          </button>
        </div>
      {/if}
    </div>
  </div>

  <div class="menubar-right session-actions">
    <MacosMenubarStatusItems
      {authenticated}
      {showSystemMonitor}
      {hiddenMenus}
      {chromeChoice}
      {resolvedChrome}
      {onOpenApp}
      {onChromeChange}
      {onControlCenter}
      {onCommandPalette}
      {onNotifications}
    >
      {#snippet aiSlot()}
        {#if canShowAiUsage}
          <MacosMenubarAiUsage bind:open={aiPopoverOpen} bind:triggerEl={aiTriggerEl} onToggle={toggleAiPopover} />
        {/if}
      {/snippet}
    </MacosMenubarStatusItems>
  </div>
</header>

<style>
  .macos-menubar.workspace-header {
    position: sticky;
    top: 0;
    z-index: 8100;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px;
    height: var(--macos-menubar-height);
    min-height: var(--macos-menubar-height);
    padding: 0 12px;
    color: var(--label, #1c1c1e);
    font-size: 13px;
    font-weight: 400;
    line-height: 1;
    background: var(--menubar, rgba(255, 255, 255, 0.42));
    border-bottom: 0.5px solid var(--sep, rgba(60, 60, 67, 0.14));
    -webkit-backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
    backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
    user-select: none;
    flex-wrap: nowrap;
    max-width: 100%;
    letter-spacing: -0.01em;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .macos-menubar.workspace-header {
      color: var(--label, #ffffff);
      background: var(--menubar, rgba(0, 0, 0, 0.3));
      border-bottom-color: var(--sep, rgba(255, 255, 255, 0.1));
    }
  }

  :global(:root[data-theme="dark"]) .macos-menubar.workspace-header {
    color: var(--label, #ffffff);
    background: var(--menubar, rgba(0, 0, 0, 0.3));
    border-bottom-color: var(--sep, rgba(255, 255, 255, 0.1));
  }

  .menubar-left {
    display: flex;
    align-items: center;
    gap: 1px;
    min-width: 0;
    flex-wrap: nowrap;
  }

  .menu-group {
    position: relative;
    display: flex;
    align-items: center;
  }

  /* A menu that does not fit is taken out of the flow but keeps its measured width, so the
     next measurement reaches the same verdict. display:none would report 0 and the group
     would come back on the following frame. */
  .macos-menubar .is-hidden {
    position: absolute;
    visibility: hidden;
    pointer-events: none;
  }

  .macos-menubar .menu-trigger {
    min-height: 19px;
    height: 19px;
    padding: 0 9px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: inherit;
    font-size: 13px;
    font-weight: 400;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    cursor: default;
  }

  .macos-menubar .menu-brand-trigger {
    padding: 0 8px;
  }

  .brand-glyph {
    display: block;
    color: inherit;
  }

  .macos-menubar .menu-app-trigger {
    font-weight: 600;
  }

  .app-title-text {
    max-width: 11rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .macos-menubar .menu-trigger:hover,
  .macos-menubar .menu-trigger.open {
    background: var(--fill, rgba(118, 118, 128, 0.12));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .macos-menubar .menu-trigger:hover,
    :global(:root:not([data-theme="light"])) .macos-menubar .menu-trigger.open {
      background: var(--fill, rgba(120, 120, 128, 0.24));
    }
  }

  :global(:root[data-theme="dark"]) .macos-menubar .menu-trigger:hover,
  :global(:root[data-theme="dark"]) .macos-menubar .menu-trigger.open {
    background: var(--fill, rgba(120, 120, 128, 0.24));
  }

  .macos-menubar .menu-trigger:focus-visible {
    outline: 2px solid var(--tint, var(--accent, #007aff));
    outline-offset: -1px;
  }

  .menu-dropdown {
    position: absolute;
    top: 24px;
    left: 0;
    z-index: 20;
    min-width: 220px;
    max-width: calc(100vw - 16px);
    max-height: 70vh;
    overflow-y: auto;
    padding: 5px;
    border-radius: 10px;
    color: var(--label, #1c1c1e);
    background: var(--glass-bg, rgba(252, 252, 254, 0.62));
    border: 0.5px solid transparent;
    box-shadow:
      0 14px 44px var(--glass-shadow, rgba(0, 0, 0, 0.18)),
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.95));
    -webkit-backdrop-filter: blur(28px) saturate(180%);
    backdrop-filter: blur(28px) saturate(180%);
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .menu-dropdown {
      color: var(--label, #ffffff);
      background: var(--glass-bg, rgba(44, 44, 50, 0.55));
      border-color: transparent;
      box-shadow:
        0 14px 44px var(--glass-shadow, rgba(0, 0, 0, 0.55)),
        inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2));
    }
  }

  :global(:root[data-theme="dark"]) .menu-dropdown {
    color: var(--label, #ffffff);
    background: var(--glass-bg, rgba(44, 44, 50, 0.55));
    border-color: transparent;
    box-shadow:
      0 14px 44px var(--glass-shadow, rgba(0, 0, 0, 0.55)),
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2));
  }

  .macos-menubar .menu-dropdown [role="menuitem"],
  .macos-menubar .menu-dropdown .status-signout-btn {
    width: 100%;
    min-height: 24px;
    height: auto;
    padding: 4px 10px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: inherit;
    font-size: 13px;
    font-weight: 400;
    line-height: 1.25;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 6px;
    justify-content: flex-start;
    cursor: default;
  }

  .macos-menubar .menu-dropdown [role="menuitem"]:hover:not(:disabled),
  .macos-menubar .menu-dropdown [role="menuitem"]:focus-visible:not(:disabled) {
    background: var(--tint, var(--accent, #007aff));
    color: #ffffff;
    outline: none;
  }

  .macos-menubar .menu-dropdown [role="menuitem"]:disabled {
    opacity: 0.42;
    cursor: default;
  }

  .menu-dropdown kbd {
    margin-left: auto;
    padding-left: 16px;
    font-family: inherit;
    font-size: 12px;
    opacity: 0.55;
  }

  .role-kbd {
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-size: 10.5px;
    font-weight: 600;
  }

  .menu-dropdown [role="menuitem"]:hover:not(:disabled) kbd,
  .menu-dropdown [role="menuitem"]:focus-visible:not(:disabled) kbd {
    opacity: 0.92;
  }

  .menu-check {
    width: 14px;
    text-align: center;
    flex-shrink: 0;
    font-size: 11px;
  }

  .menu-win-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu-sep {
    height: 0.5px;
    margin: 5px 8px;
    background: var(--sep, rgba(60, 60, 67, 0.16));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .menu-sep {
      background: var(--sep, rgba(255, 255, 255, 0.1));
    }
  }

  :global(:root[data-theme="dark"]) .menu-sep {
    background: var(--sep, rgba(255, 255, 255, 0.1));
  }

  .menu-section-label {
    padding: 3px 10px 2px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--label2, rgba(60, 60, 67, 0.6));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .menu-section-label {
      color: var(--label2, rgba(235, 235, 245, 0.6));
    }
  }

  :global(:root[data-theme="dark"]) .menu-section-label {
    color: var(--label2, rgba(235, 235, 245, 0.6));
  }

  .menubar-right.session-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: nowrap;
    min-width: 0;
    font-size: 12.5px;
    font-weight: 500;
    white-space: nowrap;
  }

  @media (max-width: 52rem) {

    .menubar-right.session-actions {
      gap: 6px;
    }
  }

  @media (max-width: 40rem) {
    .macos-menubar.workspace-header {
      padding: 0 6px;
      gap: 4px;
    }

    .menubar-right.session-actions {
      width: auto;
      justify-content: flex-end;
    }

    .app-title-text {
      max-width: 6.5rem;
    }

    .macos-menubar .menu-group:nth-child(n + 4) {
      display: none;
    }
  }
</style>
