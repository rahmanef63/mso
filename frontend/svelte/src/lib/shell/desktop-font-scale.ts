// Font scale tokens live apart from the desktop icon table and the shell preference store.
// Both of those modules need them, and keeping the constants here stops
// `shell-prefs-store.ts` from importing the icon table that imports the storage helper back.

export const MIN_FONT_SCALE = 0.9;
export const MAX_FONT_SCALE = 1.2;
export const DEFAULT_FONT_SCALE = 1;

export function clampFontScale(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_FONT_SCALE;
  }
  const bounded = Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value));
  return Math.round(bounded * 100) / 100;
}
