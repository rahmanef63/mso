<script lang="ts">
  import { onDestroy, onMount, type Snippet } from "svelte";
  import MobileAppBar from "./MobileAppBar.svelte";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  // iPhone Files overrides. This is a static import, so the stylesheet ships with the
  // shell bundle and is present for every chrome. That is safe because every rule in
  // files-ios.css is scoped under
  // `.ios-shell .files-shell.is-ios-files[data-files-variant="ios-files"]`,
  // and `.ios-shell` is rendered only by this component.
  import "../files/files-ios.css";
  import type { MobileNavSpec } from "./shell-design.ts";
  import type { ChromeChoice, ChromeProfile } from "./chrome-profile.ts";
  import type { DockAppDef } from "./shell-registry.ts";
  import type { WindowState } from "./window-store.ts";
  import { cycleWindowId, type GestureAction } from "./ios-gestures.ts";
  import { createIosGestureSurface } from "./ios-gesture-surface.svelte.ts";
  import IosStatusBar from "./IosStatusBar.svelte";
  import IosDock from "./IosDock.svelte";
  import IosHomeIndicator from "./IosHomeIndicator.svelte";
  import IosAppLibrary from "./IosAppLibrary.svelte";

  let {
    authenticated = false,
    role = null,
    focusedTitle = "Home",
    focusedWinId = null,
    mobileNav = null,
    chromeChoice,
    resolvedChrome,
    dockApps,
    openWindows = [],
    clockNow,
    signingOut = false,
    wallpaperUrl = "/wallpapers/ios.webp",
    viewportWidth,
    isPadPreview = false,
    isPhone = false,
    onOpenApp,
    onRestoreWindow,
    onMinimizeWindow,
    onMinimizeAll,
    onCloseWindow,
    onFocusWindow,
    onOpenPalette,
    onOpenControl,
    onOpenShortcuts,
    onOpenAppSwitcher,
    onChromeChange,
    onSignOut,
    monitorSlot,
    windowsSlot,
    widgetsSlot,
  }: {
    authenticated?: boolean;
    role?: string | null;
    focusedTitle?: string;
    focusedWinId?: string | null;
    mobileNav?: MobileNavSpec | null;
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    dockApps: readonly DockAppDef[];
    openWindows?: readonly WindowState[];
    clockNow?: Date;
    signingOut?: boolean;
    wallpaperUrl?: string | null;
    viewportWidth?: number;
    isPadPreview?: boolean;
    isPhone?: boolean;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onRestoreWindow?: (id: string) => void;
    onMinimizeWindow?: (id: string) => void;
    onMinimizeAll?: () => void;
    onCloseWindow?: (id: string) => void;
    onFocusWindow?: (id: string) => void;
    onOpenPalette: () => void;
    onOpenControl: () => void;
    onOpenShortcuts: () => void;
    onOpenAppSwitcher?: () => void;
    onChromeChange: (choice: ChromeChoice) => void;
    onSignOut: () => void;
    monitorSlot: Snippet;
    windowsSlot?: Snippet;
    widgetsSlot?: Snippet;
  } = $props();

  let internalNow = $state(new Date());
  let measuredWidth = $state(typeof window !== "undefined" ? window.innerWidth : 390);
  let pageScrollY = $state(0);
  let mainScrollTop = $state(0);
  let sheetWindowsEl: HTMLDivElement | null = $state(null);
  let localHome = $state(false);
  let libraryOpen = $state(false);
  let libraryQuery = $state("");

  let padPaneRole = $derived((role ?? null) as "viewer" | "operator" | "owner" | null);

  type SlicePane = import("svelte").Component<Record<string, unknown>>;
  let paneCache = new Map<string, Promise<SlicePane>>();
  // Two separate loaders on purpose. A ternary of two dynamic imports makes Vite emit
  // one shared __vite__mapDeps array for both branches, so the iPad Settings pane
  // received FilesManager's CSS and SettingsApp.css was never injected.
  const settingsPaneLoader = () =>
    import("../settings/SettingsApp.svelte").then((mod) => mod.default as unknown as SlicePane);
  const filesPaneLoader = () =>
    import("../files/FilesManager.svelte").then((mod) => mod.default as unknown as SlicePane);
  function loadPane(id: "settings" | "files"): Promise<SlicePane> {
    let pending = paneCache.get(id);
    if (!pending) {
      pending = id === "settings" ? settingsPaneLoader() : filesPaneLoader();
      paneCache.set(id, pending);
    }
    return pending;
  }

  let activeNow = $derived(clockNow ?? internalNow);
  let effectiveWidth = $derived(viewportWidth ?? measuredWidth);
  let isFramed = $derived(!isPhone && effectiveWidth >= 500);
  let isPadMode = $derived(isFramed && Boolean(isPadPreview));
  let isPhoneBezel = $derived(isFramed && !isPadMode);
  let navScrolled = $derived(mainScrollTop > 10 || pageScrollY > 10);
  let padSplit = $derived(isPadMode && authenticated);
  let settingsPane = $derived(padSplit ? loadPane("settings") : null);
  let filesPane = $derived(padSplit ? loadPane("files") : null);

  function trackMainScroll(event: Event) {
    mainScrollTop = (event.currentTarget as HTMLElement).scrollTop;
  }


  let activeWindows = $derived(openWindows.filter((win) => !win.minimized));
  let minimizedWindows = $derived(openWindows.filter((win) => win.minimized));
  let openAppSet = $derived(new Set(openWindows.map((win) => win.app)));
  let showingWindows = $derived(authenticated && activeWindows.length > 0 && !localHome);

  let pinnedDockApps = $derived.by(() => {
    const byApp = new Map(dockApps.map((item) => [item.app, item]));
    const picked: DockAppDef[] = [];
    const seen = new Set<string>();
    const addIfPresent = (id: string) => {
      const found = byApp.get(id);
      if (found && !seen.has(found.app)) {
        seen.add(found.app);
        picked.push(found);
      }
    };
    addIfPresent("assistant");
    addIfPresent("files");
    if (byApp.has("terminal")) {
      addIfPresent("terminal");
    } else {
      addIfPresent("editor");
    }
    addIfPresent("settings");
    for (const item of dockApps) {
      if (picked.length >= 4) break;
      if (!seen.has(item.app)) {
        seen.add(item.app);
        picked.push(item);
      }
    }
    return picked;
  });

  // Springboard shows one primary page of apps; everything else lives in the App Library.
  // Exactly 7 apps so the page is two 4-column rows with the App Library tile.
  const PRIMARY_APP_IDS: readonly string[] = [
    "assistant",
    "files",
    "editor",
    "workflows",
    "processes",
    "services",
    "settings",
  ];

  let primaryApps = $derived.by(() => {
    const byApp = new Map(dockApps.map((item) => [item.app, item]));
    const picked: DockAppDef[] = [];
    const seen = new Set<string>();
    for (const id of PRIMARY_APP_IDS) {
      const found = byApp.get(id);
      if (found && !seen.has(found.app)) {
        seen.add(found.app);
        picked.push(found);
      }
    }
    return picked;
  });

  let libraryApps = $derived.by(() => {
    const onHome = new Set(primaryApps.map((item) => item.app));
    return dockApps.filter((item) => !onHome.has(item.app));
  });

  let filteredLibrary = $derived.by(() => {
    const q = libraryQuery.trim().toLowerCase();
    if (!q) return libraryApps;
    return libraryApps.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.app.toLowerCase().includes(q),
    );
  });

  let backgroundImage = $derived(
    wallpaperUrl
      ? `url("${wallpaperUrl}"), linear-gradient(155deg, #1d4ed8 0%, #6d28d9 48%, #0f172a 100%)`
      : undefined,
  );

  $effect(() => {
    if (activeWindows.length === 0) {
      localHome = false;
    }
  });

  // MobileAppBar collapse source of truth: the active app's primary .win-body scroller.
  // The sheet itself never scrolls, so listening there left `navScrolled` false forever.
  $effect(() => {
    const host = sheetWindowsEl;
    const _win = focusedWinId;
    const _nav = mobileNav?.title;
    mainScrollTop = 0;
    if (!host) return;
    const onCaptureScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.classList.contains("win-body")) {
        mainScrollTop = target.scrollTop;
      }
    };
    host.addEventListener("scroll", onCaptureScroll, { capture: true, passive: true });
    return () => {
      host.removeEventListener("scroll", onCaptureScroll, { capture: true });
    };
  });

  onMount(() => {
    if (typeof window !== "undefined") {
      measuredWidth = window.innerWidth;
    }
    if (clockNow) return;
    const timer = setInterval(() => {
      internalNow = new Date();
    }, 30_000);
    return () => clearInterval(timer);
  });

  onDestroy(() => {
    gestures.destroy();
  });

  function launchApp(item: DockAppDef) {
    localHome = false;
    libraryOpen = false;
    onOpenApp(item.app, item.title, item.payload, item.multi);
  }

  function goHome() {
    libraryOpen = false;
    if (onMinimizeAll) {
      onMinimizeAll();
      return;
    }
    if (onMinimizeWindow && activeWindows.length > 0) {
      for (const win of activeWindows) {
        onMinimizeWindow(win.id);
      }
      return;
    }
    localHome = true;
  }

  function restoreAndShow(id: string) {
    localHome = false;
    libraryOpen = false;
    if (onRestoreWindow) {
      onRestoreWindow(id);
    } else {
      onFocusWindow?.(id);
    }
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" && libraryOpen) {
      event.preventDefault();
      libraryOpen = false;
    }
  }

  // Swipe gestures (home, app switcher, previous or next window, Control Center) live in
  // ./ios-gesture-surface.svelte.ts; the shell only decides what each finished action does.
  const gestures = createIosGestureSurface({
    onAction: runGesture,
    onHome: goHome,
    fallbackWidth: () => measuredWidth,
  });

  function runGesture(action: GestureAction) {
    if (action === "home") {
      goHome();
      return;
    }
    if (action === "app-switcher") {
      if (onOpenAppSwitcher) onOpenAppSwitcher();
      else goHome();
      return;
    }
    if (action === "control-center") {
      libraryOpen = false;
      onOpenControl();
      return;
    }
    const order = activeWindows.map((win) => win.id);
    const next = cycleWindowId(order, focusedWinId, action);
    if (next) restoreAndShow(next);
  }
