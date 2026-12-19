<script lang="ts">
  import {
    CHROME_PROFILES,
    isChromeChoice,
    type ChromeChoice,
    type ChromeProfile,
  } from "./chrome-profile.ts";
  import {
    createMenuBarAiUsageController,
    summarizeAiUsagePill,
    type MenuBarAiUsageState,
  } from "./menubar-ai-usage.ts";
  import {
    createMenuBarStatsController,
    formatMenuBarStatsSummary,
    type MenuBarStatsState,
  } from "./menubar-telemetry.ts";
  import type { WindowState } from "./window-store.ts";

  type ThemeMode = "system" | "light" | "dark";
  type MenuId = "mso" | "app" | "file" | "edit" | "view" | "window" | "help";

  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  function formatMacClock(now: Date): string {
    const hh = now.getHours();
    const mm = String(now.getMinutes()).padStart(2, "0");
    const t12 = `${(hh % 12) || 12}:${mm}`;
    const stamp = `${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
    return `${stamp}  ${t12} ${hh < 12 ? "AM" : "PM"}`;
  }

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

  type BatteryLike = {
    readonly level: number;
    readonly charging: boolean;
    addEventListener: (type: "levelchange" | "chargingchange", handler: () => void) => void;
  };
  type BatteryCapableNavigator = Navigator & { getBattery?: () => Promise<BatteryLike> };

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
  const FIT_HIDE_ORDER = ["telemetry", "shell", "help", "window", "view", "edit", "file", "app"] as const;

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
  let clockNow = $state(new Date());
  let batteryLevel = $state<number | null>(null);
  let batteryCharging = $state(false);
  let hostOnline = $state(true);
  let statsState = $state<MenuBarStatsState>({ kind: "idle" });
  let aiUsageState = $state<MenuBarAiUsageState>({ kind: "idle" });
  let aiCtrl: ReturnType<typeof createMenuBarAiUsageController> | null = null;

  let formattedClock = $derived(formatMacClock(clockNow));
  let batteryPct = $derived(batteryLevel === null ? null : Math.round(batteryLevel * 100));
  let canShowAiUsage = $derived(authenticated && role === "owner" && showAiUsage);
  let aiPill = $derived.by(() => {
    if (aiUsageState.kind === "ready") return summarizeAiUsagePill(aiUsageState.snapshot);
    if (aiUsageState.kind === "loading") return { text: "AI ...", tone: "muted" as const };
    if (aiUsageState.kind === "error") return { text: "AI err", tone: "warn" as const };
    return { text: "AI", tone: "muted" as const };
  });

  $effect(() => {
    const timer = setInterval(() => {
      clockNow = new Date();
    }, 30_000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (typeof navigator === "undefined") return;
    const api = (navigator as BatteryCapableNavigator).getBattery;
    if (typeof api !== "function") return;
    let cancelled = false;
    let manager: BatteryLike | null = null;
    const sync = () => {
      if (cancelled || !manager) return;
      if (!Number.isFinite(manager.level)) return;
      batteryLevel = Math.min(1, Math.max(0, manager.level));
      batteryCharging = Boolean(manager.charging);
    };
    void api
      .call(navigator)
      .then((battery) => {
        if (cancelled) return;
        manager = battery;
        sync();
        battery.addEventListener("levelchange", sync);
        battery.addEventListener("chargingchange", sync);
      })
      .catch(() => {
        batteryLevel = null;
      });
    return () => {
      cancelled = true;
      manager = null;
    };
  });

  $effect(() => {
    if (typeof window === "undefined") return;
    hostOnline = window.navigator.onLine;
    const sync = () => {
      hostOnline = window.navigator.onLine;
    };
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  });

  $effect(() => {
    if (!authenticated || !showSystemMonitor) {
      statsState = { kind: "idle" };
      return;
    }
    const ctrl = createMenuBarStatsController((next) => { statsState = next; });
    ctrl.start();
    const onVis = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") ctrl.refresh();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    return () => {
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      ctrl.dispose();
    };
  });

  $effect(() => {
    if (!canShowAiUsage) {
      aiPopoverOpen = false;
      aiCtrl = null;
      aiUsageState = { kind: "idle" };
      return;
    }
    const ctrl = createMenuBarAiUsageController((next) => { aiUsageState = next; });
    aiCtrl = ctrl;
    ctrl.start();
    const onVis = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") ctrl.refresh();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    return () => {
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      ctrl.dispose();
      if (aiCtrl === ctrl) aiCtrl = null;
    };
  });

  function closeMenus() {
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

  function formatResetHint(iso: string | null): string | null {
    if (!iso) return null;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    const diffMin = Math.round((ms - Date.now()) / 60_000);
    if (diffMin <= 0) return "Resets soon";
    if (diffMin < 60) return `Resets in ${diffMin}m`;
    const hrs = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    return mins > 0 ? `Resets in ${hrs}h ${mins}m` : `Resets in ${hrs}h`;
  }

  function hoverMenu(id: MenuId) {
    if (openMenu !== null && openMenu !== id) {
      openMenu = id;
    }
  }

  function runAction(action: () => void) {
    closeMenus();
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
    if (event.key !== "Escape") return;
    if (aiPopoverOpen) {
      event.preventDefault();
      closeAiPopover(true);
      return;
    }
    if (openMenu === null) return;
    event.preventDefault();
    closeMenus();
  }

  function handleChromeSelect(event: Event) {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (isChromeChoice(value)) {
      onChromeChange(value);
    }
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
            disabled={!authenticated || signingOut}
            onclick={() => runAction(onSignOut)}
          >
            <span>{signingOut ? "Signing Out..." : "Log Out..."}</span>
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
          {#each CHROME_PROFILES as profile (profile.id)}
            <button type="button" role="menuitem" onclick={() => runAction(() => onChromeChange(profile.id))}>
              <span class="menu-check" aria-hidden="true">{resolvedChrome === profile.id ? "✓" : ""}</span>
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
    {#if authenticated && showSystemMonitor}
      <button
        type="button"
        class="status-telemetry-btn"
        data-status="telemetry"
        class:is-hidden={hiddenMenus.includes("telemetry")}
        aria-label="Host telemetry, open System Monitor"
        title={statsState.kind === "error" ? statsState.message : "Open System Monitor"}
        onclick={() => onOpenApp("processes", "Processes")}
      >
        {#if statsState.kind === "ready"}
          {formatMenuBarStatsSummary(statsState.stats)}
        {:else if statsState.kind === "error"}
          Metrics unavailable
        {:else}
          Metrics...
        {/if}
      </button>
    {/if}

    {#if canShowAiUsage}
      <div class="ai-usage-anchor">
        <button
          type="button"
          class="status-ai-pill"
          class:open={aiPopoverOpen}
          bind:this={aiTriggerEl}
          aria-label="AI provider quota monitor"
          aria-haspopup="dialog"
          aria-expanded={aiPopoverOpen}
          onclick={toggleAiPopover}
        >
          <span class={`ai-tone-dot tone-${aiPill.tone}`} aria-hidden="true"></span>
          <span>{aiPill.text}</span>
        </button>

        {#if aiPopoverOpen}
          <div class="ai-usage-popover" role="dialog" tabindex="-1" aria-label="AI provider quotas">
            <div class="ai-usage-head">
              <strong>AI Provider Quotas</strong>
              <button
                type="button"
                class="ai-usage-refresh"
                disabled={aiUsageState.kind === "loading" || (aiUsageState.kind === "ready" && aiUsageState.refreshing)}
                onclick={() => aiCtrl?.refresh()}
              >
                {aiUsageState.kind === "loading" || (aiUsageState.kind === "ready" && aiUsageState.refreshing) ? "Refreshing..." : "Refresh"}
              </button>
            </div>
            {#if aiUsageState.kind === "loading"}
              <p class="ai-usage-note">Checking local provider sessions...</p>
            {:else if aiUsageState.kind === "error"}
              <p class="ai-usage-error" role="alert">{aiUsageState.message}</p>
            {:else if aiUsageState.kind === "ready"}
              {#if !aiUsageState.snapshot.enabled}
                <p class="ai-usage-note">Disabled on this host (OS_AI_USAGE_MONITOR=0).</p>
              {:else}
                <div class="ai-usage-list">
                  {#each aiUsageState.snapshot.providers as provider (provider.id)}
                    <div class="ai-provider-row">
                      <div class="ai-provider-top">
                        <span class="ai-provider-name">{provider.label}</span>
                        {#if provider.plan}
                          <span class="ai-provider-plan">{provider.plan}</span>
                        {/if}
                        <span class={`ai-provider-status status-${provider.status}`}>
                          {provider.status === "ok" ? "Active" : provider.status === "sign-in" ? "Sign in" : "Unavailable"}
                        </span>
                      </div>
                      {#if provider.windows.length > 0}
                        <div class="ai-windows">
                          {#each provider.windows as win (win.label)}
                            {@const pct = win.usedPct ?? 0}
                            {@const hint = formatResetHint(win.resetsAt)}
                            <div class="ai-window-row">
                              <div class="ai-window-meta">
                                <span>{win.label}</span>
                                <span class="ai-window-pct">{win.usedPct !== null ? `${pct}% used` : "Unknown"}</span>
                              </div>
                              <div class="ai-bar-track" aria-hidden="true">
                                <span
                                  class="ai-bar-fill"
                                  class:warn={pct >= 75 && pct < 90}
                                  class:danger={pct >= 90}
                                  style:width={`${pct}%`}
                                ></span>
                              </div>
                              {#if hint}
                                <span class="ai-window-reset">{hint}</span>
                              {/if}
                            </div>
                          {/each}
                        </div>
                      {:else if provider.note}
                        <p class="ai-provider-note">{provider.note}</p>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    <select
      aria-label="Shell chrome"
      class="status-select"
      value={chromeChoice}
      onchange={handleChromeSelect}
    >
      <option value="auto">Auto ({resolvedChrome})</option>
      {#each CHROME_PROFILES as p (p.id)}
        <option value={p.id}>{p.label}</option>
      {/each}
    </select>
    <button
      type="button"
      class="status-shell-btn"
      data-status="shell"
      class:is-hidden={hiddenMenus.includes("shell")}
      aria-label="Choose shell"
      onclick={(event) => onShellMenu(event)}
    >
      {chromeChoice === "auto" ? "Auto" : (CHROME_PROFILES.find((p) => p.id === chromeChoice)?.label ?? chromeChoice)}
    </button>

    <button
      type="button"
      class="status-icon-btn"
      aria-label="Controls"
      title="Control Center"
      onclick={onControlCenter}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
        <circle cx="15" cy="8" r="2.3" fill="currentColor" stroke="none" />
        <circle cx="9" cy="16" r="2.3" fill="currentColor" stroke="none" />
      </svg>
    </button>

    <span
      class="status-glyph"
      class:is-offline={!hostOnline}
      title={hostOnline ? "Host reachable" : "Host offline"}
      data-host-online={hostOnline ? "true" : "false"}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.8 8.5a14 14 0 0 1 18.4 0" />
        <path d="M5.7 12a10 10 0 0 1 12.6 0" />
        <path d="M8.6 15.4a5.6 5.6 0 0 1 6.8 0" />
        <circle cx="12" cy="18.8" r="1.1" fill="currentColor" stroke="none" />
      </svg>
    </span>

    {#if batteryPct !== null}
      <span
        class="status-battery"
        class:is-charging={batteryCharging}
        title={batteryCharging ? `Battery ${batteryPct}% (charging)` : `Battery ${batteryPct}%`}
        data-battery-pct={batteryPct}
      >
        <span class="battery-pct">{batteryPct}%</span>
        <span class="battery-shell">
          <span class="battery-fill" style:width={`${Math.max(6, batteryPct)}%`}></span>
        </span>
      </span>
    {/if}

    <button
      type="button"
      class="status-icon-btn"
      aria-label="Commands"
      title="Spotlight Search (Cmd+K)"
      onclick={onCommandPalette}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-4-4" />
      </svg>
    </button>

    <button
      type="button"
      class="status-icon-btn"
      aria-label="Shortcuts"
      title="Keyboard Shortcuts (?)"
      onclick={onShortcuts}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
      </svg>
    </button>

    {#if authenticated}
      <button
        type="button"
        class="status-signout-btn"
        aria-label="Sign out"
        disabled={signingOut}
        onclick={onSignOut}
      >
        {signingOut ? "Signing out..." : "Sign out"}
      </button>
    {/if}

    <button type="button" class="menubar-clock header-clock" aria-label="Notification Center"
      title="Notification Center" disabled={!authenticated} onclick={onNotifications}>
      <time datetime={clockNow.toISOString()}>{formattedClock}</time>
    </button>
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

  .macos-menubar .menu-trigger:focus-visible,
  .macos-menubar .status-icon-btn:focus-visible,
  .macos-menubar .status-signout-btn:focus-visible,
  .macos-menubar .status-select:focus-visible {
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

  .macos-menubar .menu-dropdown [role="menuitem"] {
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

  .macos-menubar .status-select {
    min-height: 20px;
    height: 20px;
    padding: 0 6px;
    font-size: 11.5px;
    font-weight: 500;
    line-height: 1;
    color: inherit;
    background: transparent;
    border: 0;
    border-radius: 5px;
    cursor: default;
    -webkit-appearance: none;
    appearance: none;
  }

  .macos-menubar .status-select {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
    pointer-events: none;
  }

  .macos-menubar .status-shell-btn {
    min-height: 22px;
    height: 22px;
    padding: 0 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font-size: 13px;
    font-weight: 500;
    line-height: 1;
  }

  .macos-menubar .status-shell-btn:hover,
  .macos-menubar .status-shell-btn:focus-visible {
    background: var(--fill, rgba(118, 118, 128, 0.16));
  }

  .macos-menubar .status-select:hover,
  .macos-menubar .status-select:focus-visible {
    background: var(--fill, rgba(118, 118, 128, 0.12));
  }

  .macos-menubar .status-select option {
    background: var(--elev, #ffffff);
    color: var(--label, #1c1c1e);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .macos-menubar .status-select {
      background: transparent;
    }
    :global(:root:not([data-theme="light"])) .macos-menubar .status-select:hover,
    :global(:root:not([data-theme="light"])) .macos-menubar .status-select:focus-visible {
      background: var(--fill, rgba(120, 120, 128, 0.24));
    }
    :global(:root:not([data-theme="light"])) .macos-menubar .status-select option {
      background: var(--elev, #2c2c2e);
      color: var(--label, #ffffff);
    }
  }

  :global(:root[data-theme="dark"]) .macos-menubar .status-select {
    background: transparent;
  }

  :global(:root[data-theme="dark"]) .macos-menubar .status-select:hover,
  :global(:root[data-theme="dark"]) .macos-menubar .status-select:focus-visible {
    background: var(--fill, rgba(120, 120, 128, 0.24));
  }

  :global(:root[data-theme="dark"]) .macos-menubar .status-select option {
    background: var(--elev, #2c2c2e);
    color: var(--label, #ffffff);
  }

  .macos-menubar .status-icon-btn {
    min-height: 20px;
    height: 20px;
    min-width: 22px;
    padding: 0 4px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: inherit;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .macos-menubar .status-icon-btn:hover {
    background: var(--fill, rgba(118, 118, 128, 0.12));
  }

  .status-glyph {
    display: inline-flex;
    align-items: center;
    color: inherit;
    opacity: 0.92;
  }

  .status-glyph.is-offline {
    opacity: 0.55;
    color: var(--label2, rgba(60, 60, 67, 0.6));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .status-glyph.is-offline {
      color: var(--label2, rgba(235, 235, 245, 0.6));
    }
  }

  :global(:root[data-theme="dark"]) .status-glyph.is-offline {
    color: var(--label2, rgba(235, 235, 245, 0.6));
  }

  .status-battery {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: inherit;
  }

  .status-battery.is-charging {
    color: #248a3d;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .status-battery.is-charging {
      color: #32d74b;
    }
  }

  :global(:root[data-theme="dark"]) .status-battery.is-charging {
    color: #32d74b;
  }

  .battery-shell {
    position: relative;
    display: inline-block;
    width: 23px;
    height: 11.5px;
    border-radius: 3px;
    border: 1px solid currentColor;
    opacity: 0.9;
  }

  .battery-shell::after {
    content: "";
    position: absolute;
    right: -3px;
    top: 3px;
    width: 1.5px;
    height: 4px;
    border-radius: 0 1px 1px 0;
    background: currentColor;
    opacity: 0.7;
  }

  .battery-fill {
    position: absolute;
    top: 1.5px;
    left: 1.5px;
    bottom: 1.5px;
    background: currentColor;
    border-radius: 1px;
    transition: width 240ms ease;
  }

  .macos-menubar .status-signout-btn {
    min-height: 19px;
    height: 19px;
    padding: 0 7px;
    border-radius: 5px;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 11.5px;
    font-weight: 500;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
    cursor: default;
  }

  .macos-menubar .status-signout-btn:hover:not(:disabled),
  .macos-menubar .status-signout-btn:focus-visible {
    background: var(--fill, rgba(118, 118, 128, 0.12));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .macos-menubar .status-icon-btn:hover,
    :global(:root:not([data-theme="light"])) .macos-menubar .status-signout-btn:hover:not(:disabled),
    :global(:root:not([data-theme="light"])) .macos-menubar .status-signout-btn:focus-visible {
      background: var(--fill, rgba(120, 120, 128, 0.24));
    }
  }

  :global(:root[data-theme="dark"]) .macos-menubar .status-icon-btn:hover,
  :global(:root[data-theme="dark"]) .macos-menubar .status-signout-btn:hover:not(:disabled),
  :global(:root[data-theme="dark"]) .macos-menubar .status-signout-btn:focus-visible {
    background: var(--fill, rgba(120, 120, 128, 0.24));
  }

  .macos-menubar .menubar-clock.header-clock {
    background: transparent; border: none; min-height: 0; height: 100%;
    font-size: 12.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: inherit;
    padding: 0 2px;
    white-space: nowrap;
  }

  .macos-menubar .status-telemetry-btn {
    min-height: 20px;
    height: 20px;
    padding: 0 7px;
    border: 0;
    border-radius: 5px;
    background: var(--fill, rgba(118, 118, 128, 0.12));
    color: inherit;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
    cursor: pointer;
  }

  .macos-menubar .status-telemetry-btn:hover,
  .macos-menubar .status-telemetry-btn:focus-visible {
    background: var(--fill2, rgba(118, 118, 128, 0.22));
    outline: 2px solid var(--tint, var(--accent, #007aff));
    outline-offset: -1px;
  }

  .ai-usage-anchor {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .macos-menubar .status-ai-pill {
    min-height: 20px;
    height: 20px;
    padding: 0 8px;
    border: 0.5px solid var(--border, rgba(60, 60, 67, 0.2));
    border-radius: 999px;
    background: var(--fill, rgba(118, 118, 128, 0.14));
    color: inherit;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    cursor: pointer;
  }

  .macos-menubar .status-ai-pill:hover,
  .macos-menubar .status-ai-pill.open,
  .macos-menubar .status-ai-pill:focus-visible {
    background: var(--fill2, rgba(118, 118, 128, 0.24));
    outline: 2px solid var(--tint, var(--accent, #007aff));
    outline-offset: -1px;
  }

  .ai-tone-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--muted, #52525b);
  }

  .ai-tone-dot.tone-ok { background: var(--ok, #166534); }
  .ai-tone-dot.tone-warn { background: var(--warn, #92400e); }
  .ai-tone-dot.tone-danger { background: var(--danger, #d70015); }

  .ai-usage-popover {
    position: absolute;
    top: 24px;
    right: 0;
    z-index: 30;
    width: min(300px, calc(100vw - 16px));
    padding: 10px;
    border-radius: 10px;
    background: var(--panel-solid, #ffffff);
    color: var(--text, #1c1c1e);
    border: 1px solid var(--border, rgba(60, 60, 67, 0.16));
    box-shadow: var(--shadow-pop);
    display: grid;
    gap: 8px;
    white-space: normal;
  }

  .ai-usage-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }

  .ai-usage-refresh {
    min-height: 24px;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid var(--border, rgba(60, 60, 67, 0.2));
    background: var(--surface, #f2f2f7);
    color: var(--text, #1c1c1e);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .ai-usage-refresh:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .ai-usage-list {
    display: grid;
    gap: 8px;
  }

  .ai-provider-row {
    display: grid;
    gap: 4px;
    padding-top: 6px;
    border-top: 1px solid var(--border, rgba(60, 60, 67, 0.14));
  }

  .ai-provider-row:first-child {
    padding-top: 0;
    border-top: 0;
  }

  .ai-provider-top {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }

  .ai-provider-name {
    font-weight: 600;
  }

  .ai-provider-plan {
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--surface, #f2f2f7);
    color: var(--muted, #52525b);
  }

  .ai-provider-status {
    margin-left: auto;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--muted, #52525b);
  }

  .ai-provider-status.status-ok { color: var(--ok, #166534); }
  .ai-provider-status.status-unavailable { color: var(--warn, #92400e); }

  .ai-windows {
    display: grid;
    gap: 5px;
  }

  .ai-window-row {
    display: grid;
    gap: 2px;
  }

  .ai-window-meta {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--muted, #52525b);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  .ai-bar-track {
    height: 5px;
    border-radius: 999px;
    background: var(--surface, #f2f2f7);
    overflow: hidden;
  }

  .ai-bar-fill {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: var(--accent, #1f6df0);
  }

  .ai-bar-fill.warn { background: var(--warn, #92400e); }
  .ai-bar-fill.danger { background: var(--danger, #d70015); }

  .ai-window-reset,
  .ai-provider-note,
  .ai-usage-note {
    margin: 0;
    font-size: 11px;
    color: var(--muted, #52525b);
  }

  .ai-usage-error {
    margin: 0;
    font-size: 11.5px;
    color: var(--danger, #d70015);
  }

  @media (max-width: 52rem) {
    .status-telemetry-btn,
    .status-battery,
    .status-glyph {
      display: none;
    }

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
