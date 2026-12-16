export const LIVE_WALLPAPERS = [
  { id: "drift", label: "Drift" },
  { id: "starfield", label: "Starfield" },
] as const;

export type LiveWallpaperId = (typeof LIVE_WALLPAPERS)[number]["id"];

export function normalizeLiveWallpaper(value: unknown): LiveWallpaperId | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, id } = value as Record<string, unknown>;
  return kind === "component" ? LIVE_WALLPAPERS.find((preset) => preset.id === id)?.id ?? null : null;
}
