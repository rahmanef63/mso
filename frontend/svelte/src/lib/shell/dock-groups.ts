/**
 * Pure dock app grouping and per-app window helpers for MSO desktop shells.
 *
 * Groups keep frequently used workspace apps one click away while folding related
 * secondary apps into accessible fan-out folders when grouping is enabled.
 */

import type { DockAppDef } from "./shell-registry.ts";
import type { WindowState } from "./window-store.ts";

export type DockGroupSpec = {
  id: string;
  label: string;
  apps: readonly string[];
};

export const DEFAULT_DOCK_GROUPS: readonly DockGroupSpec[] = [
  {
    id: "group-ops",
    label: "Ops",
    apps: ["processes", "services", "packages", "infra", "apps", "inspector"],
  },
  {
    id: "group-agents",
    label: "Agents",
    apps: ["workflows", "explorer", "task-scheduler", "task-manager", "n8n", "organization", "agent-group", "agent-vault", "memory", "bot-desktops"],
  },
  {
    id: "group-media",
    label: "Creative",
    apps: ["media", "pickers", "image-editor", "media-studio", "reel-editor"],
  },
  {
    id: "group-jellykit",
    label: "Jellykit",
    apps: ["jellykit", "jellykit-pdf", "jellykit-images", "jellykit-video", "jellykit-audio", "jellykit-developer"],
  },
  {
    id: "group-admin",
    label: "Admin",
    apps: ["integrations", "channels", "extensions", "store", "create-app", "devices", "clipboard", "shell-settings", "docs"],
  },
];

export type DockEntry =
  | { kind: "app"; item: DockAppDef }
  | { kind: "group"; id: string; label: string; items: readonly DockAppDef[]; hasRunning: boolean };

/**
 * Builds the dock's visible app entries.
 *
 * When `grouped` is false, preserves the flat app list unchanged.
 * When `grouped` is true, folds apps belonging to a group with at least 2 visible
 * members into one folder slot while preserving role filtering (Viewer never sees
 * empty Owner-only groups).
 */
export function buildDockEntries(
  apps: readonly DockAppDef[],
  openAppSet: ReadonlySet<string>,
  grouped: boolean,
  groupSpecs: readonly DockGroupSpec[] = DEFAULT_DOCK_GROUPS,
): DockEntry[] {
  if (!grouped) {
    return apps.map((item): DockEntry => ({ kind: "app", item }));
  }

  const byApp = new Map<string, DockAppDef>();
  for (const item of apps) byApp.set(item.app, item);

  const appToGroup = new Map<string, DockGroupSpec>();
  const resolvedGroups = new Map<string, { spec: DockGroupSpec; items: DockAppDef[] }>();

  for (const spec of groupSpecs) {
    const members: DockAppDef[] = [];
    for (const appId of spec.apps) {
      const def = byApp.get(appId);
      if (def && !appToGroup.has(appId)) {
        members.push(def);
      }
    }
    if (members.length >= 2) {
      for (const m of members) appToGroup.set(m.app, spec);
      resolvedGroups.set(spec.id, { spec, items: members });
    }
  }

  const entries: DockEntry[] = [];
  const emittedGroups = new Set<string>();

  for (const item of apps) {
    const spec = appToGroup.get(item.app);
    if (!spec) {
      entries.push({ kind: "app", item });
      continue;
    }
    if (emittedGroups.has(spec.id)) continue;
    emittedGroups.add(spec.id);
    const resolved = resolvedGroups.get(spec.id);
    if (!resolved) continue;
    entries.push({
      kind: "group",
      id: spec.id,
      label: spec.label,
      items: resolved.items,
      hasRunning: resolved.items.some((member) => openAppSet.has(member.app)),
    });
  }

  return entries;
}

/** Returns open windows belonging to `appId`, ordered front-most (highest z) first. */
export function windowsForApp(
  openWindows: readonly WindowState[],
  appId: string,
): WindowState[] {
  return openWindows
    .filter((win) => win.app === appId)
    .sort((a, b) => b.z - a.z);
}
