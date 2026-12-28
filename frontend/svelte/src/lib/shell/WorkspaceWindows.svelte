<script lang="ts">
  import type { ComponentProps } from "svelte";
  import WindowFrame from "./WindowFrame.svelte";
  import LazyWindowBody from "./LazyWindowBody.svelte";
  import WindowsSnapAssist from "./WindowsSnapAssist.svelte";
  import { assistCandidates, remainderZone } from "./snap-assist";
  import type { ChromeChoice, ChromeProfile } from "./chrome-profile";
  import type { ShellPrefs } from "./shell-prefs-store";
  import type { WallpaperId } from "./wallpaper-store";
  import {
    computeSnapRect,
    type createWindowStore,
    type DesktopBounds,
    type ShellLayoutState,
    type SnapZone,
  } from "./window-store";
  import type { Session } from "../host-api";

  type Body = ComponentProps<typeof LazyWindowBody>;
  type Frame = ComponentProps<typeof WindowFrame>;

  let {
    floating,
    layout,
    locked,
    isMobileShell,
    edgeToEdgeApps,
    resolvedChrome,
    chromeChoice,
    desktopBounds,
    store,
    snapAssist = $bindable(),
    session,
    viewportWidth,
    shellPrefs,
    wallpaper,
    demo,
    onCloseWindow,
    onWindowContextMenu,
    onThemeChange,
    onAccentChange,
    onChromeChange,
    onShellPrefsChange,
    onWallpaperChange,
    onEditorDirtyChange,
    onOpenDockApp,
    openApp,
    onMobileNavChange,
  }: {
    floating: boolean;
    layout: ShellLayoutState;
    locked: boolean;
    isMobileShell: boolean;
    edgeToEdgeApps: readonly string[];
    resolvedChrome: ChromeProfile;
    chromeChoice: ChromeChoice;
    desktopBounds: DesktopBounds;
    store: ReturnType<typeof createWindowStore>;
    snapAssist: { id: string; zone: SnapZone } | null;
    session: Session | null;
    viewportWidth: number;
    shellPrefs: ShellPrefs;
    wallpaper: WallpaperId;
    demo: boolean;
    onCloseWindow: Frame["onClose"];
    onWindowContextMenu: Frame["onContextMenu"];
    onThemeChange: Body["onThemeChange"];
    onAccentChange: Body["onAccentChange"];
    onChromeChange: Body["onChromeChange"];
    onShellPrefsChange: Body["onShellPrefsChange"];
    onWallpaperChange: Body["onWallpaperChange"];
    onEditorDirtyChange: Body["onEditorDirtyChange"];
    onOpenDockApp: Body["onOpenApp"];
    openApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onMobileNavChange: Body["onMobileNavChange"];
  } = $props();
</script>

{#if session?.authenticated && layout.order.length > 0}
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
          edgeToEdge={edgeToEdgeApps.includes(win.app)}
          chrome={resolvedChrome}
          {desktopBounds}
          onFocus={(w) => store.focusWindow(w)}
          onMinimize={(w) => store.minimizeWindow(w)}
          onMaximize={(w) => store.toggleMaximize(w)}
          onClose={onCloseWindow}
          onMove={(w, x, y) => store.moveWindow(w, x, y)}
          onResize={(w, width, height) => store.resizeWindow(w, width, height)}
          onSnap={(w, zone: SnapZone) => {
            store.snapWindow(w, zone, desktopBounds);
            const next = remainderZone(zone);
            snapAssist = resolvedChrome === "windows" && next ? { id: w, zone } : null;
          }}
          onTogglePin={(w) => store.togglePin(w)}
          onContextMenu={onWindowContextMenu}
        >
          <LazyWindowBody
            {win}
            {session}
            {layout}
            {chromeChoice}
            {resolvedChrome}
            {viewportWidth}
            {shellPrefs}
            {wallpaper}
            onFilesPathChange={(winId, p) => store.setWindowPayload(winId, p)}
            {onThemeChange}
            {onAccentChange}
            {onChromeChange}
            {onShellPrefsChange}
            {onWallpaperChange}
            {onEditorDirtyChange}
            onOpenManagedApps={() => openApp("apps", "Managed Apps")}
            {demo}
            onOpenApp={onOpenDockApp}
            onOpenCategoryWindow={(view) => {
              if (view.appId !== "jellykit") {
                openApp(view.appId, view.title);
                return;
              }
              openApp("jellykit", `Jellykit: ${view.title}`, view.id, true);
            }}
            onOpenInEditor={(p) => openApp("editor", "Code Editor", p, true)}
            onOpenInMediaViewer={(p) => openApp("media", "Media Viewer", p)}
            {onMobileNavChange}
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
          onPick={(id) => { store.snapWindow(id, nextZone, desktopBounds); snapAssist = null; }}
          onDismiss={() => { snapAssist = null; }}
        />
      {/if}
    {/if}
  </div>
{/if}
