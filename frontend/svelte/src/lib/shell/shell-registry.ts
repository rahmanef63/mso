import type { CommandItem } from "./command-palette.ts";
import { urlToApp, type AppSlugMap } from "./window-store.ts";
import { parseIntegrationsDeepLink } from "../integrations/integrations-deep-link.ts";

export type DockAppDef = {
  app: string;
  label: string;
  title: string;
  payload?: unknown;
  multi?: boolean;
  ownerOnly?: boolean;
  operatorOrOwner?: boolean;
};

export const APP_SLUGS: AppSlugMap = {
  assistant: "assistant", files: "files", editor: "editor", docs: "docs", workflows: "workflows",
  explorer: "explorer", "task-scheduler": "task-scheduler", "task-manager": "task-manager",
  organization: "organization", memory: "memory", store: "store", extensions: "extensions", infra: "infra",
  integrations: "integrations", channels: "channels", processes: "processes", services: "services",
  packages: "packages", apps: "apps", settings: "settings", "shell-settings": "shell-settings",
  terminal: "terminal", devices: "devices", clipboard: "clipboard", inspector: "inspector",
  "agent-vault": "agent-vault", "agent-group": "agent-group", media: "media", pickers: "pickers",
  "create-app": "create-app", camoufox: "camoufox", "bot-desktops": "bot-desktops", n8n: "n8n", t3: "t3",
  "image-editor": "image-editor", "media-studio": "media-studio", "reel-editor": "reel-editor",
  jellykit: "jellykit", "jellykit-pdf": "jellykit-pdf", "jellykit-images": "jellykit-images",
  "jellykit-video": "jellykit-video", "jellykit-audio": "jellykit-audio", "jellykit-developer": "jellykit-developer",
};

/** An app to open from the address bar; `payload` is what the app reads on open. */
export type WorkspaceDeepLink = { app: string; path?: string; payload?: unknown };

