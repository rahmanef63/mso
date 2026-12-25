import type { DockAppDef } from "./shell-registry.ts";

// The caller supplies visibleDockApps(role). Keep the original entries, including
// payload and multi-window policy, throughout Home, Dock and App Library.
export function iosHome(apps: readonly DockAppDef[]) {
  const catalog = new Map(apps.map((item) => [item.app, item]));
  const remaining = new Map(catalog);
  function take(priority: readonly string[], count: number) {
    const result: DockAppDef[] = [];
    for (const id of [...priority, ...remaining.keys()]) {
      const item = remaining.get(id);
      if (!item) continue;
      remaining.delete(id);
      result.push(item);
      if (result.length === count) break;
    }
    return result;
  }

  const dock = take(["assistant", "files", catalog.has("terminal") ? "terminal" : "editor", "settings"], 4);
  const grid = take(["editor", "docs", "media", "workflows", "processes", "services", "clipboard", "memory"], 7);
  return { dock, grid, library: [...catalog.values()] };
}

const homeLabels: Readonly<Record<string, string>> = {
  editor: "Editor", media: "Media", "task-manager": "Tasks", "task-scheduler": "Schedule",
};

export function homeLabel(item: DockAppDef) {
  return homeLabels[item.app] ?? item.title;
}

export function libraryMatches(apps: readonly DockAppDef[], text: string) {
  const q = text.trim().toLowerCase();
  return q ? apps.filter(({ title, label, app }) =>
    [title, label, app].some((value) => value.toLowerCase().includes(q)),
  ) : apps;
}
