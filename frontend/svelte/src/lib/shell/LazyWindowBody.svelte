<script lang="ts">
  import type { Component } from "svelte";
  import { rememberJellykitWindow } from "../jellykit/jellykit-history";
  import LazyProgress from "./LazyProgress.svelte";
  import { hasOperatorAccess } from "./shell-registry";
  import type { Session } from "../host-api";
  import type { ChromeChoice, ChromeProfile } from "./chrome-profile";
  import type { MobileNavSpec } from "./shell-design";
  import type { ShellPrefs } from "./shell-prefs-store";
  import type { WallpaperId } from "./wallpaper-store";
  import type { ShellLayoutState, WindowState } from "./window-store";
  import { extractPathPayload } from "./window-store";
  import { readIntegrationsDeepLink } from "../integrations/integrations-deep-link";

  let {
    win, session, layout, chromeChoice, resolvedChrome, viewportWidth,
    shellPrefs, wallpaper,
    onFilesPathChange, onThemeChange, onAccentChange, onChromeChange, onShellPrefsChange, onWallpaperChange,
    onEditorDirtyChange, onOpenManagedApps, onOpenApp, onOpenCategoryWindow, demo, onOpenInEditor, onOpenInMediaViewer, onMobileNavChange,
  }: {
    win: WindowState;
    session: Session;
    layout: ShellLayoutState;
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    viewportWidth: number;
    shellPrefs?: ShellPrefs;
    wallpaper?: WallpaperId;
    onFilesPathChange: (winId: string, path: string) => void;
    onThemeChange: (theme: string) => void;
    onAccentChange?: (accent: string) => void;
    onChromeChange: (c: ChromeChoice) => void;
    onShellPrefsChange?: (prefs: ShellPrefs) => void;
    onWallpaperChange?: (w: WallpaperId) => void;
    onEditorDirtyChange: (winId: string, dirty: boolean) => void;
    onOpenManagedApps: () => void;
    onOpenApp: (id: string) => boolean;
    onOpenCategoryWindow?: (view: { id: string; title: string; appId: string }) => void;
    demo: boolean;
    onOpenInEditor: (path: string) => void;
    onOpenInMediaViewer?: (path: string) => void;
    onMobileNavChange?: (winId: string, nav: MobileNavSpec | null) => void;
  } = $props();

  $effect(() => {
    if (win.app === "jellykit" && layout.focused === win.id) rememberJellykitWindow(win.id, win.payload);
  });

  type AnySliceComponent = Component<Record<string, unknown>>;
  type Loader = () => Promise<{ default: unknown }>;

  const LOADERS: Record<string, Loader> = {
    assistant: () => import("../assistant/AssistantApp.svelte"),
    files: () => import("../files/FilesManager.svelte"),
    processes: () => import("../monitor/ProcessesList.svelte"),
    services: () => import("../monitor/ServicesList.svelte"),
    packages: () => import("../managed-apps/PackagesView.svelte"),
    apps: () => import("../managed-apps/ManagedAppsView.svelte"),
    settings: () => import("../settings/SettingsApp.svelte"),
    "shell-settings": () => import("./ShellSettingsApp.svelte"),
    terminal: () => import("../terminal/TerminalApp.svelte"),
    devices: () => import("../DevicesPanel.svelte"),
    editor: () => import("../editor/CodeEditorApp.svelte"),
    docs: () => import("../docs/DocsApp.svelte"),
    workflows: () => import("../workflows/WorkflowsApp.svelte"),
    explorer: () => import("../resource-explorer/ResourceExplorerApp.svelte"),
    "task-scheduler": () => import("../workflows/TaskSchedulerApp.svelte"),
    "task-manager": () => import("../workflows/TaskManagerApp.svelte"),
    integrations: () => import("../integrations/IntegrationsView.svelte"),
    channels: () => import("../integrations/ChannelsView.svelte"),
    organization: () => import("../organization/OrganizationApp.svelte"),
    memory: () => import("../memory-graph/MemoryGraphApp.svelte"),
    store: () => import("../catalog/AppStoreView.svelte"),
    extensions: () => import("../catalog/ExtensionsView.svelte"),
    infra: () => import("../infra/InfrastructureView.svelte"),
    clipboard: () => import("./ClipboardPanel.svelte"),
    inspector: () => import("./InspectorPanel.svelte"),
    "agent-vault": () => import("../agent-vault/AgentVaultApp.svelte"),
    "agent-group": () => import("../agent-group/AgentGroupApp.svelte"),
    media: () => import("../media/MediaViewerApp.svelte"),
    pickers: () => import("../media/PickersApp.svelte"),
    "create-app": () => import("../create-app/CreateAppView.svelte"),
    camoufox: () => import("../runtime-apps/CamoufoxApp.svelte"),
    "bot-desktops": () => import("../runtime-apps/BotDesktopsApp.svelte"),
    n8n: () => import("../runtime-apps/N8nApp.svelte"),
    t3: () => import("../runtime-apps/T3Workspace.svelte"),
    "image-editor": () => import("../creative/ImageEditorApp.svelte"),
    "media-studio": () => import("../creative/MediaStudioApp.svelte"),
    "reel-editor": () => import("../creative/ReelEditorApp.svelte"),
    jellykit: () => import("../jellykit/JellykitCategoryApp.svelte"),
    "jellykit-pdf": () => import("../jellykit/JellykitCategoryApp.svelte"),
    "jellykit-images": () => import("../jellykit/JellykitCategoryApp.svelte"),
    "jellykit-video": () => import("../jellykit/JellykitCategoryApp.svelte"),
    "jellykit-audio": () => import("../jellykit/JellykitCategoryApp.svelte"),
    "jellykit-developer": () => import("../jellykit/JellykitCategoryApp.svelte"),
  };

  const cache = new Map<string, Promise<AnySliceComponent>>();
  const ROLE_PROPS = new Set(["organization", "task-manager", "task-scheduler", "integrations", "channels", "extensions", "infra", "camoufox", "bot-desktops"]);

  function getSlice(app: string): Promise<AnySliceComponent> | null {
    const loader = LOADERS[app];
    if (!loader) return null;
    let pending = cache.get(app);
    if (!pending) {
      pending = loader().then((mod) => mod.default as AnySliceComponent);
      cache.set(app, pending);
    }
    return pending;
  }

  function sliceProps(): Record<string, unknown> {
    if (win.app === "files") {
      return {
        winId: win.id,
        initialPath: typeof win.payload === "string" ? win.payload : "~",
        resolvedChrome,
        onPathChange: (path: string) => onFilesPathChange(win.id, path),
        onDirtyChange: (dirty: boolean) => onEditorDirtyChange(win.id, dirty),
        onOpenInMediaViewer,
        onMobileNavChange: (nav: MobileNavSpec | null) => onMobileNavChange?.(win.id, nav),
      };
    }
    if (win.app === "editor") {
      return {
        winId: win.id,
        initialPath: typeof win.payload === "string" ? win.payload : undefined,
        onDirtyChange: (dirty: boolean) => onEditorDirtyChange(win.id, dirty),
      };
    }
    if (win.app === "workflows") return { onDirtyChange: (dirty: boolean) => onEditorDirtyChange(win.id, dirty) };
    if (win.app === "media") return { initialPath: extractPathPayload(win.payload) ?? undefined };
    if (win.app === "image-editor") {
      return { initialPath: extractPathPayload(win.payload) ?? undefined, onDirtyChange: (dirty: boolean) => onEditorDirtyChange(win.id, dirty) };
    }
    if (win.app === "settings") {
      return {
        winId: win.id,
        role: session.role,
        deviceLabel: session.deviceLabel,
        resolvedChrome,
        shellPrefs,
        wallpaper,
        onShellPrefsChange,
        onWallpaperChange,
        onThemeChange,
        onAccentChange,
        onMobileNavChange: (nav: MobileNavSpec | null) => onMobileNavChange?.(win.id, nav),
      };
    }
    if (win.app === "shell-settings") {
      return {
        role: session.role,
        chromeChoice,
        shellPrefs,
        wallpaper,
        onChromeChange,
        onShellPrefsChange,
        onWallpaperChange,
        onThemeChange,
      };
    }
    if (win.app === "n8n") return { onOpenManagedApps };
    if (win.app === "devices") return { currentDeviceId: session.deviceId };
    if (win.app === "store") return { role: session.role, winId: win.id, resolvedChrome, onOpenApp, demo };
    if (win.app === "memory") return { role: session.role, onOpenFile: onOpenInEditor };
    if (win.app === "inspector") return { layout, resolvedChrome, viewportWidth, role: session.role };
    if (win.app === "integrations") {
      return {
        role: session.role,
        winId: win.id,
        deepLink: readIntegrationsDeepLink(win.payload),
        onMobileNavChange: (nav: MobileNavSpec | null) => onMobileNavChange?.(win.id, nav),
      };
    }
    if (win.app === "docs" || win.app === "clipboard") return { winId: win.id };
    if (win.app === "jellykit" || win.app.startsWith("jellykit-")) {
      return {
        winId: win.id,
        appId: win.app,
        initialCategory: win.payload,
        // WorkspaceRoot supplies its generic setWindowPayload callback under this legacy prop.
        onCategoryPathChange: (path: string) => onFilesPathChange(win.id, path),
        onOpenCategoryWindow,
      };
    }
    if (["assistant", "agent-group", "create-app", "agent-vault"].includes(win.app))
      return { role: session.role, winId: win.id };
    if (ROLE_PROPS.has(win.app)) return { role: session.role };
    return {};
  }

  function retrySlice() {
    cache.delete(win.app);
    promise = getSlice(win.app);
  }

  let promise = $derived(
    (["devices", "terminal", "explorer"].includes(win.app) && session.role !== "owner")
    || (["t3", "task-scheduler"].includes(win.app) && !hasOperatorAccess(session.role)) ? null : getSlice(win.app),
  );
</script>

{#if promise}
  {#await promise}
    {#if resolvedChrome === "macos" || resolvedChrome === "windows"}
      <LazyProgress name={win.title} />
    {:else}
      <p class="slice-loading" role="status">Loading {win.title}...</p>
    {/if}
  {:then SliceComponent}
    <SliceComponent {...sliceProps()} />
  {:catch}
    <LazyProgress name={win.title} retry={retrySlice} />
  {/await}
{:else}
  <p class="feedback pending">This app is unavailable for your current role.</p>
{/if}

<style>
  .slice-loading { margin: 0; color: var(--muted); font-size: 0.875rem; }
</style>
