import type { DockAppDef } from "./shell-registry.ts";

/** A phone hotseat. Five icons fill the bar; the rest stay on the home grid. */
export const ANDROID_HOTSEAT_LIMIT = 5;

const PREFERRED_IDS = ["assistant", "files", "editor", "docs", "workflows"] as const;

export function androidHotseat(apps: readonly DockAppDef[]): DockAppDef[] {
  const byApp = new Map(apps.map((item) => [item.app, item]));
  const picked: DockAppDef[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (picked.length >= ANDROID_HOTSEAT_LIMIT) return;
    const found = byApp.get(id);
    if (!found || seen.has(found.app)) return;
    seen.add(found.app);
    picked.push(found);
  };
  for (const id of PREFERRED_IDS) add(id);
  for (const item of apps) add(item.app);
  return picked;
}