</script>

<svelte:window bind:innerWidth={measuredWidth} onkeydown={handleWindowKeydown} onscroll={() => { pageScrollY = window.scrollY; }} />

<div
  class="ios-shell"
  class:signed-out={!authenticated}
  class:is-framed={isFramed}
  class:is-phone-bezel={isPhoneBezel}
  class:is-pad-mode={isPadMode}
  class:is-app-open={showingWindows}
  style:background-image={backgroundImage}
  data-shell-view={showingWindows ? "sheet" : "home"}
  data-device-form={isPadMode ? "ipad" : isPhoneBezel ? "iphone-bezel" : "iphone-fluid"}
>
  <div
    class="ios-device-screen"
    class:is-framed={isFramed}
    class:is-phone-bezel={isPhoneBezel}
    class:is-pad-mode={isPadMode}
    class:is-app-open={showingWindows}
  >
    <IosStatusBar
      {authenticated}
      {isFramed}
      {isPadMode}
      {isPhoneBezel}
      {showingWindows}
      {navScrolled}
      onPhoto={Boolean(wallpaperUrl)}
      {activeNow}
      {chromeChoice}
      {resolvedChrome}
      {signingOut}
      {onChromeChange}
      {onOpenControl}
      {onSignOut}
      onPullStart={(event) => gestures.begin(event, { vertical: true, horizontal: false, topEdge: true })}
      onPullMove={gestures.move}
      onPullEnd={gestures.end}
      onPullCancel={gestures.cancel}
    />

    {#if padSplit}
      <MobileAppBar
        variant="ios"
        appTitle="Settings and Files"
        {mobileNav}
        isPad
        padFloating
        onBackHome={goHome}
        onOpenAi={() => onOpenApp("assistant", "Alfa Assistant")}
      />
    {/if}

    <main
      id="main-content"
      tabindex="-1"
      data-shell={resolvedChrome}
      class="ios-main"
      class:is-app-open={showingWindows}
      onscroll={trackMainScroll}
    >
      <div class="ios-home-stage" class:is-pad-split={padSplit} hidden={showingWindows}>
        {#if padSplit}
          <div class="ios-pad-split" data-ios-split="settings-files">
            <section class="ios-pad-pane is-settings" aria-label="Settings split pane">
              {#await settingsPane then Pane}
                <Pane role={padPaneRole} resolvedChrome="macos" />
              {:catch}
                <p class="ios-pad-fallback">Settings pane unavailable.</p>
              {/await}
            </section>
            <section class="ios-pad-pane is-files" aria-label="Files split pane">
              {#await filesPane then Pane}
                <Pane initialPath="~" resolvedChrome="macos" />
              {:catch}
                <p class="ios-pad-fallback">Files pane unavailable.</p>
              {/await}
            </section>
          </div>
        {:else}
          <div class="ios-widget-surface" class:ios-login-wrap={!authenticated}>
            {@render monitorSlot()}
          </div>
        {/if}

        {#if authenticated && !padSplit}
          <section class="ios-grid-section" aria-label="Home screen apps">
            <div class="ios-app-grid" class:is-pad={isPadMode}>
              {#each primaryApps as item (item.app)}
                <button
                  type="button"
                  class="ios-app-tile"
                  aria-label={item.label}
                  title={item.title}
                  onclick={() => launchApp(item)}
                >
                  <span class="ios-squircle">
                    <AppSquircleIcon app={item.app} chrome="ios" />
                  </span>
                  <span class="ios-app-label">{item.title}</span>
                  {#if openAppSet.has(item.app)}
                    <span class="ios-app-dot" aria-hidden="true"></span>
                  {/if}
                </button>
              {/each}

              {#if libraryApps.length > 0}
                <button
                  type="button"
                  class="ios-app-tile ios-library-tile-entry"
                  aria-label={`App Library, ${libraryApps.length} more apps`}
                  aria-expanded={libraryOpen}
                  aria-controls="ios-app-library"
                  title="App Library"
                  onclick={() => { libraryOpen = true; }}
                >
                  <span class="ios-squircle ios-library-entry-glyph" aria-hidden="true">
                    <span class="ios-dots-grid">
                      <span></span><span></span><span></span><span></span>
                    </span>
                  </span>
                  <span class="ios-app-label">App Library</span>
                </button>
              {/if}
            </div>
          </section>

          <div class="ios-home-pills">
            <button type="button" class="ios-glass-pill" onclick={onOpenPalette}>
              <svg class="ios-pill-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <circle cx="8.75" cy="8.75" r="5.5" stroke="currentColor" stroke-width="1.8" />
                <path d="M13 13L17 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
              </svg>
              <span>Search</span>
            </button>
            {#each minimizedWindows as win (win.id)}
              <button
                type="button"
                class="ios-glass-pill ios-min-pill"
                onclick={() => restoreAndShow(win.id)}
              >
                <span>{win.title}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>

      {#if showingWindows}
        <div
          class="ios-sheet-stage"
          role="group"
          aria-label="Open app windows"
          data-open-windows={activeWindows.length}
          onpointerdown={(event) => gestures.begin(event, { vertical: false, horizontal: true })}
          onpointermove={gestures.move}
          onpointerup={gestures.end}
          onpointercancel={gestures.cancel}
        >
          <MobileAppBar
            variant="ios"
            appTitle={focusedTitle}
            {mobileNav}
            isPad={isPadMode}
            scrolled={navScrolled}
            onBackHome={goHome}
            onOpenAi={() => onOpenApp("assistant", "Alfa Assistant")}
            onCloseApp={focusedWinId && onCloseWindow ? () => onCloseWindow(focusedWinId) : undefined}
          />

          {#if windowsSlot}
            <div class="window-area ios-sheet-windows" bind:this={sheetWindowsEl}>
              {@render windowsSlot()}
            </div>
          {/if}
        </div>
      {/if}
    </main>

    {#if authenticated && !showingWindows}
      <IosDock
        {pinnedDockApps}
        {openAppSet}
        {isPadMode}
        {isFramed}
        {libraryOpen}
        {launchApp}
        onToggleLibrary={() => { libraryOpen = !libraryOpen; }}
      >
        {@render homeIndicator(false)}
      </IosDock>
    {:else if authenticated && showingWindows}
      <div class="ios-sheet-footer" class:is-fluid={!isFramed}>
        {@render homeIndicator(true)}
      </div>
    {/if}

    {#if libraryOpen && authenticated}
      <IosAppLibrary
        total={libraryApps.length}
        {filteredLibrary}
        {isFramed}
        {isPadMode}
        bind:libraryQuery
        {launchApp}
        onClose={() => { libraryOpen = false; }}
        onOpenShortcuts={() => { libraryOpen = false; onOpenShortcuts(); }}
        onKeydown={handleWindowKeydown}
        {widgetsSlot}
      />
    {/if}
  </div>
</div>


{#snippet homeIndicator(sheet: boolean)}
  <IosHomeIndicator
    {sheet}
    isPad={isPadMode}
    dragging={gestures.dragging}
    onHome={gestures.homeClick}
    onPointerStart={(event) => gestures.begin(event, { vertical: true, horizontal: true, pill: true })}
    onPointerMove={gestures.move}
    onPointerEnd={gestures.end}
    onPointerCancel={gestures.cancel}
  />
{/snippet}

<style>
  .ios-shell {
    position: relative;
    /* Viewport lock for both states (Home Screen and open app). The document never scrolls;
       only inner chrome and feature scrollers do. */
    height: var(--mso-visual-vh, 100dvh);
    max-height: var(--mso-visual-vh, 100dvh);
    min-height: 0;
    width: 100%;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 0;
    background-size: cover;
    background-position: center;
    background-attachment: fixed;
    --ios-widget-bg: var(--glass-bg, rgba(252, 252, 254, 0.78));
    --ios-dock-surface: var(--glass-bg, rgba(252, 252, 254, 0.34));
    --ios-dock-stroke: var(--glass-stroke, rgba(255, 255, 255, 0.45));
    --ios-dock-hi: var(--glass-hi, rgba(255, 255, 255, 0.72));
    --ios-dock-shadow: var(--glass-shadow, rgba(0, 0, 0, 0.28));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .ios-shell {
      --ios-widget-bg: var(--glass-bg, rgba(36, 36, 44, 0.74));
      --ios-dock-surface: var(--glass-bg, rgba(44, 44, 50, 0.55));
      --ios-dock-stroke: var(--glass-stroke, rgba(255, 255, 255, 0.16));
      --ios-dock-hi: var(--glass-hi, rgba(255, 255, 255, 0.24));
      --ios-dock-shadow: var(--glass-shadow, rgba(0, 0, 0, 0.55));
    }
  }

  :global(:root[data-theme="dark"]) .ios-shell {
    --ios-widget-bg: var(--glass-bg, rgba(36, 36, 44, 0.74));
    --ios-dock-surface: var(--glass-bg, rgba(44, 44, 50, 0.55));
    --ios-dock-stroke: var(--glass-stroke, rgba(255, 255, 255, 0.16));
    --ios-dock-hi: var(--glass-hi, rgba(255, 255, 255, 0.24));
    --ios-dock-shadow: var(--glass-shadow, rgba(0, 0, 0, 0.55));
  }

  /* Desktop hardware bezel framing (iPhone 402x844 or iPad 1024x768) */
  .ios-shell.is-framed {
    height: 100dvh;
    align-items: center;
    justify-content: center;
    padding: 23px 16px;
    overflow: hidden;
  }

  .ios-shell.is-pad-mode {
    padding: 23px 24px;
  }

  .ios-device-screen {
    position: relative;
    width: 100%;
    max-width: 100%;
    height: 100%;
    max-height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: transparent;
    transition: background-color 200ms ease;
  }

  .ios-device-screen.is-phone-bezel {
    width: min(402px, calc(100% - 24px));
    height: min(844px, calc(100dvh - 46px));
    min-height: 0;
    border-radius: 52px;
    overflow: hidden;
    box-shadow: 0 0 0 11px #0a0a0c, 0 40px 90px rgba(0, 0, 0, 0.6);
  }

  .ios-device-screen.is-pad-mode {
    width: min(1024px, calc(100% - 48px));
    height: min(768px, calc(100dvh - 46px));
    min-height: 0;
    border-radius: 30px;
    overflow: hidden;
    box-shadow: 0 0 0 13px #0a0a0c, 0 40px 90px rgba(0, 0, 0, 0.6);
  }

  .ios-device-screen.is-app-open {
    background: var(--grouped, var(--bg, var(--panel-solid)));
    color: var(--label, var(--text));
  }

  /* Main Springboard & App Sheet Container */
  .ios-main {
    position: relative;
    flex: 1 1 auto;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-x: clip;
    /* Bounded flex column between the status bar and the dock: never a document scroller. */
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
  }

  .ios-device-screen.is-framed .ios-main {
    overflow-y: auto;
    scrollbar-width: thin;
  }

  /* D1: an open app owns the viewport. Without an explicit height the shell grows to
     its content, so the document becomes the scroller and the sheet's own bounded
     scroller never engages. Bound height and clear min-height down the chain
     (.ios-shell -> .ios-device-screen -> .ios-main) so .ios-sheet-windows scrolls. */
  .ios-shell.is-app-open {
    height: var(--mso-visual-vh, 100dvh);
    min-height: 0;
    max-height: var(--mso-visual-vh, 100dvh);
    overflow: hidden;
  }

  .ios-device-screen.is-app-open {
    height: 100%;
    min-height: 0;
    max-height: 100%;
    overflow: hidden;
  }

  .ios-main.is-app-open {
    flex: 1 1 auto;
    height: auto;
    min-height: 0;
    overflow: hidden;
  }

  .ios-shell.signed-out .ios-main {
    justify-content: center;
    align-items: center;
    padding: 16px;
  }

  .ios-home-stage {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    padding-top: 6px;
    padding-right: max(0px, env(safe-area-inset-right, 0px));
    padding-bottom: 8px;
    padding-left: max(0px, env(safe-area-inset-left, 0px));
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }

  /* Keep full-height rows so a short screen scrolls instead of crushing the widget. */
  .ios-home-stage:not(.is-pad-split) > :global(*) {
    flex-shrink: 0;
  }

  .ios-home-stage::-webkit-scrollbar {
    display: none;
  }

  .ios-home-stage[hidden] {
    display: none;
  }

  /* iPadOS split view: Settings (macOS sidebar) beside Files (Finder) */
  .ios-home-stage.is-pad-split {
    flex: 1 1 auto;
    min-height: 0;
    gap: 12px;
    /* 92px clears the floating toolbar, 76px clears the sticky dock */
    padding: 92px 16px 76px;
    overflow: hidden;
  }

  .ios-pad-split {
    flex: 1 1 auto;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 4fr);
    gap: 12px;
  }

  .ios-pad-pane {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    border-radius: 18px;
    background: var(--ios-widget-bg);
    border: 0.5px solid transparent;
    box-shadow:
      inset 0 0.5px 0 var(--ios-dock-hi),
      0 10px 28px var(--ios-dock-shadow);
    color: var(--label, var(--text));
  }

  .ios-pad-pane :global(.settings-root),
  .ios-pad-pane :global(.files-shell) {
    height: 100%;
    min-height: 0;
  }

  .ios-pad-fallback {
    margin: 12px;
    font-size: 0.8125rem;
    color: var(--muted);
  }

  @keyframes iosSpringIn {
    from {
      transform: scale(0.985);
    }
    to {
      transform: scale(1);
    }
  }

  /* Compact Liquid Glass Host Telemetry Widget (iOS Smart Stack style) */
  .ios-widget-surface {
    width: calc(100% - 32px);
    max-width: 100%;
    margin: 4px auto 0;
    min-width: 0;
    border-radius: 22px;
    overflow: hidden;
    background: var(--ios-widget-bg);
    border: 0.5px solid transparent;
    box-shadow:
      inset 0 0.5px 0 var(--ios-dock-hi),
      0 10px 28px var(--ios-dock-shadow);
    -webkit-backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
    backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
  }

  .ios-device-screen.is-pad-mode .ios-widget-surface {
    width: calc(100% - 88px);
  }

  .ios-widget-surface.ios-login-wrap {
    width: 100%;
    margin: 0;
    background: transparent;
    border: 0;
    box-shadow: none;
    overflow: visible;
    display: flex;
    justify-content: center;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget) {
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  /* Collapsed Smart Stack strip: one stat row, no charts or secondary chrome */
  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"]) {
    padding: 8px 12px;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="true"]) {
    padding: 12px 14px;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget h2) {
    font-size: 13px;
    font-weight: 700;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget .head-actions) {
    gap: 4px;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget .head-actions button) {
    min-height: 32px;
    padding: 2px 8px;
    font-size: 12px;
    border-radius: 999px;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .kpi-grid) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 10px;
    margin-top: 6px;
  }

  .ios-device-screen.is-pad-mode .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget .kpi-grid) {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .kpi) {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    padding: 0;
    border: 0;
    background: transparent;
    border-radius: 0;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .kpi-head) {
    display: block;
    flex: 0 1 auto;
    min-width: 0;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .kpi-value) {
    font-size: 12.5px;
    line-height: 1.25;
    margin: 0;
    text-align: end;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    overflow-wrap: normal;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .pill),
  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .chart-grid),
  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .kpi-sub),
  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .bar),
  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .device-line) {
    display: none;
  }

  .ios-widget-surface:not(.ios-login-wrap) :global(.monitor-widget[data-monitor-expanded="false"] .kpi-label) {
    font-size: 10px;
  }

  @media (max-width: 350px) {
    .ios-widget-surface {
      width: calc(100% - 16px);
      border-radius: 18px;
    }
  }

  /* Authentic Borderless Springboard Grid (zero heavy grey card box!) */
  .ios-shell .ios-grid-section,
  :global(.workspace[data-chrome="ios"][data-ios-style="modern"]) .ios-shell .ios-grid-section {
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    padding: 0;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    min-width: 0;
    max-width: 100%;
  }

  .ios-app-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px 12px;
    padding: 10px 18px 6px;
    width: 100%;
    min-width: 0;
    align-content: start;
  }

  .ios-app-grid.is-pad {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 28px 20px;
    padding: 28px 44px;
  }

  @media (max-width: 350px) {
    .ios-app-grid {
      gap: 14px 8px;
      padding: 10px 10px;
    }
  }

  .ios-app-tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 6px;
    width: 100%;
    min-width: 0;
    min-height: 0;
    padding: 2px;
    background: transparent;
    border: 0;
    border-radius: 14px;
    color: #ffffff;
    text-align: center;
  }

  .ios-app-tile:hover {
    background: transparent;
  }

  @media (hover: hover) {
    .ios-app-tile:hover .ios-squircle {
      transform: scale(1.04);
    }
  }

  .ios-app-tile:active .ios-squircle {
    transform: scale(0.91);
  }

  .ios-squircle {
    width: min(58px, 100%);
    max-width: 58px;
    aspect-ratio: 1;
    border-radius: 23%;
    overflow: hidden;
    display: grid;
    place-items: center;
    filter: drop-shadow(0 7px 13px rgba(0, 0, 0, 0.3));
    transition: transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
    flex-shrink: 0;
  }

  .ios-app-grid.is-pad .ios-squircle {
    width: min(68px, 100%);
    max-width: 68px;
  }

  .ios-app-label {
    display: block;
    width: 100%;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.25;
    color: var(--label, #1c1c1e);
    text-shadow: 0 1px 2px rgba(255, 255, 255, 0.55);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .ios-app-label {
      color: #ffffff;
      font-weight: 500;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    }
  }

  :global(:root[data-theme="dark"]) .ios-app-label {
    color: #ffffff;
    font-weight: 500;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
  }

  .ios-app-grid.is-pad .ios-app-label {
    font-size: 13.5px;
  }

  .ios-app-dot {
    width: 4px;
    height: 4px;
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(255, 255, 255, 0.9);
  }

  /* App Library entry tile closes the primary page: everything else lives in the sheet */
  .ios-library-entry-glyph {
    background: rgba(255, 255, 255, 0.24);
    border: 0.5px solid rgba(255, 255, 255, 0.34);
    -webkit-backdrop-filter: blur(12px);
    backdrop-filter: blur(12px);
  }

  .ios-library-tile-entry .ios-dots-grid span {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.92);
  }

  /* Search & App Library Floating Glass Pills */
  .ios-home-pills {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 2px 16px 6px;
    min-width: 0;
    max-width: 100%;
  }

  .ios-glass-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 44px;
    min-height: 44px;
    padding: 0 13px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--elev, #ffffff) 86%, transparent);
    border: 0.5px solid transparent;
    color: var(--label, #1c1c1e);
    font-size: 12px;
    font-weight: 600;
    -webkit-backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
    backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
    box-shadow:
      inset 0 0.5px 0 var(--ios-dock-hi),
      0 8px 20px var(--ios-dock-shadow);
    transition: transform 140ms ease, background-color 140ms ease;
    max-width: 100%;
  }

  .ios-glass-pill:active {
    transform: scale(0.95);
  }

  .ios-pill-icon {
    width: 13px;
    height: 13px;
    flex-shrink: 0;
  }

  /* Open App Sheet Stage (MobileShell.dc.html 1:1) */
  .ios-sheet-stage {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    background: var(--grouped, var(--bg, var(--panel-solid)));
    animation: iosSpringIn 280ms cubic-bezier(0.2, 0.8, 0.2, 1);
    /* Vertical scrolling stays native; only the horizontal swipe is claimed. */
    touch-action: pan-y;
  }

  .ios-sheet-windows {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  /* The window body is the feature scroller for every phone app. */
  .ios-sheet-windows :global(.window-area) {
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  .ios-sheet-windows :global(.win-frame) {
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: transparent;
  }

  .ios-sheet-windows :global(.win-body) {
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    touch-action: pan-y;
  }

  /* Dots glyph of the App Library entry tile (the dock has its own copy in IosDock). */
  .ios-dots-grid {
    display: grid;
    grid-template-columns: repeat(2, 9px);
    gap: 5px;
  }

  .ios-dots-grid span {
    width: 9px;
    height: 9px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.92);
  }

  /* Home Indicator */
  .ios-sheet-footer {
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 4px 0 max(8px, env(safe-area-inset-bottom));
    background: var(--grouped, var(--bg, var(--panel-solid)));
    flex-shrink: 0;
  }

  .ios-sheet-footer.is-fluid {
    padding: 0 0 env(safe-area-inset-bottom, 0px);
    min-height: max(16px, env(safe-area-inset-bottom, 0px));
  }

  /* Accessibility overrides: reduce-glass, high-contrast, reduced-motion. The status bar,
     dock, home indicator and App Library carry their own. */
  :global(:root[data-reduce-glass="true"]) .ios-widget-surface:not(.ios-login-wrap),
  :global(:root[data-reduce-glass="true"]) .ios-glass-pill {
    background: var(--panel-solid);
    color: var(--text);
    text-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  :global(:root[data-high-contrast="true"]) .ios-glass-pill {
    background: #0b0d14;
    color: #ffffff;
    border: 2px solid #ffffff;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  :global(:root[data-reduced-motion="true"]) .ios-home-stage,
  :global(:root[data-reduced-motion="true"]) .ios-sheet-stage,
  :global(:root[data-reduced-motion="true"]) .ios-squircle,
  :global(:root[data-reduced-motion="true"]) .ios-glass-pill {
    animation: none;
    transition: none;
  }
</style>
