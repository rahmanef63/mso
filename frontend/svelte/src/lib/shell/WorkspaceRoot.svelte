<script lang="ts">
  import type { CornerAction, ShellPanel } from "./desktop-actions.ts";
  import { normalizeLiveWallpaper, type LiveWallpaperId } from "../settings/live-wallpaper-prefs.ts";
  import { subscribeSavedTweaks } from "../settings/prefs-api.ts";
  import { onMount, setContext, tick } from "svelte";
  import { recoverWindowFocus } from "./focus-scope.ts";
  import { clearSessionClipboard } from "./clipboard-store.ts";
  import Monitor from "../Monitor.svelte";
  import { createDockMotion } from "./genie-motion.ts";
  import WindowFrame from "./WindowFrame.svelte";
  import LazyWindowBody from "./LazyWindowBody.svelte";
  import LazyProgress from "./LazyProgress.svelte";
  import LazyModals from "./LazyModals.svelte";
  import NotificationToast from "./NotificationToast.svelte";
  import ContextMenu from "./ContextMenu.svelte";
  import AppleIcons from "./AppleIcons.svelte";
  import { createChromeLoaderCache, desktopChromeKeys, type LazyChromeKey } from "./lazy-chrome-meta";
  import { usesPadLayout, type AppleDeviceId } from "./apple-devices";
  import { appleWallpaperFilter } from "./apple-theme";
  import DemoBanner from "../demo/DemoBanner.svelte";
  import { installDemoFetch, isDemoMode, uninstallDemoFetch, previewWidth, type PreviewDevice } from "../demo/demo-adapter";
  import { createNotificationStore, type NotificationItem } from "./notifications-store";
  import WindowsSnapAssist from "./WindowsSnapAssist.svelte";
  import { assistCandidates, remainderZone } from "./snap-assist";
  import { createContextMenuStore, type ContextMenuItem, type ContextMenuState } from "./context-menu-store";
  import { CHROME_PROFILES, readPhoneScreen, shellSurfaceWidth, type ChromeChoice } from "./chrome-profile";
  import { designProfileFor, initialWindowRect, type MobileNavSpec } from "./shell-design";
  import { clearAllWinState, clearWinState } from "./window-feature-state";
  import { bindVisualViewportHeight } from "./viewport-height.ts";
  import {
    applyAppearanceToDom,
    applyQuickShellChoice,
    DEFAULT_SHELL_PREFS,
    extractAppearanceFromTweaks,
    getShellStorage,
    readLocalShellPrefs,
    resolveActiveShell,
    resolveBootstrapShellPrefs,
    shellRecordSpecifiesMobile,
    writeLocalShellPrefs,
    type ShellPrefs,
  } from "./shell-prefs-store";
  import { applyDockMigration } from "./dock-appearance";
  import { accentForeground, parseAccent, readPrefs } from "../settings/prefs-api";
  import { applyThemePresetToDom } from "../settings/theme-presets.ts";
  import { APP_SLUGS, DOCK_APPS, PINNED_DOCK_APPS, SHORTCUTS, buildShellCommands, visibleDockApps, workspaceAppForPath, type DockAppDef, type WorkspaceDeepLink } from "./shell-registry";
  import { nextWallpaper, resolveWallpaperBackground, resolveWallpaperUrl, type WallpaperId } from "./wallpaper-store";
  import {
    createWindowStore,
    resolvesHomePath,
    stateToUrl,
    type DesktopBounds,
    type ShellLayoutState,
    computeSnapRect,
    type SnapZone,
    type WindowState,
  } from "./window-store";
  import { logoutSession, type Session } from "../host-api";
  import "../../styles.css";
  import "./os-chrome.css";
  import "./feature-chrome.css";

  const BUILD_SHA = typeof __MSO_BUILD_SHA__ === "string" ? __MSO_BUILD_SHA__ : "dev";
  const BUILD_MODE = typeof __MSO_BUILD_MODE__ === "string" ? __MSO_BUILD_MODE__ : "dev";
  const DEMO_ACTIVE = typeof window !== "undefined" && isDemoMode(window.location, BUILD_MODE);
  if (DEMO_ACTIVE) installDemoFetch();
  /** Kept on every address, so a reload inside the demo stays in the demo. */
  const DEMO_QUERY = DEMO_ACTIVE && BUILD_MODE !== "demo" ? "?demo=1" : "";
  setContext("mso-demo", DEMO_ACTIVE);
  const APP_BY_ID = new Map(DOCK_APPS.map((item) => [item.app, item]));

  const winStore = createWindowStore();
  const dockMotion = createDockMotion();
  const notifStore = createNotificationStore({ maxItems: 5 });
  const ctxStore = createContextMenuStore();
  const dirtyEditors = new Set<string>();
  const forceCloseOnce = new Set<string>();

  type ChromeComponentMap = {
    desktopIcons: typeof import("./DesktopIcons.svelte").default;
    macosMenuBar: typeof import("./MacosMenuBar.svelte").default;
    macosDock: typeof import("./MacosDock.svelte").default;
    windowsTaskbar: typeof import("./WindowsTaskbar.svelte").default;
    iosShell: typeof import("./IosHomeScreen.svelte").default;
    androidShell: typeof import("./AndroidShell.svelte").default;
    dashboardShell: typeof import("./DashboardShell.svelte").default;
    launchpad: typeof import("./LaunchpadModal.svelte").default;
    missionControl: typeof import("./MissionControl.svelte").default;
    windowsStartMenu: typeof import("./WindowsStartMenu.svelte").default;
    windowsRunDialog: typeof import("./WindowsRunDialog.svelte").default;
  };

  const CHROME_LOADERS: { [K in LazyChromeKey]: () => Promise<ChromeComponentMap[K]> } = {
    desktopIcons: () => import("./DesktopIcons.svelte").then((mod) => mod.default),
    macosMenuBar: () => import("./MacosMenuBar.svelte").then((mod) => mod.default),
    macosDock: () => import("./MacosDock.svelte").then((mod) => mod.default),
    windowsTaskbar: () => import("./WindowsTaskbar.svelte").then((mod) => mod.default),
    iosShell: () => import("./IosHomeScreen.svelte").then((mod) => mod.default),
    androidShell: () => import("./AndroidShell.svelte").then((mod) => mod.default),
    dashboardShell: () => import("./DashboardShell.svelte").then((mod) => mod.default),
    launchpad: () => import("./LaunchpadModal.svelte").then((mod) => mod.default),
    missionControl: () => import("./MissionControl.svelte").then((mod) => mod.default),
    windowsStartMenu: () => import("./WindowsStartMenu.svelte").then((mod) => mod.default),
    windowsRunDialog: () => import("./WindowsRunDialog.svelte").then((mod) => mod.default),
  };

  const chromeCache = createChromeLoaderCache<ChromeComponentMap[LazyChromeKey]>();
  let chromeView = $state<{
    loaded: Partial<ChromeComponentMap>;
    failed: Partial<Record<LazyChromeKey, boolean>>;
  }>({ loaded: {}, failed: {} });

  function ensureChromeLoaded<K extends LazyChromeKey>(key: K) {
    const cached = chromeCache.getResolved(key);
    if (cached) {
      if (!chromeView.loaded[key]) chromeView.loaded[key] = cached as ChromeComponentMap[K];
      chromeView.failed[key] = false;
      return;
    }
    chromeView.failed[key] = false;
    void chromeCache
      .load(key, CHROME_LOADERS[key])
      .then((comp) => {
        chromeView.loaded[key] = comp as ChromeComponentMap[K];
      })
      .catch(() => {
        chromeView.failed[key] = true;
      });
  }

  let layout = $state<ShellLayoutState>(winStore.getState());
  let toasts = $state<readonly NotificationItem[]>(notifStore.getItems());
  let historyItems = $state.raw<readonly NotificationItem[]>([]);
  let panel = $state<ShellPanel | null>(null);
  let hotCorners = $state(false);
  let liveWallpaperChoice = $state<LiveWallpaperId | null>(null);
  let ctxState = $state<ContextMenuState>(ctxStore.getState());
  // Undefined while checking the session. Center the form only after a signed-out result.
  let activeSession = $state<Session | null>();
  let sessionRevision = $state(0);
  let signingOut = $state(false);
  let paletteOpen = $state(false);
  let shortcutsOpen = $state(false);
  let controlOpen = $state(false);
  let forceQuitOpen = $state(false);
  let locked = $state(false);
  let launchpadOpen = $state(false);
  let missionOpen = $state(false);
  let startMenuOpen = $state(false);
  let snapAssist = $state<{ id: string; zone: SnapZone } | null>(null);
  $effect(() => {
    if (snapAssist && !layout.windows[snapAssist.id]) snapAssist = null;
  });
  let runDialogOpen = $state(false);
  let themeMode = $state<"system" | "light" | "dark">("system");
  let prefersDark = $state(typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  let wallpaper = $state<WallpaperId>("auto");
  let brightness = $state(74);
  let nightShift = $state(false);
  let accentColor = $state<string | null>(null);
  let boldText = $state(false);
  const DEFAULT_TEXT_SIZE = 46;
  let textSize = $state(DEFAULT_TEXT_SIZE);
  let appearanceReady = $state(false);

  const ACCENT_KEY = "mso.shell.accent";
  const BOLD_TEXT_KEY = "mso.shell.boldText";
  const TEXT_SIZE_KEY = "mso.shell.textSize";

  function readStored(key: string): string | null {
    try {
      return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function writeStored(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private mode or full quota: appearance stays session-only.
    }
  }

  function clampTextSize(value: number): number {
    if (!Number.isFinite(value)) return DEFAULT_TEXT_SIZE;
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  const scaleFor = (size: number) => 0.85 + (clampTextSize(size) / 100) * 0.4;
  let fontScale = $derived(scaleFor(textSize));

  $effect(() => {
    if (!appearanceReady || DEMO_ACTIVE) return;
    if (accentColor) writeStored(ACCENT_KEY, accentColor);
  });

  $effect(() => {
    if (!appearanceReady || DEMO_ACTIVE) return;
    writeStored(BOLD_TEXT_KEY, boldText ? "true" : "false");
  });

  $effect(() => {
    if (!appearanceReady || DEMO_ACTIVE) return;
    writeStored(TEXT_SIZE_KEY, String(clampTextSize(textSize)));
  });
  let shellPrefs = $state<ShellPrefs>({ ...DEFAULT_SHELL_PREFS });
  let hadLocalShellChoice = $state(false);
  let mobileChoiceStored = $state(false);
  let demoPreviewDevice = $state<PreviewDevice>("desktop");
  let bannerHeight = $state(0);
  let viewportWidth = $state(typeof window === "undefined" ? 1440 : window.innerWidth);
  let windowHeight = $state(900);
  let phoneScreen = $state(readPhoneScreen());
  let viewportHeight = $derived(windowHeight - bannerHeight);
  let effectiveViewportWidth = $derived(
    DEMO_ACTIVE
      ? previewWidth(demoPreviewDevice, viewportWidth)
      : viewportWidth,
  );
  let isPhone = $derived(phoneScreen && !(DEMO_ACTIVE && demoPreviewDevice !== "desktop"));
  let surfaceWidth = $derived(shellSurfaceWidth(effectiveViewportWidth, isPhone));
  let clockNow = $state(new Date());
  let mobileNavByWin = $state<Record<string, { title: string; backLabel: string } | null>>({});
  const mobileNavHandlers = new Map<string, () => void>();
  let monitorRef: { refresh: () => void } | undefined;

  let pendingDeepLink: WorkspaceDeepLink | null = null;
  let deepLinkApplied = false;
  let restoringHistory = false;
  let prefsBootAbort: AbortController | undefined;

  let chromeChoice = $derived<ChromeChoice>(shellPrefs.override);
  let resolvedChrome = $derived(
    resolveActiveShell(
      shellPrefs,
      surfaceWidth,
      typeof navigator === "undefined" ? "" : navigator.userAgent,
      { preferAndroidUaWhenDefault: !hadLocalShellChoice, mobileChoiceStored },
    ),
  );
  let isDark = $derived(themeMode === "dark" || (themeMode === "system" && prefersDark));
  let wallpaperUrl = $derived(resolveWallpaperUrl(wallpaper, resolvedChrome, isDark));
  let wallpaperBg = $derived(resolveWallpaperBackground(wallpaper, resolvedChrome, isDark));
  let openWindows = $derived(layout.order.map((id) => layout.windows[id]).filter((w): w is WindowState => Boolean(w)));
  let minimizedWindows = $derived(openWindows.filter((w) => w.minimized));
  let openAppSet = $derived(new Set(openWindows.map((w) => w.app)));
  let focusedWin = $derived(layout.focused ? layout.windows[layout.focused] ?? null : null);
  let focusedTitle = $derived(focusedWin?.title ?? "Desktop");
  let dockApps = $derived(visibleDockApps(activeSession?.role));
  let pinnedDockApps = $derived(dockApps.filter((item) => PINNED_DOCK_APPS.has(item.app) || openAppSet.has(item.app)));
  let desktopKeys = $derived(desktopChromeKeys(resolvedChrome, Boolean(activeSession?.authenticated)));
  let isDesktopShell = $derived(resolvedChrome === "macos" || resolvedChrome === "windows");
  let isMobileShell = $derived(resolvedChrome === "ios" || resolvedChrome === "android");
  // The iPad split is the iOS shell at tablet width. It is derived from the resolved
  // shell rather than remembered from the removed floating device switcher.
  let isPadPreview = $derived(
    resolvedChrome === "ios" && usesPadLayout(effectiveViewportWidth, viewportHeight, isPhone),
  );
  let workspaceFilter = $derived(
    brightness !== 74 || nightShift ? appleWallpaperFilter(brightness, nightShift) : undefined,
  );
  let activeDesign = $derived(designProfileFor(resolvedChrome));
  let activeMobileNav = $derived.by<MobileNavSpec | null>(() => {
    const id = layout.focused;
    if (!id) return null;
    const meta = mobileNavByWin[id];
    if (!meta) return null;
    return {
      title: meta.title,
      backLabel: meta.backLabel,
      onBack: () => mobileNavHandlers.get(id)?.(),
    };
  });
  let isDesktopFloating = $derived(isDesktopShell && effectiveViewportWidth >= 720 && Boolean(activeSession?.authenticated));
  let allowDesktopCommands = $derived(isDesktopFloating && !controlOpen && !paletteOpen &&
    !forceQuitOpen && !shortcutsOpen && !missionOpen && !launchpadOpen && !startMenuOpen &&
    !runDialogOpen && !ctxState.open && (!panel || panel === "switcher"));
  // Reserve the largest resting Dock plus its padding and edge clearance.
  let sideDockWidth = $derived(resolvedChrome === "macos" && activeSession?.authenticated
    && shellPrefs.dockPosition !== "bottom" && shellPrefs.dockVisibility === "always" ? 90 : 0);
  const MACOS_MENUBAR_PX = 34;
  let stageWidth = $state(0);
  let stageHeight = $state(0);
  let desktopBounds = $derived<DesktopBounds>({
    width: Math.min(stageWidth || Infinity, Math.max(360, effectiveViewportWidth - sideDockWidth)),
    height: stageHeight || Math.max(
      320,
      viewportHeight - (resolvedChrome === "macos"
        ? MACOS_MENUBAR_PX + (shellPrefs.dockPosition === "bottom" && shellPrefs.dockVisibility === "always" ? 78 : 8)
        : 48),
    ),
    top: 0,
    bottom: 0,
  });

  $effect(() => {
    if (resolvedChrome === "ios") ensureChromeLoaded("iosShell");
    else if (resolvedChrome === "android") ensureChromeLoaded("androidShell");
    else if (resolvedChrome === "dashboard") ensureChromeLoaded("dashboardShell");
    else desktopKeys.forEach(ensureChromeLoaded);
  });

  $effect(() => {
    if (launchpadOpen) ensureChromeLoaded("launchpad");
    if (missionOpen) ensureChromeLoaded("missionControl");
    if (startMenuOpen) ensureChromeLoaded("windowsStartMenu");
    if (runDialogOpen) ensureChromeLoaded("windowsRunDialog");
  });

  function closeShellOverlays() {
    launchpadOpen = false;
    missionOpen = false;
    startMenuOpen = false;
    runDialogOpen = false;
    ctxStore.close();
    panel = null;
  }

  function toggleCorners() {
    hotCorners = !hotCorners;
    if (!DEMO_ACTIVE) writeStored("mso.shell.hotCorners", String(hotCorners));
  }

  function handleCorner(action: CornerAction) {
    closeShellOverlays();
    if (action === "overview") missionOpen = true;
    else if (action === "search") paletteOpen = true;
    else winStore.minimizeAll();
  }

  function openPanel(next: ShellPanel) {
    if (!activeSession?.authenticated || locked) return;
    closeShellOverlays();
    controlOpen = paletteOpen = shortcutsOpen = false;
    panel = next;
  }

  function editWidgets() {
    window.dispatchEvent(new CustomEvent("mso:edit-widgets"));
  }

  $effect(() => subscribeSavedTweaks((tweaks) => {
    if (activeSession?.authenticated) liveWallpaperChoice = normalizeLiveWallpaper(tweaks.liveWallpaper);
  }));

  $effect(() => {
    if (locked || (!isDesktopFloating && panel === "switcher")) panel = null;
    if (locked || !activeSession?.authenticated) dockMotion.cancel();
  });

  function setShellPrefs(next: ShellPrefs, persist = true) {
    dockMotion.cancel();
    closeShellOverlays();
    shellPrefs = next;
    if (persist && !DEMO_ACTIVE) {
      hadLocalShellChoice = true;
      mobileChoiceStored = true;
      writeLocalShellPrefs(next);
    }
  }

  function setChrome(next: ChromeChoice) {
    setShellPrefs(applyQuickShellChoice(shellPrefs, next, surfaceWidth), true);
  }

  function setWallpaper(next: WallpaperId) {
    wallpaper = next;
  }

  async function bootstrapRemotePrefs() {
    prefsBootAbort?.abort();
    const ctrl = new AbortController();
    prefsBootAbort = ctrl;
    try {
      const prefs = await readPrefs(ctrl.signal);
      if (ctrl.signal.aborted) return;
      const appearance = extractAppearanceFromTweaks(prefs.tweaks);
      themeMode = appearance.theme;
      wallpaper = appearance.wallpaper;
      liveWallpaperChoice = normalizeLiveWallpaper(prefs.tweaks?.liveWallpaper);
      applyAppearanceToDom(appearance);
      accentColor = parseAccent(prefs.tweaks?.accent) ?? accentColor;
      applyThemePresetToDom(prefs.tweaks?.preset);
      shellPrefs = resolveBootstrapShellPrefs(shellPrefs, prefs.tweaks, hadLocalShellChoice);
      if (!mobileChoiceStored && shellRecordSpecifiesMobile(prefs.tweaks?.shell)) {
        mobileChoiceStored = true;
      }
    } catch {
      // Offline or unavailable prefs must not block the workspace; local prefs stay active.
    }
  }

  function openApp(app: string, title: string, payload?: unknown, multi = false) {
    closeShellOverlays();
    const { w, h, x, y } = initialWindowRect(app, desktopBounds, resolvedChrome);
    const before = winStore.getState().order.length;
    const id = winStore.openWindow(app, title, { w, h }, payload, multi ? { multi: true } : undefined);
    const next = winStore.getState();
    if (next.order.length > before) winStore.moveWindow(id, x, y);
  }

  function openAppById(app: string, payload?: unknown) {
    const def = APP_BY_ID.get(app);
    const title = def?.title ?? app[0].toUpperCase() + app.slice(1);
    const multi = Boolean(def?.multi);
    openApp(app, title, payload ?? def?.payload, multi);
  }

  function focusOrOpenApp(item: DockAppDef) {
    closeShellOverlays();
    const appWins = openWindows.filter((w) => w.app === item.app);
    if (appWins.length > 0) {
      const top = appWins.reduce((a, b) => (a.z >= b.z ? a : b));
      winStore.restoreWindow(top.id);
      return;
    }
    openApp(item.app, item.title, item.payload, item.multi);
  }

  function toggleTaskbarApp(item: DockAppDef) {
    closeShellOverlays();
    if (focusedWin?.app === item.app && !focusedWin.minimized) {
      winStore.minimizeWindow(focusedWin.id);
      return;
    }
    focusOrOpenApp(item);
  }

  function handleMobileNavChange(winId: string, nav: MobileNavSpec | null) {
    if (nav === null) {
      mobileNavHandlers.delete(winId);
      if (!(winId in mobileNavByWin)) return;
      const next = { ...mobileNavByWin };
      delete next[winId];
      mobileNavByWin = next;
      return;
    }
    mobileNavHandlers.set(winId, nav.onBack);
    const prev = mobileNavByWin[winId];
    if (prev && prev.title === nav.title && prev.backLabel === nav.backLabel) return;
    mobileNavByWin = { ...mobileNavByWin, [winId]: { title: nav.title, backLabel: nav.backLabel } };
  }

  function closeWindowSafely(id: string) {
    if (winStore.closeWindow(id)) {
      dirtyEditors.delete(id);
      forceCloseOnce.delete(id);
      clearWinState(id);
      handleMobileNavChange(id, null);
    }
  }

  function forceCloseWindow(id: string) {
    dirtyEditors.delete(id);
    forceCloseOnce.delete(id);
    winStore.setCloseGuard(id, null);
    winStore.closeWindow(id);
    clearWinState(id);
    handleMobileNavChange(id, null);
  }
  function forceCloseAll() {
    for (const id of [...winStore.getState().order]) forceCloseWindow(id);
    clearAllWinState();
    mobileNavByWin = {};
    forceQuitOpen = false;
  }

  let commands = $derived(buildShellCommands({
    authenticated: Boolean(activeSession?.authenticated),
    role: activeSession?.role,
    onRefresh: () => monitorRef?.refresh(),
    onControlCenter: () => { controlOpen = true; },
    onForceQuit: () => { forceQuitOpen = true; },
    onLock: () => { locked = true; },
    onShortcuts: () => { shortcutsOpen = true; },
    onSignOut: () => void handleSignOut(),
    onOpenApp: openApp,
    onNotifications: () => openPanel("notifications"),
    onThemes: () => openPanel("themes"),
    onSwitch: isDesktopFloating && openWindows.length ? () => openPanel("switcher") : undefined,
    onCorners: isDesktopFloating && resolvedChrome === "macos" ? toggleCorners : undefined,
    hotCorners,
  }));

  function applyTheme(theme: string) {
    themeMode = theme === "light" || theme === "dark" ? theme : "system";
    if (typeof document === "undefined") return;
    if (themeMode === "light" || themeMode === "dark") document.documentElement.dataset.theme = themeMode;
    else delete document.documentElement.dataset.theme;
  }

  function cycleWallpaper() {
    wallpaper = nextWallpaper(wallpaper);
    notifStore.push({ title: "Wallpaper updated", detail: `Active wallpaper: ${wallpaper}`, tone: "info" });
  }

  function handleEditorDirtyChange(winId: string, dirty: boolean) {
    if (dirty) {
      dirtyEditors.add(winId);
      winStore.setCloseGuard(winId, () => {
        if (!dirtyEditors.has(winId) || forceCloseOnce.delete(winId)) return true;
        forceCloseOnce.add(winId);
        notifStore.push({
          title: "Unsaved changes in this window",
          detail: "Save or click Close again to discard.",
          tone: "warn",
        });
        return false;
      });
    } else {
      dirtyEditors.delete(winId);
      forceCloseOnce.delete(winId);
      winStore.setCloseGuard(winId, null);
    }
  }

  function openDesktopContextMenu(event: MouseEvent) {
    if (!activeSession?.authenticated || event.defaultPrevented || locked) return;
    const target = event.target;
    if (!(target instanceof Element) || !target.closest(".workspace main[data-shell]")) return;
    if (target.closest("input, textarea, select, button, a, [contenteditable], [role=button], [role=dialog], [data-win-id], .app-dock, .macos-menubar, .win-taskbar, .ctx-menu, .desktop-icon-tile")) return;
    event.preventDefault();
    const { clientX: x, clientY: y } = event;
    const changeOS = { id: "change-os", label: "Change OS", children: shellChoices() };
    if (!isDesktopShell) {
      ctxStore.open(x, y, [changeOS]);
      return;
    }
    const windows = resolvedChrome === "windows";
    const items: ContextMenuItem[] = [
      { id: "open-alfa", label: "Open Alfa Assistant", onSelect: () => openApp("assistant", "Alfa Assistant") },
      { id: "open-files", label: windows ? "New Files window" : "New Files Window", onSelect: () => openApp("files", "Files", "~", true) },
      ...(activeSession.role === "owner" ? [{ id: "open-term", label: "Open Terminal", onSelect: () => openApp("terminal", "Terminal") }] : []),
      { id: "open-settings", label: windows ? "Settings" : "System Settings...", onSelect: () => openApp("settings", "Settings") },
      { type: "sep" },
      changeOS,
      { id: "edit-widgets", label: windows ? "Edit widgets" : "Edit Widgets…", onSelect: editWidgets },
      { id: "presets", label: "Theme presets…", onSelect: () => openPanel("themes") },
      { id: "wp-cycle", label: windows ? "Next wallpaper" : "Change Wallpaper", onSelect: cycleWallpaper },
      { type: "sep" },
      { id: "theme-dark", label: windows ? "Dark" : "Dark Appearance", checked: themeMode === "dark", onSelect: () => applyTheme("dark") },
      { id: "theme-light", label: windows ? "Light" : "Light Appearance", checked: themeMode === "light", onSelect: () => applyTheme("light") },
      { id: "theme-system", label: windows ? "System" : "System Appearance", checked: themeMode === "system", onSelect: () => applyTheme("system") },
      { type: "sep" },
      { id: "cascade", label: windows ? "Cascade windows" : "Cascade Windows", disabled: openWindows.length === 0, onSelect: () => winStore.cascadeWindows(desktopBounds) },
      { id: "tile", label: windows ? "Snap windows" : "Tile Windows", disabled: openWindows.length === 0, onSelect: () => winStore.tileWindows(desktopBounds) },
      { id: "min-all", label: windows ? "Minimize all" : "Minimize All", disabled: openWindows.length === 0, onSelect: () => winStore.minimizeAll() },
      { type: "sep" },
      { id: "lock", label: windows ? "Lock" : "Lock Screen", shortcut: "Ctrl+L", onSelect: () => { locked = true; } },
    ];
    ctxStore.open(event.clientX, event.clientY, items);
  }

  function openShellMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const anchor = event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : null;
    ctxStore.open(anchor?.left ?? event.clientX, anchor?.bottom ?? event.clientY, shellChoices(), "Change OS");
  }

  function shellChoices(): ContextMenuItem[] {
    return [
      { id: "shell-auto", label: `Auto (${resolvedChrome})`, checked: chromeChoice === "auto", onSelect: () => setChrome("auto") },
      ...CHROME_PROFILES.map((p): ContextMenuItem => ({
        id: `shell-${p.id}`,
        label: p.label,
        checked: chromeChoice === p.id,
        onSelect: () => setChrome(p.id),
      })),
    ];
  }

  function openIconContextMenu(event: MouseEvent, items: ContextMenuItem[]) {
    event.preventDefault();
    ctxStore.open(event.clientX, event.clientY, items);
  }

  $effect(() => {
    const onHostMenu = (event: Event) => {
      const detail = (event as CustomEvent<{ x: number; y: number; items: ContextMenuItem[] }>).detail;
      if (!detail?.items?.length) return;
      ctxStore.open(detail.x, detail.y, detail.items);
    };
    window.addEventListener("mso-context-menu", onHostMenu);
    return () => window.removeEventListener("mso-context-menu", onHostMenu);
  });

  function openWindowContextMenu(event: MouseEvent, win: WindowState) {
    event.preventDefault();
    event.stopPropagation();
    const items: ContextMenuItem[] = [
      { id: "win-max", label: win.maximized ? "Restore" : "Maximize", onSelect: () => winStore.toggleMaximize(win.id) },
      { id: "win-min", label: "Minimize", onSelect: () => winStore.minimizeWindow(win.id) },
      { id: "win-left", label: "Snap Left Half", onSelect: () => winStore.snapWindow(win.id, "left", desktopBounds) },
      { id: "win-right", label: "Snap Right Half", onSelect: () => winStore.snapWindow(win.id, "right", desktopBounds) },
      { id: "win-pin", label: win.pinned ? "Unpin from Top" : "Keep on Top", checked: Boolean(win.pinned), onSelect: () => winStore.togglePin(win.id) },
      { type: "sep" },
      { id: "win-close", label: "Close Window", danger: true, onSelect: () => closeWindowSafely(win.id) },
    ];
    ctxStore.open(event.clientX, event.clientY, items, win.title);
  }

  function openDockAppContextMenu(event: MouseEvent, item: DockAppDef) {
    event.preventDefault();
    event.stopPropagation();
    const appWins = openWindows.filter((w) => w.app === item.app);
    const items: ContextMenuItem[] = [
      { id: "dock-open", label: item.multi ? `New ${item.title} Window` : `Open ${item.title}`, onSelect: () => openApp(item.app, item.title, item.payload, item.multi) },
      ...(appWins.length > 0
        ? [
            { id: "dock-focus", label: "Show Window", onSelect: () => winStore.restoreWindow(appWins[appWins.length - 1].id) },
            { id: "dock-min", label: "Minimize", onSelect: () => { for (const w of appWins) winStore.minimizeWindow(w.id); } },
            { type: "sep" as const },
            { id: "dock-close", label: appWins.length > 1 ? `Close All (${appWins.length})` : "Close", danger: true, onSelect: () => { for (const w of appWins) closeWindowSafely(w.id); } },
          ]
        : []),
    ];
    ctxStore.open(event.clientX, event.clientY, items, item.title);
  }

  function handleGlobalKeydown(event: KeyboardEvent) {
    if (panel && event.key === "Escape" && !document.querySelector("dialog[open]")) {
      panel = null;
      return;
    }
    if (locked || event.defaultPrevented || panel || document.querySelector("dialog[open]")) return;
    // Own dismissal here so Escape also cancels an in-flight lazy import.
    if (event.key === "Escape" && paletteOpen && !event.isComposing) {
      event.preventDefault();
      paletteOpen = false;
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (event.repeat) return;
      closeShellOverlays();
      paletteOpen = !paletteOpen;
      shortcutsOpen = false;
      controlOpen = false;
    } else if (event.key === "?" && !paletteOpen && !/INPUT|TEXTAREA|SELECT/.test((event.target as HTMLElement | null)?.tagName ?? "")) {
      event.preventDefault();
      shortcutsOpen = !shortcutsOpen;
    } else if (event.key === "Escape") {
      closeShellOverlays();
    }
  }

  function restoreFromLocation(pathname: string) {
    if (!activeSession?.authenticated) return;
    const deep = workspaceAppForPath(pathname);
    restoringHistory = true;
    try {
      if (!deep?.app) {
        winStore.minimizeAll();
        return;
      }
      // The editor reads its path once, so a different file needs its own window.
      const existing = winStore.focusApp(deep.app, deep.path, deep.app === "editor");
      if (!existing) openAppById(deep.app, deep.path);
    } finally {
      restoringHistory = false;
    }
  }

  onMount(() => {
    viewportWidth = window.innerWidth;
    windowHeight = window.innerHeight;
    if (!DEMO_ACTIVE) {
      const storedAccent = parseAccent(readStored(ACCENT_KEY));
      if (storedAccent !== "#0a84ff") accentColor = storedAccent;
      boldText = readStored(BOLD_TEXT_KEY) === "true";
      textSize = clampTextSize(Number(readStored(TEXT_SIZE_KEY) ?? DEFAULT_TEXT_SIZE));
    }
    appearanceReady = true;
    const unbindViewportHeight = bindVisualViewportHeight(document, window);

    // One-shot legacy seed: adds v1's dock size/magnify only for fields this row does
    // not already carry. Idempotent, so a second boot writes nothing.
    if (!DEMO_ACTIVE) applyDockMigration(getShellStorage());

    const local = DEMO_ACTIVE
      ? { prefs: { ...DEFAULT_SHELL_PREFS }, hadStored: false, mobileExplicit: false, corrupt: false }
      : readLocalShellPrefs();
    shellPrefs = local.prefs;
    hadLocalShellChoice = local.hadStored;
    mobileChoiceStored = local.mobileExplicit;
    if (!DEMO_ACTIVE && local.corrupt) writeLocalShellPrefs(local.prefs);

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    prefersDark = mq.matches;
    const onScheme = (e: MediaQueryListEvent) => { prefersDark = e.matches; };
    mq.addEventListener("change", onScheme);
    const onResize = () => { viewportWidth = window.innerWidth; windowHeight = window.innerHeight; phoneScreen = readPhoneScreen(); };
    window.addEventListener("resize", onResize, { passive: true });
    const onPopState = (event: PopStateEvent) => {
      const before = winStore.getState().focused;
      restoreFromLocation(window.location.pathname);
      // Only an explicit jump from the active pinned chat may tuck it away.
      // Back/forward and unrelated pinned windows retain their usual behavior.
      if (before && event.state?.fromAlfa === before && event.state?.settingsSection === "models") {
        winStore.revealSettingsFromAssistant(before);
      }
    };
    window.addEventListener("popstate", onPopState);
    const clockTimer = setInterval(() => { clockNow = new Date(); }, 30_000);

    pendingDeepLink = workspaceAppForPath(window.location.pathname, window.location.search);

    const unsubWin = winStore.subscribe((next) => {
      if (isDesktopFloating && !locked && !restoringHistory) dockMotion.update(layout, next);
      else dockMotion.cancel();
      const previous = layout;
      layout = next;
      if (previous.order.some((id) => next.windows[id]?.minimized !== previous.windows[id]?.minimized)) {
        void tick().then(() => recoverWindowFocus(winStore.getState().focused));
      }
      if (activeSession?.authenticated && !restoringHistory && (!pendingDeepLink || deepLinkApplied)) {
        const target = stateToUrl(next, APP_SLUGS);
        if (window.location.pathname !== target) {
          if (resolvesHomePath(previous, next)) window.history.replaceState({ msoPath: target }, "", target + DEMO_QUERY);
          else window.history.pushState({ msoPath: target }, "", target + DEMO_QUERY);
        }
      }
    });
    hotCorners = !DEMO_ACTIVE && readStored("mso.shell.hotCorners") === "true";
    const unsubHistory = notifStore.subscribeHistory((items) => { historyItems = items; });
    const unsubNotif = notifStore.subscribe((next) => { toasts = next; });
    const unsubCtx = ctxStore.subscribe((next) => { ctxState = next; });

    return () => {
      unbindViewportHeight();
      clearInterval(clockTimer);
      prefsBootAbort?.abort();
      mq.removeEventListener("change", onScheme);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("popstate", onPopState);
      dockMotion.cancel();
      unsubWin();
      unsubNotif();
      unsubHistory();
      unsubCtx();
      clearSessionClipboard();
      notifStore.dispose();
      if (DEMO_ACTIVE) uninstallDemoFetch();
    };
  });

  function handleSessionChange(next: Session | null) {
    const wasAuthed = Boolean(activeSession?.authenticated);
    const changedAccess = wasAuthed && (
      activeSession?.deviceId !== next?.deviceId || activeSession?.role !== next?.role
    );
    if (wasAuthed !== Boolean(next?.authenticated) || changedAccess) sessionRevision++;
    if (!next?.authenticated || changedAccess) {
      dockMotion.cancel();
      clearSessionClipboard();
      prefsBootAbort?.abort();
      liveWallpaperChoice = null;
      notifStore.clear();
      locked = false;
      closeShellOverlays();
      forceCloseAll();
    }
    activeSession = next;
    if (next?.authenticated) {
      if (!wasAuthed || changedAccess) void bootstrapRemotePrefs();
      if (pendingDeepLink && !deepLinkApplied) {
        const target = pendingDeepLink;
        deepLinkApplied = true;
        pendingDeepLink = null;
        restoringHistory = true;
        try {
          openAppById(target.app, target.payload ?? target.path);
          if (window.location.pathname === "/login") {
            const appPath = stateToUrl(winStore.getState(), APP_SLUGS);
            window.history.replaceState(window.history.state, "", appPath + DEMO_QUERY);
          }
        } finally {
          restoringHistory = false;
        }
        return;
      }
      // Signing in never opens an app on its own. Devices stays reachable from the dock, the
      // desktop icon, the app launcher and the /devices deep link. A device that needs approval
      // is announced by the host CLI, not by a surprise window over the first signed-in desktop.
      return;
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    signingOut = true;
    try {
      await logoutSession(new AbortController().signal);
      deepLinkApplied = false;
      handleSessionChange(null);
      monitorRef?.refresh();
    } catch {
      notifStore.push({ title: "Sign-out failed", detail: "Check connection and retry.", tone: "error" });
    } finally {
      signingOut = false;
    }
  }
</script>

{#snippet monitorSnippet()}
  <Monitor bind:this={monitorRef} onSessionChange={handleSessionChange} compact phoneSummary={resolvedChrome === "ios"} />
{/snippet}

{#snippet widgetStack()}
  {#if activeSession?.authenticated && !locked}
    {#await import("./DesktopWidgets.svelte") then { default: DesktopWidgets }}
      <DesktopWidgets chrome={resolvedChrome} />
    {:catch}
      <span role="status">Widgets unavailable</span>
    {/await}
  {/if}
{/snippet}

{#snippet widgetsSnippet()}
  {#if activeSession?.authenticated}
    {#await import("./WidgetsBar.svelte") then { default: WidgetsBar }}
    <WidgetsBar
      openWindowCount={openWindows.length}
      {resolvedChrome}
      role={activeSession.role}
      onOpenApp={(app, title) => openApp(app, title)}
    />
    {:catch}
      <span role="status">Widget bar unavailable</span>
    {/await}
    {@render widgetStack()}
  {/if}
{/snippet}

{#snippet windowsSnippet(floating: boolean)}
  {#if activeSession?.authenticated && layout.order.length > 0}
    <div class="window-area" class:floating-layer={floating} data-open-windows={layout.order.length}>
      {#each layout.order as id (id)}
        {@const win = layout.windows[id]}
        {#if win}
          <WindowFrame
            {win}
            focused={layout.focused === id}
            {locked}
            {floating}
            framelessMobile={isMobileShell}
            edgeToEdge={activeDesign.edgeToEdgeApps.includes(win.app)}
            chrome={resolvedChrome}
            {desktopBounds}
            onFocus={(w) => winStore.focusWindow(w)}
            onMinimize={(w) => winStore.minimizeWindow(w)}
            onMaximize={(w) => winStore.toggleMaximize(w)}
            onClose={closeWindowSafely}
            onMove={(w, x, y) => winStore.moveWindow(w, x, y)}
            onResize={(w, width, height) => winStore.resizeWindow(w, width, height)}
            onSnap={(w, zone: SnapZone) => {
              winStore.snapWindow(w, zone, desktopBounds);
              const next = remainderZone(zone);
              snapAssist = resolvedChrome === "windows" && next ? { id: w, zone } : null;
            }}
            onTogglePin={(w) => winStore.togglePin(w)}
            onContextMenu={openWindowContextMenu}
          >
            <LazyWindowBody
              {win}
              session={activeSession ?? null}
              {layout}
              {chromeChoice}
              {resolvedChrome}
              viewportWidth={effectiveViewportWidth}
              {shellPrefs}
              {wallpaper}
              onFilesPathChange={(winId, p) => winStore.setWindowPayload(winId, p)}
              onThemeChange={applyTheme}
              onAccentChange={(accent) => { accentColor = accent; }}
              onChromeChange={setChrome}
              onShellPrefsChange={(next) => setShellPrefs(next, true)}
              onWallpaperChange={setWallpaper}
              onEditorDirtyChange={handleEditorDirtyChange}
              onOpenManagedApps={() => openApp("apps", "Managed Apps")}
              demo={DEMO_ACTIVE}
              onOpenApp={(id) => {
                const app = dockApps.find((item) => item.app === id);
                if (!app) return false;
                focusOrOpenApp(app);
                return true;
              }}
              onOpenCategoryWindow={(view) => {
                if (view.appId !== "jellykit") {
                  openApp(view.appId, view.title);
                  return;
                }
                openApp("jellykit", `Jellykit: ${view.title}`, view.id, true);
              }}
              onOpenInEditor={(p) => openApp("editor", "Code Editor", p, true)}
              onOpenInMediaViewer={(p) => openApp("media", "Media Viewer", p)}
              onMobileNavChange={handleMobileNavChange}
            />
          </WindowFrame>
        {/if}
      {/each}
      {#if floating && resolvedChrome === "windows" && snapAssist}
        {@const nextZone = remainderZone(snapAssist.zone)}
        {#if nextZone}
          <WindowsSnapAssist
            rect={computeSnapRect(nextZone, desktopBounds)}
            windows={assistCandidates(layout, snapAssist.id)}
            onPick={(id) => { winStore.snapWindow(id, nextZone, desktopBounds); snapAssist = null; }}
            onDismiss={() => { snapAssist = null; }}
          />
        {/if}
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet stackedWindowsSnippet()}
  {@render windowsSnippet(false)}
{/snippet}

<svelte:window onkeydown={handleGlobalKeydown} oncontextmenu={openDesktopContextMenu} />
<svelte:head><title>MSO</title></svelte:head>
<AppleIcons />
<a class="skip-link" href="#main-content">Skip to content</a>
<DemoBanner
  bind:height={bannerHeight}
  visible={DEMO_ACTIVE}
  buildSha={BUILD_SHA}
  {viewportWidth}
  previewDevice={demoPreviewDevice}
  onPreviewDeviceChange={(next) => { demoPreviewDevice = next; }}
/>

<div
  class="workspace"
  class:signed-out={!activeSession?.authenticated}
  class:desktop-fixed={isDesktopFloating}
  inert={locked || undefined}
  data-chrome={resolvedChrome}
  data-ios-style={shellPrefs.iosStyle}
  data-bold-text={boldText}
  data-build-sha={BUILD_SHA}
  data-build-mode={DEMO_ACTIVE ? "demo" : BUILD_MODE}
  style:background-image={wallpaperBg}
  style:--macos-menubar-height={resolvedChrome === "macos" ? `${MACOS_MENUBAR_PX}px` : undefined}
  style:--mso-visual-vh={DEMO_ACTIVE ? `calc(100dvh - ${bannerHeight}px)` : undefined}
  style:--tint={accentColor}
  style:--accent={accentColor}
  style:--accent-text={accentColor ? accentForeground(accentColor) : undefined}
  style:--font-scale={fontScale.toFixed(3)}
  style:--text-zoom={(fontScale / scaleFor(DEFAULT_TEXT_SIZE)).toFixed(3)}
  style:max-width={DEMO_ACTIVE && demoPreviewDevice !== "desktop" ? `${effectiveViewportWidth}px` : undefined}
  style:margin-inline={DEMO_ACTIVE && demoPreviewDevice !== "desktop" ? "auto" : undefined}
>
  <div
    class="os-wallpaper-layer"
    aria-hidden="true"
    style:background-image={wallpaperBg}
    style:filter={workspaceFilter}
  >
    {#if activeSession?.authenticated && isDesktopShell && liveWallpaperChoice}
      {#await import("./LiveWallpaper.svelte") then { default: LiveWallpaper }}
        <LiveWallpaper enabled={!locked} choice={liveWallpaperChoice} />
      {:catch}
        <!-- Keep the selected still image if the optional layer is unavailable. -->
      {/await}
    {/if}
  </div>
  {#if resolvedChrome === "ios"}
    {#if chromeView.loaded.iosShell}
      {@const IosHomeScreen = chromeView.loaded.iosShell}
      <IosHomeScreen
        authenticated={Boolean(activeSession?.authenticated)}
        role={activeSession?.role ?? null}
        {focusedTitle}
        focusedWinId={layout.focused}
        mobileNav={activeMobileNav}
        {resolvedChrome}
        {dockApps}
        {openWindows}
        {clockNow}
        {wallpaperUrl}
        viewportWidth={effectiveViewportWidth}
        {isPadPreview}
        previewStatus={DEMO_ACTIVE && !isPhone}
        {isPhone}
        onOpenApp={openApp}
        onRestoreWindow={(id) => winStore.restoreWindow(id)}
        onMinimizeWindow={(id) => winStore.minimizeWindow(id)}
        onMinimizeAll={() => winStore.minimizeAll()}
        onCloseWindow={closeWindowSafely}
        onFocusWindow={(id) => winStore.restoreWindow(id)}
        onOpenPalette={() => {
          if (!locked && !controlOpen && !shortcutsOpen && !forceQuitOpen && !missionOpen) paletteOpen = true;
        }}
        onOpenControl={() => { controlOpen = true; }}
        onOpenShortcuts={() => { shortcutsOpen = true; }}
        onOpenAppSwitcher={() => { missionOpen = !missionOpen; }}
        monitorSlot={monitorSnippet}
        windowsSlot={stackedWindowsSnippet}
        widgetsSlot={widgetsSnippet}
      />
    {:else if chromeView.failed.iosShell}
      <main id="main-content" class="os-desktop-stage" role="alert">
        <p>Could not load iOS shell.</p>
        <button type="button" onclick={() => ensureChromeLoaded("iosShell")}>Retry</button>
        <button type="button" onclick={() => location.reload()}>Reload MSO</button>
      </main>
    {/if}
  {:else if resolvedChrome === "android"}
    {#if chromeView.loaded.androidShell}
      {@const AndroidShell = chromeView.loaded.androidShell}
      <AndroidShell
        {sessionRevision}
        authenticated={Boolean(activeSession?.authenticated)}
        role={activeSession?.role ?? null}
        {focusedTitle}
        focusedWinId={layout.focused}
        mobileNav={activeMobileNav}
        {chromeChoice}
        {resolvedChrome}
        {dockApps}
        {openWindows}
        {clockNow}
        {signingOut}
        {wallpaperUrl}
        onOpenApp={openApp}
        onRestoreWindow={(id) => winStore.restoreWindow(id)}
        onMinimizeWindow={(id) => winStore.minimizeWindow(id)}
        onMinimizeAll={() => winStore.minimizeAll()}
        onCloseWindow={closeWindowSafely}
        onFocusWindow={(id) => winStore.restoreWindow(id)}
        onOpenPalette={() => { paletteOpen = true; }}
        onOpenControl={() => { controlOpen = true; }}
        onOpenShortcuts={() => { shortcutsOpen = true; }}
        onChromeChange={setChrome}
        onSignOut={() => void handleSignOut()}
        onCycleWallpaper={cycleWallpaper}
        monitorSlot={monitorSnippet}
        windowsSlot={stackedWindowsSnippet}
        widgetsSlot={widgetsSnippet}
      />
    {:else if chromeView.failed.androidShell}
      <main id="main-content" class="os-desktop-stage" role="alert">
        <p>Could not load Android shell.</p>
        <button type="button" onclick={() => ensureChromeLoaded("androidShell")}>Retry</button>
        <button type="button" onclick={() => location.reload()}>Reload MSO</button>
      </main>
    {/if}
  {:else if resolvedChrome === "dashboard"}
    {#if chromeView.loaded.dashboardShell}
      {@const DashboardShell = chromeView.loaded.dashboardShell}
      <DashboardShell
        authenticated={Boolean(activeSession?.authenticated)}
        role={activeSession?.role ?? null}
        {focusedTitle}
        {chromeChoice}
        {resolvedChrome}
        {dockApps}
        {openWindows}
        {clockNow}
        {signingOut}
        onOpenApp={openApp}
        onRestoreWindow={(id) => winStore.restoreWindow(id)}
        onMinimizeWindow={(id) => winStore.minimizeWindow(id)}
        onMinimizeAll={() => winStore.minimizeAll()}
        onCloseWindow={closeWindowSafely}
        onOpenPalette={() => { paletteOpen = true; }}
        onOpenControl={() => { controlOpen = true; }}
        onOpenShortcuts={() => { shortcutsOpen = true; }}
        onChromeChange={setChrome}
        onSignOut={() => void handleSignOut()}
        monitorSlot={monitorSnippet}
        widgetsSlot={widgetsSnippet}
        windowsSlot={stackedWindowsSnippet}
      />
    {:else if chromeView.failed.dashboardShell}
      <main id="main-content" class="os-desktop-stage" role="alert">
        <p>Could not load Dashboard shell.</p>
        <button type="button" onclick={() => ensureChromeLoaded("dashboardShell")}>Retry</button>
        <button type="button" onclick={() => location.reload()}>Reload MSO</button>
      </main>
    {/if}
  {:else}
    {#if desktopKeys.some((key) => !chromeView.loaded[key])}
      {@const failed = desktopKeys.find((key) => chromeView.failed[key])}
      <LazyProgress
        placement={resolvedChrome === "macos" && !chromeView.loaded.macosMenuBar ? "top" : "bottom"}
        name={resolvedChrome === "macos" ? "macOS" : "Windows"}
        retry={failed ? () => ensureChromeLoaded(failed) : undefined}
      />
    {/if}
    {#if resolvedChrome === "macos" && chromeView.loaded.macosMenuBar}
      {@const MacosMenuBar = chromeView.loaded.macosMenuBar}
      <MacosMenuBar
        authenticated={Boolean(activeSession?.authenticated)}
        role={activeSession?.role ?? null}
        {focusedTitle}
        focusedWinId={layout.focused}
        {openWindows}
        {chromeChoice}
        {resolvedChrome}
        {themeMode}
        {signingOut}
        showSystemMonitor={shellPrefs.menuBarStats}
        showAiUsage={shellPrefs.menuBarAiUsage}
        onOpenApp={openApp}
        onCommandPalette={() => { paletteOpen = true; }}
        onControlCenter={() => { controlOpen = true; }}
        onShortcuts={() => { shortcutsOpen = true; }}
        onChromeChange={setChrome}
        onShellMenu={openShellMenu}
        onThemeChange={applyTheme}
        onShowThemes={() => openPanel("themes")}
        onNotifications={() => openPanel("notifications")}
        {hotCorners} onToggleCorners={toggleCorners}
        onCycleWallpaper={cycleWallpaper}
        onLock={() => { locked = true; }}
        onForceQuit={() => { forceQuitOpen = true; }}
        onSignOut={() => void handleSignOut()}
        onLaunchpad={() => { launchpadOpen = !launchpadOpen; missionOpen = false; }}
        onMissionControl={() => { missionOpen = !missionOpen; launchpadOpen = false; }}
        onMinimizeFocused={() => { if (layout.focused) winStore.minimizeWindow(layout.focused); }}
        onMaximizeFocused={() => { if (layout.focused) winStore.toggleMaximize(layout.focused); }}
        onCloseFocused={() => { if (layout.focused) closeWindowSafely(layout.focused); }}
        onFocusWindow={(id) => winStore.restoreWindow(id)}
        onCascade={() => winStore.cascadeWindows(desktopBounds)}
        onTile={() => winStore.tileWindows(desktopBounds)}
        onMinimizeAll={() => winStore.minimizeAll()}
      />
    {:else if resolvedChrome === "macos"}
      <div class="menubar-reserve" aria-hidden="true"></div>
    {/if}

    <main
      id="main-content"
      tabindex="-1"
      data-shell={resolvedChrome}
      class="os-desktop-stage"
      data-side-dock={sideDockWidth ? shellPrefs.dockPosition : undefined}
      style:--side-dock-width={sideDockWidth ? `${sideDockWidth}px` : undefined}
      bind:clientWidth={stageWidth}
      bind:clientHeight={stageHeight}
      class:signed-out-stage={activeSession === null}
    >
      <div class:desktop-backdrop-layer={activeSession !== null} class:lock-center-shell={activeSession === null}>
        <div class:desktop-top-widgets={activeSession !== null}>
          {@render monitorSnippet()}
        </div>
        {#if activeSession?.authenticated}
          {#if chromeView.loaded.desktopIcons}
            {@const DesktopIcons = chromeView.loaded.desktopIcons}
            <DesktopIcons role={activeSession.role} chrome={resolvedChrome} onOpenApp={openApp} onContextMenu={openIconContextMenu} />
          {/if}
          <!-- The editable desktop widget stack lives on the wallpaper layer, behind
               windows. It is not part of widgetsSnippet because that one is the shell
               slot for iOS/Android/Dashboard, which pass it down themselves. -->
          <div class="desktop-widget-layer">
            {@render widgetStack()}
          </div>
        {/if}
      </div>
      {#if activeSession?.authenticated}
        {@render windowsSnippet(isDesktopFloating)}
      {/if}
    </main>

    {#if resolvedChrome === "macos" && activeSession?.authenticated && chromeView.loaded.macosDock}
      {@const MacosDock = chromeView.loaded.macosDock}
      <MacosDock
        dockApps={pinnedDockApps}
        {openAppSet}
        {openWindows}
        {minimizedWindows}
        dockPosition={shellPrefs.dockPosition}
        dockVisibility={shellPrefs.dockVisibility}
        dockGrouped={shellPrefs.dockGrouped}
        dockSize={shellPrefs.dockSize}
        dockMagnify={shellPrefs.dockMagnify}
        onOpenApp={openApp}
        onFocusOrOpenApp={focusOrOpenApp}
        onFocusWindow={(id) => winStore.restoreWindow(id)}
        onCloseWindow={closeWindowSafely}
        onLaunchpad={() => { launchpadOpen = !launchpadOpen; missionOpen = false; }}
        onMissionControl={() => { missionOpen = !missionOpen; launchpadOpen = false; }}
        onRestoreWindow={(id) => winStore.restoreWindow(id)}
        onAppContextMenu={openDockAppContextMenu}
      />
    {:else if resolvedChrome === "windows" && chromeView.loaded.windowsTaskbar}
      {@const WindowsTaskbar = chromeView.loaded.windowsTaskbar}
      <WindowsTaskbar
        authenticated={Boolean(activeSession?.authenticated)}
        role={activeSession?.role ?? null}
        dockApps={pinnedDockApps}
        {openWindows}
        focusedApp={focusedWin?.app ?? null}
        startOpen={startMenuOpen}
        {chromeChoice}
        {resolvedChrome}
        {signingOut}
        onToggleStart={() => { startMenuOpen = !startMenuOpen; missionOpen = false; }}
        onOpenApp={openApp}
        onToggleApp={toggleTaskbarApp}
        onCommandPalette={() => { paletteOpen = true; }}
        onMissionControl={() => { missionOpen = !missionOpen; startMenuOpen = false; }}
        onControlCenter={() => { controlOpen = true; }}
        onShortcuts={() => { shortcutsOpen = true; }}
        onChromeChange={setChrome}
        onRestoreWindow={(id) => winStore.restoreWindow(id)}
        onMinimizeAll={() => winStore.minimizeAll()}
        onSignOut={() => void handleSignOut()}
        onAppContextMenu={openDockAppContextMenu}
        notifications={historyItems}
        onDismissNotification={(id) => notifStore.dismissHistory(id)}
      />
    {/if}
  {/if}
</div>

{#if activeSession?.authenticated && !locked}
  {#if allowDesktopCommands}
    {#await import("./AppSwitcher.svelte") then { default: AppSwitcher }}
      <AppSwitcher windows={openWindows} focused={layout.focused} chrome={resolvedChrome}
        open={panel === "switcher"} onOpen={() => openPanel("switcher")}
        onSelect={(id) => winStore.restoreWindow(id)} onClose={() => { panel = null; }} />
    {:catch}
      {#if panel === "switcher"}{@render panelUnavailable()}{/if}
    {/await}
    {#if hotCorners && resolvedChrome === "macos" && !panel}
      {#await import("./HotCorners.svelte") then { default: HotCorners }}
        <HotCorners top={bannerHeight} onTrigger={handleCorner} />
      {:catch}
        {@render panelUnavailable()}
      {/await}
    {/if}
  {/if}
  {#if panel === "notifications"}
    {#await import("./NotificationCenter.svelte") then { default: NotificationCenter }}
      <NotificationCenter store={notifStore} demo={DEMO_ACTIVE} onClose={() => { panel = null; }} />
    {:catch}
      {@render panelUnavailable()}
    {/await}
  {:else if panel === "themes"}
    {#await import("./ThemeQuickPicker.svelte") then { default: ThemeQuickPicker }}
      <ThemeQuickPicker open role={activeSession.role} onClose={() => { panel = null; }} />
    {:catch}
      {@render panelUnavailable()}
    {/await}
  {/if}
{/if}

{#snippet panelUnavailable()}
  <div role="alert" class="panel-unavailable">Shell tools could not load.
    <button type="button" onclick={() => { if (!panel) toggleCorners(); panel = null; }}>Dismiss</button>
  </div>
{/snippet}

{#if launchpadOpen && chromeView.loaded.launchpad}
  {@const LaunchpadModal = chromeView.loaded.launchpad}
  <LaunchpadModal open={launchpadOpen} {dockApps} chrome={resolvedChrome} onOpenApp={openApp} onClose={() => { launchpadOpen = false; }} />
{/if}
{#if missionOpen && chromeView.loaded.missionControl}
  {@const MissionControl = chromeView.loaded.missionControl}
  <MissionControl
    open={missionOpen}
    windows={openWindows}
    focusedWinId={layout.focused}
    chrome={resolvedChrome}
    label={resolvedChrome === "windows" ? "Task View" : "Mission Control"}
    onFocusWindow={(id) => { winStore.restoreWindow(id); missionOpen = false; }}
    onCloseWindow={closeWindowSafely}
    onMinimizeAll={() => { winStore.minimizeAll(); missionOpen = false; }}
    onTileWindows={() => { winStore.tileWindows(desktopBounds); missionOpen = false; }}
    onClose={() => { missionOpen = false; }}
  />
{/if}
{#if startMenuOpen && chromeView.loaded.windowsStartMenu}
  {@const WindowsStartMenu = chromeView.loaded.windowsStartMenu}
  <WindowsStartMenu
    open={startMenuOpen}
    {dockApps}
    role={activeSession?.role ?? null}
    authenticated={Boolean(activeSession?.authenticated)}
    {signingOut}
    onOpenApp={openApp}
    onOpenRun={() => { startMenuOpen = false; runDialogOpen = true; }}
    onLock={() => { startMenuOpen = false; locked = true; }}
    onSignOut={() => { startMenuOpen = false; void handleSignOut(); }}
    onClose={() => { startMenuOpen = false; }}
  />
{/if}
{#if runDialogOpen && chromeView.loaded.windowsRunDialog}
  {@const WindowsRunDialog = chromeView.loaded.windowsRunDialog}
  <WindowsRunDialog open={runDialogOpen} {dockApps} onOpenApp={openApp} onClose={() => { runDialogOpen = false; }} />
{/if}
<ContextMenu state={ctxState} chrome={resolvedChrome} onClose={() => ctxStore.close()} />
<LazyModals
  {paletteOpen} {controlOpen} {forceQuitOpen} {shortcutsOpen} {locked}
  {signingOut} authenticated={Boolean(activeSession?.authenticated)}
  {commands} shortcuts={SHORTCUTS} theme={themeMode} {chromeChoice} {resolvedChrome}
  role={activeSession?.role ?? null} deviceLabel={activeSession?.deviceLabel ?? null} {openWindows}
  {brightness} {nightShift} {isDark}
  onNotifications={() => openPanel("notifications")} onShowThemes={() => openPanel("themes")}
  onClosePalette={() => { paletteOpen = false; }} onCloseControl={() => { controlOpen = false; }}
  onCloseForceQuit={() => { forceQuitOpen = false; }} onCloseShortcuts={() => { shortcutsOpen = false; }}
  onThemeChange={applyTheme} onChromeChange={setChrome}
  onBrightnessChange={(v) => { brightness = v; }}
  onNightShiftChange={(v) => { nightShift = v; }}
  onLock={() => { controlOpen = false; locked = true; }} onUnlock={() => { locked = false; }}
  onOpenForceQuit={() => { controlOpen = false; forceQuitOpen = true; }}
  onForceClose={forceCloseWindow} onCloseAll={forceCloseAll} onSignOut={() => void handleSignOut()}
/>
<NotificationToast items={toasts} onDismiss={(id) => notifStore.dismiss(id)} />


<style>
  .panel-unavailable {
    position: fixed; z-index: 9900; inset: 12% auto auto 50%; transform: translateX(-50%);
    background: var(--panel); color: var(--text); padding: 12px; border: 1px solid var(--border);
    display: flex; gap: 10px; align-items: center; border-radius: 12px;
  }
</style>
