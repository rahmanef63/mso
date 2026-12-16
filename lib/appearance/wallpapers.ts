// SSOT for wallpaper keys. Shell wallpaper backdrops resolve in the Svelte
// frontend (`frontend/svelte/src/lib/shell/wallpaper-store.ts`). Color/identity
// comes from the Svelte theme presets (`frontend/svelte/src/lib/settings/theme-presets.ts`);
// the wallpaper is either "auto" (each shell's native backdrop, the keys below)
// or a custom image via the image picker. Legacy stored keys (dusk/mist/noir/…)
// are coerced to "auto" by normalizeWallpaper on every hydrate path.

/** "auto" + the per-shell native backdrops (ShellDescriptor.wallpaper). */
export type Wallpaper = "auto" | "aurora" | "graphite" | "win11" | "material" | "ios";

const SHELL_KEYS: readonly Wallpaper[] = ["auto", "aurora", "graphite", "win11", "material", "ios"];

/** Coerce any stored/synced value (incl. removed legacy presets) to a valid key. */
export function normalizeWallpaper(value: unknown): Wallpaper {
  return SHELL_KEYS.includes(value as Wallpaper) ? (value as Wallpaper) : "auto";
}

/** CSS class identifier for a wallpaper key. */
export const wallpaperClass = (key: Wallpaper): string => `wp-${key}`;

// ── Live (interactive) wallpaper ────────────────────────────────────────────
// Keep the legacy wire format for existing preferences. The Svelte shell
// renders only allowlisted effect IDs and never executes stored HTML.
export type LiveWallpaper =
  | { kind: "component"; id: string; interactive?: boolean }
  | { kind: "html"; html: string; interactive?: boolean };

/** Paste cap — the value syncs through prefs/localStorage, so keep it bounded. */
export const LIVE_WALLPAPER_HTML_MAX = 256 * 1024;

/** Validate a stored/synced live-wallpaper value; anything malformed → null. */
export function normalizeLiveWallpaper(v: unknown): LiveWallpaper | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.kind === "component" && typeof o.id === "string" && o.id)
    return { kind: "component", id: o.id, interactive: o.interactive === true };
  if (o.kind === "html" && typeof o.html === "string" && o.html.trim() && o.html.length <= LIVE_WALLPAPER_HTML_MAX)
    return { kind: "html", html: o.html, interactive: o.interactive === true };
  return null;
}

/** Human label for a wallpaper key (settings header). */
export function wallpaperLabel(key: Wallpaper): string {
  return key === "auto" ? "Auto — follows shell & theme" : key;
}
