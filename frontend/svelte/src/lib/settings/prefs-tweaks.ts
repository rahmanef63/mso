import type { AutoLockMinutes } from "./settings-autolock.ts";

export type ThemeMode = "system" | "light" | "dark";
export type PrefShellSelection = {
  desktop?: string;
  mobile?: string;
  override?: string;
  iosStyle?: string;
  dockPosition?: string;
  dockVisibility?: string;
  dockGrouped?: boolean;
  menuBarStats?: boolean;
  menuBarAiUsage?: boolean;
};

export type PrefTweaks = {
  theme?: ThemeMode;
  reducedMotion?: boolean;
  reduceGlass?: boolean;
  highContrast?: boolean;
  fontScale?: number;
  preset?: string | null;
  shell?: PrefShellSelection;
  wallpaper?: string;
  liveWallpaper?: unknown;
  device?: "auto" | "desktop" | "phone";
  autoLockMinutes?: AutoLockMinutes;
  [key: string]: unknown;
};

const listeners = new Set<(tweaks: PrefTweaks) => void>();
let saving = false;

export function subscribeSavedTweaks(listener: (tweaks: PrefTweaks) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function publishSavedTweaks(tweaks: PrefTweaks): void {
  for (const listener of listeners) listener(tweaks);
}

export function beginSharedTweaksWrite(): (() => void) | null {
  if (saving) return null;
  saving = true;
  return () => { saving = false; };
}
