import type { ChromeProfile } from "./chrome-profile.ts";

// Deduplicated dynamic loader cache for shell chrome modules and shell overlays.
// Only the active ChromeProfile (macos, windows, dashboard, ios, android) and
// open overlays load their Svelte components and scoped CSS.

export const LAZY_CHROME_KEYS = [
  "desktopIcons",
  "macosMenuBar",
  "macosDock",
  "windowsTaskbar",
  "iosShell",
  "androidShell",
  "dashboardShell",
  "launchpad",
  "missionControl",
  "windowsStartMenu",
  "windowsRunDialog",
] as const;

export type LazyChromeKey = (typeof LAZY_CHROME_KEYS)[number];

export function desktopChromeKeys(chrome: ChromeProfile, authenticated: boolean): LazyChromeKey[] {
  if (chrome === "windows") return authenticated ? ["windowsTaskbar", "desktopIcons"] : ["windowsTaskbar"];
  if (chrome === "macos") return authenticated ? ["macosMenuBar", "macosDock", "desktopIcons"] : ["macosMenuBar"];
  return [];
}

export type ChromeLoader<T> = () => Promise<T>;

export type ChromeLoaderCache<T> = {
  load: (key: LazyChromeKey, loader: ChromeLoader<T>) => Promise<T>;
  getResolved: (key: LazyChromeKey) => T | undefined;
  has: (key: LazyChromeKey) => boolean;
  clear: (key?: LazyChromeKey) => void;
};

export function createChromeLoaderCache<T = unknown>(): ChromeLoaderCache<T> {
  const pending = new Map<LazyChromeKey, Promise<T>>();
  const resolved = new Map<LazyChromeKey, T>();

  function load(key: LazyChromeKey, loader: ChromeLoader<T>): Promise<T> {
    const existing = pending.get(key);
    if (existing) return existing;

    let raw: Promise<T>;
    try {
      raw = Promise.resolve(loader());
    } catch (error) {
      return Promise.reject(error);
    }

    const tracked = raw.then(
      (value) => {
        if (pending.get(key) === tracked) {
          resolved.set(key, value);
        }
        return value;
      },
      (error) => {
        if (pending.get(key) === tracked) {
          pending.delete(key);
          resolved.delete(key);
        }
        throw error;
      },
    );

    pending.set(key, tracked);
    return tracked;
  }

  return {
    load,
    getResolved: (key) => resolved.get(key),
    has: (key) => pending.has(key),
    clear(key?: LazyChromeKey) {
      if (key === undefined) {
        pending.clear();
        resolved.clear();
        return;
      }
      pending.delete(key);
      resolved.delete(key);
    },
  };
}