export function workspaceAppForPath(pathname: string, search = ""): WorkspaceDeepLink | null {
  // The standalone Integrations sign-in link may name an app, never an arbitrary URL or file.
  if (pathname === "/login") {
    const destinations = new URLSearchParams(search).getAll("returnTo");
    if (destinations.length !== 1) return null;
    const app = Object.keys(APP_SLUGS).find((id) => destinations[0] === `/${APP_SLUGS[id]}`);
    return app ? { app } : null;
  }
  const path = /^\/browser\/?(?:[?#].*)?$/.test(pathname) ? "/camoufox" : pathname;
  const target = urlToApp(path, APP_SLUGS);
  // `/integrations?provider=…&user=…&connection=…` (and the Google callback's `?google=`)
  // opens the window on that address. `/integrations/manager` and `/embed` are old aliases.
  if (target?.app === "integrations") {
    const link = parseIntegrationsDeepLink(search);
    return link ? { app: "integrations", payload: link } : { app: "integrations" };
  }
  return target;
}

export const SHORTCUTS: ReadonlyArray<{ keys: string; description: string }> = [
  { keys: "Ctrl/Cmd + K", description: "Open command palette" },
  { keys: "Ctrl/Cmd + `", description: "Switch desktop apps. Hold Shift to go back" },
  { keys: "Shift + ?", description: "Open keyboard shortcuts" },
  { keys: "Ctrl/Cmd + S", description: "Save active file in Code Editor" },
  { keys: "Escape", description: "Close open dialog" },
];

export const PINNED_DOCK_APPS: ReadonlySet<string> = new Set([
  "assistant", "files", "editor", "terminal", "processes", "camoufox", "workflows", "t3",
  "agent-group", "apps", "integrations", "settings", "devices", "inspector",
]);

export const DOCK_APPS: readonly DockAppDef[] = [
  { app: "assistant", label: "Open Alfa", title: "Alfa Assistant" },
  { app: "files", label: "Open Files", title: "Files", payload: "~", multi: true },
  { app: "editor", label: "Open Editor", title: "Code Editor", multi: true },
  { app: "docs", label: "Docs", title: "Docs" },
  { app: "workflows", label: "Workflows", title: "Workflows" },
  { app: "explorer", label: "Explorer", title: "Explorer", ownerOnly: true },
  { app: "task-scheduler", label: "Task Scheduler", title: "Task Scheduler", operatorOrOwner: true },
  { app: "task-manager", label: "Task Manager", title: "Task Manager" },
  { app: "n8n", label: "n8n", title: "n8n" },
  { app: "t3", label: "T3 Code", title: "T3 Code", operatorOrOwner: true },
  { app: "organization", label: "Organization", title: "Organization" },
  { app: "extensions", label: "Extensions", title: "Extensions" },
  { app: "media", label: "Media Viewer", title: "Media Viewer" },
  { app: "pickers", label: "Pickers", title: "Pickers" },
  { app: "image-editor", label: "Image Editor", title: "Image Editor" },
  { app: "media-studio", label: "Media Studio", title: "Media Studio" },
  { app: "reel-editor", label: "Reel Editor", title: "Reel Editor" },
  { app: "jellykit", label: "Jellykit Tools", title: "Jellykit Tools", multi: true },
  { app: "jellykit-pdf", label: "Jellykit PDF Tools", title: "PDF Tools" },
  { app: "jellykit-images", label: "Jellykit Image Tools", title: "Image Tools" },
  { app: "jellykit-video", label: "Jellykit Video Tools", title: "Video Tools" },
  { app: "jellykit-audio", label: "Jellykit Audio Tools", title: "Audio Tools" },
  { app: "jellykit-developer", label: "Jellykit Developer Tools", title: "Developer Tools" },
  { app: "camoufox", label: "Camoufox", title: "Camoufox Browser" },
  { app: "bot-desktops", label: "Bot Desktops", title: "Bot Desktops" },
  { app: "processes", label: "Open Processes", title: "Processes" },
  { app: "services", label: "Open Services", title: "Services" },
  { app: "packages", label: "Open Packages", title: "Packages" },
  { app: "apps", label: "Managed Apps", title: "Managed Apps" },
  { app: "settings", label: "Settings", title: "Settings" },
  { app: "shell-settings", label: "Shell Settings", title: "Shell Settings" },
  { app: "clipboard", label: "Clipboard", title: "Clipboard" },
  { app: "inspector", label: "Inspector", title: "Inspector" },
  { app: "agent-vault", label: "Agent Vault", title: "Agent Vault", ownerOnly: true },
  { app: "agent-group", label: "Agent Groups", title: "Agent Groups", ownerOnly: true },
  { app: "create-app", label: "Create App", title: "Create App", ownerOnly: true },
  { app: "memory", label: "Memory Graph", title: "Memory Graph", ownerOnly: true },
  { app: "store", label: "App Store", title: "App Store", ownerOnly: true },
  { app: "infra", label: "Infrastructure", title: "Infrastructure", ownerOnly: true },
  { app: "integrations", label: "Integrations", title: "Integrations", ownerOnly: true },
  { app: "channels", label: "Channels", title: "Channels", ownerOnly: true },
  { app: "terminal", label: "Open Terminal", title: "Terminal", ownerOnly: true },
  { app: "devices", label: "Devices", title: "Devices", ownerOnly: true },
];

export function hasOperatorAccess(role: string | null | undefined): boolean {
  return role === "operator" || role === "owner";
}

export function visibleDockApps(role: string | null | undefined): DockAppDef[] {
  return DOCK_APPS.filter((item) =>
    (!item.ownerOnly || role === "owner") && (!item.operatorOrOwner || hasOperatorAccess(role)));
}

const JELLYKIT_EXTRA_CATEGORIES: ReadonlyArray<{ id: string; title: string }> = [
  { id: "media", title: "Media Tools" },
  { id: "data", title: "Data Tools" },
  { id: "text", title: "Text Tools" },
  { id: "design", title: "Design Tools" },
  { id: "files", title: "File Tools" },
  { id: "utilities", title: "Utility Tools" },
  { id: "business", title: "Business Tools" },
  { id: "career", title: "Career Tools" },
  { id: "social", title: "Social Tools" },
  { id: "security", title: "Security Tools" },
];

export function buildShellCommands(args: {
  authenticated: boolean;
  role: string | null | undefined;
  onNotifications?: () => void;
  onThemes?: () => void;
  onCorners?: () => void;
  hotCorners?: boolean;
  onSwitch?: () => void;
  onRefresh: () => void;
  onControlCenter: () => void;
  onForceQuit: () => void;
  onLock: () => void;
  onShortcuts: () => void;
  onSignOut: () => void;
  onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
}): CommandItem[] {
  const items: CommandItem[] = [
    { id: "refresh-monitor", label: "Refresh system monitor", category: "System", run: args.onRefresh },
    { id: "control-center", label: "Open Control Center", category: "Shell", run: args.onControlCenter },
    { id: "force-quit", label: "Force quit windows", category: "Shell", run: args.onForceQuit },
    { id: "lock-screen", label: "Lock workspace screen", category: "Shell", run: args.onLock },
    { id: "shortcuts", label: "Show keyboard shortcuts", category: "Help", shortcut: "?", run: args.onShortcuts },
  ];
  if (!args.authenticated) return items;
  if (args.onNotifications) items.push({ id: "notifications", label: "Notification Center", keywords: ["history", "server", "connection"], category: "Shell", run: args.onNotifications });
  if (args.onThemes) items.push({ id: "theme-presets", label: "Theme presets", category: "Shell", run: args.onThemes });
  if (args.onSwitch) items.push({ id: "switch-apps", label: "Switch apps", shortcut: "Ctrl + `", category: "Shell", run: args.onSwitch });
  if (args.onCorners) items.push({ id: "hot-corners", label: args.hotCorners ? "Disable Hot Corners" : "Enable Hot Corners", category: "Shell", run: args.onCorners });
  for (const item of visibleDockApps(args.role)) {
    items.push({
      id: `open-${item.app}`,
      app: item.app,
      label: `Open ${item.title}`,
      category: "Apps",
      keywords: [item.app, item.label],
      run: () => args.onOpenApp(item.app, item.title, item.payload, item.multi),
    });
  }
  for (const cat of JELLYKIT_EXTRA_CATEGORIES) {
    items.push({
      id: `jellykit-${cat.id}`,
      label: `Jellykit: ${cat.title}`,
      category: "Jellykit",
      keywords: ["jellykit", cat.id, cat.title.toLowerCase()],
      run: () => args.onOpenApp("jellykit", `Jellykit: ${cat.title}`, cat.id, true),
    });
  }
  items.push({ id: "sign-out", label: "Sign out", category: "Session", run: args.onSignOut });
  return items;
}
