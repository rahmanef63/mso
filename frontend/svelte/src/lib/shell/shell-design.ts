import type { ChromeProfile } from "./chrome-profile.ts";

export type ShellFamily = "apple" | "fluent" | "material" | "dashboard";
export type ShellDensity = "comfortable" | "compact" | "dense";
export type MobileNavMode = "none" | "ios" | "android";
export type SettingsNavMode =
  | "macos-sidebar"
  | "windows-rail"
  | "ios-stack"
  | "android-list"
  | "dashboard-tabs";
export type FilesPresentation =
  | "finder"
  | "explorer"
  | "ios-files"
  | "android-files"
  | "dashboard";

export type ShellDesignProfile = {
  readonly id: ChromeProfile;
  readonly family: ShellFamily;
  readonly density: ShellDensity;
  readonly mobileNavigation: MobileNavMode;
  readonly settingsNavigation: SettingsNavMode;
  readonly filesVariant: FilesPresentation;
  readonly windowed: boolean;
  readonly edgeToEdgeApps: readonly string[];
};

export type MobileNavSpec = {
  readonly title: string;
  readonly backLabel: string;
  readonly onBack: () => void;
};

/** Features publish a local title/back action. Only the keyed shell knows the window id. */
export type MobileNavSink = (nav: MobileNavSpec | null) => void;

export type PointerKind = "fine" | "coarse";

// Settings and Integrations own their own shell-matched outer padding, so they must not
// inherit the window body's 1rem padding (that shipped as a double-padded grey box).
const EDGE_APPS = [
  "terminal", "editor", "workflows", "memory", "image-editor", "media-studio",
  "reel-editor", "camoufox", "n8n", "t3", "files", "settings", "integrations",
] as const;

export const SHELL_DESIGN_PROFILES: Readonly<Record<ChromeProfile, ShellDesignProfile>> = {
  macos: {
    id: "macos",
    family: "apple",
    density: "compact",
    mobileNavigation: "none",
    settingsNavigation: "macos-sidebar",
    filesVariant: "finder",
    windowed: true,
    edgeToEdgeApps: EDGE_APPS,
  },
  windows: {
    id: "windows",
    family: "fluent",
    density: "compact",
    mobileNavigation: "none",
    settingsNavigation: "windows-rail",
    filesVariant: "explorer",
    windowed: true,
    edgeToEdgeApps: EDGE_APPS,
  },
  ios: {
    id: "ios",
    family: "apple",
    density: "comfortable",
    mobileNavigation: "ios",
    settingsNavigation: "ios-stack",
    filesVariant: "ios-files",
    windowed: false,
    edgeToEdgeApps: EDGE_APPS,
  },
  android: {
    id: "android",
    family: "material",
    density: "comfortable",
    mobileNavigation: "android",
    settingsNavigation: "android-list",
    filesVariant: "android-files",
    windowed: false,
    edgeToEdgeApps: EDGE_APPS,
  },
  dashboard: {
    id: "dashboard",
    family: "dashboard",
    density: "dense",
    mobileNavigation: "none",
    settingsNavigation: "dashboard-tabs",
    filesVariant: "dashboard",
    windowed: false,
    edgeToEdgeApps: EDGE_APPS,
  },
};

export function designProfileFor(chrome: ChromeProfile): ShellDesignProfile {
  return SHELL_DESIGN_PROFILES[chrome] ?? SHELL_DESIGN_PROFILES.macos;
}

export function detectPointerKind(): PointerKind {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "fine";
  return window.matchMedia("(pointer: coarse)").matches ? "coarse" : "fine";
}

// Opening sizes only. Resizing, snapping and restoring stay with the window store.
// A utility needs much less room than a timeline or a multi-pane editor.
const WINDOW_SIZES = {
  utility: [680, 560],
  inventory: [980, 700],
  workspace: [1160, 820],
  canvas: [1540, 1000],
} as const;
type WindowRole = keyof typeof WINDOW_SIZES;

export const WINDOW_ROLES: Readonly<Record<string, WindowRole>> = {
  clipboard: "utility", inspector: "utility", devices: "utility", "shell-settings": "utility",
  processes: "inventory", services: "inventory", packages: "inventory", apps: "inventory",
  explorer: "inventory", pickers: "inventory", "bot-desktops": "inventory", channels: "inventory",
  jellykit: "inventory", "jellykit-pdf": "inventory", "jellykit-images": "inventory",
  "jellykit-video": "inventory", "jellykit-audio": "inventory", "jellykit-developer": "inventory",
  files: "workspace", docs: "workspace", settings: "workspace", integrations: "workspace",
  "task-scheduler": "workspace", organization: "workspace", "agent-vault": "workspace",
  "agent-group": "workspace", "create-app": "workspace", assistant: "workspace",
  store: "workspace", extensions: "workspace", infra: "workspace", terminal: "workspace",
  "task-manager": "canvas", editor: "canvas", workflows: "canvas", media: "canvas",
  "image-editor": "canvas", "media-studio": "canvas", "reel-editor": "canvas", memory: "canvas",
  camoufox: "canvas", n8n: "canvas", t3: "canvas",
};

const MACOS_OPENING_SIZES: Readonly<Partial<Record<string, readonly [number, number]>>> = {
  files: [1200, 600],
  settings: [750, 600],
  devices: [900, 600],
};

export function initialWindowRect(app: string, bounds: { width: number; height: number }, chrome?: ChromeProfile) {
  const role = Object.hasOwn(WINDOW_ROLES, app) ? WINDOW_ROLES[app] : "workspace";
  const preferred = chrome === "macos" && Object.hasOwn(MACOS_OPENING_SIZES, app) ? MACOS_OPENING_SIZES[app] : undefined;
  const [preferredWidth, preferredHeight] = preferred ?? WINDOW_SIZES[role];
  const inset = role === "canvas" ? 12 : 24;
  const w = Math.min(preferredWidth, Math.max(340, bounds.width - inset * 2));
  const h = Math.min(preferredHeight, Math.max(320, bounds.height - inset * 2));
  return { w, h, x: Math.round((bounds.width - w) / 2), y: Math.round((bounds.height - h) / 2) };
}
