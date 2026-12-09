import type { FilesViewMode } from "./FilesChromeHeader.svelte";
import { normalizeViewMode } from "./files-select-actions.ts";
import { pathBaseName } from "./files-path-utils.ts";

export type FilesTab = {
  id: string;
  path: string;
  viewMode: FilesViewMode;
  history: string[];
  historyIndex: number;
};

export type ClosedTabSnapshot = {
  path: string;
  viewMode: FilesViewMode;
  history: string[];
  historyIndex: number;
};

export type PaneId = "primary" | "secondary";
export type SplitDirection = "horizontal" | "vertical";

export type FilesWorkspaceState = {
  tabs: FilesTab[];
  activeTabId: string;
  closedTabs: ClosedTabSnapshot[];
  splitOpen: boolean;
  splitDirection: SplitDirection;
  splitPath: string;
  activePane: PaneId;
  nextTabSeq: number;
};

const MAX_TABS = 12;
const MAX_HISTORY = 60;
const MAX_CLOSED = 20;

export function tabLabel(path: string): string {
  if (!path || path === "~") return "Home";
  if (path === "/") return "/";
  return pathBaseName(path) || path;
}

export function createTab(id: string, path: string, viewMode: FilesViewMode = "list"): FilesTab {
  const clean = path.trim() || "~";
  return { id, path: clean, viewMode: normalizeViewMode(viewMode), history: [clean], historyIndex: 0 };
}

export function createWorkspaceState(
  initialPath = "~",
  initialViewMode: FilesViewMode = "list",
): FilesWorkspaceState {
  const first = createTab("tab-1", initialPath, initialViewMode);
  return {
    tabs: [first],
    activeTabId: first.id,
    closedTabs: [],
    splitOpen: false,
    splitDirection: "horizontal",
    splitPath: first.path,
    activePane: "primary",
    nextTabSeq: 2,
  };
}

export function normalizeWorkspaceState(
  raw: unknown,
  fallbackPath: string,
  fallbackMode: FilesViewMode,
): FilesWorkspaceState {
  if (!raw || typeof raw !== "object") return createWorkspaceState(fallbackPath, fallbackMode);
  const rec = raw as Partial<FilesWorkspaceState>;
  const tabs: FilesTab[] = [];
  for (const item of (Array.isArray(rec.tabs) ? rec.tabs : []).slice(0, MAX_TABS)) {
    if (!item || typeof item !== "object") continue;
    const t = item as Partial<FilesTab>;
    if (typeof t.id !== "string" || !t.id || typeof t.path !== "string" || !t.path) continue;
    const hist = Array.isArray(t.history) && t.history.length > 0
      ? t.history.filter((p): p is string => typeof p === "string" && p.length > 0).slice(-MAX_HISTORY)
      : [t.path];
    const idx = typeof t.historyIndex === "number" && Number.isInteger(t.historyIndex)
      ? Math.max(0, Math.min(hist.length - 1, t.historyIndex))
      : hist.length - 1;
    tabs.push({ id: t.id, path: t.path, viewMode: normalizeViewMode(t.viewMode), history: hist, historyIndex: idx });
  }
  if (tabs.length === 0) return createWorkspaceState(fallbackPath, fallbackMode);
  const activeTabId = typeof rec.activeTabId === "string" && tabs.some((t) => t.id === rec.activeTabId)
    ? rec.activeTabId : tabs[0].id;
  const closedTabs: ClosedTabSnapshot[] = Array.isArray(rec.closedTabs)
    ? rec.closedTabs
      .filter((c): c is ClosedTabSnapshot => Boolean(c && typeof c === "object" && typeof c.path === "string"))
      .slice(-MAX_CLOSED)
      .map((c) => ({
        path: c.path,
        viewMode: normalizeViewMode(c.viewMode),
        history: Array.isArray(c.history) && c.history.length > 0 ? c.history.slice(-MAX_HISTORY) : [c.path],
        historyIndex: typeof c.historyIndex === "number" ? Math.max(0, c.historyIndex) : 0,
      }))
    : [];
  const splitOpen = Boolean(rec.splitOpen);
  const splitDirection: SplitDirection = rec.splitDirection === "vertical" ? "vertical" : "horizontal";
  const active = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const splitPath = typeof rec.splitPath === "string" && rec.splitPath.trim() ? rec.splitPath : active.path;
  const activePane: PaneId = splitOpen && rec.activePane === "secondary" ? "secondary" : "primary";
  const seq = typeof rec.nextTabSeq === "number" && rec.nextTabSeq > tabs.length ? Math.trunc(rec.nextTabSeq) : tabs.length + 1;
  return { tabs, activeTabId, closedTabs, splitOpen, splitDirection, splitPath, activePane, nextTabSeq: seq };
}

export const getActiveTab = (ws: FilesWorkspaceState): FilesTab =>
  ws.tabs.find((t) => t.id === ws.activeTabId) ?? ws.tabs[0];
export const canTabGoBack = (tab: FilesTab): boolean => tab.historyIndex > 0;
export const canTabGoForward = (tab: FilesTab): boolean => tab.historyIndex < tab.history.length - 1;

export function openTab(ws: FilesWorkspaceState, path?: string, viewMode?: FilesViewMode): FilesWorkspaceState {
  if (ws.tabs.length >= MAX_TABS) return ws;
  const active = getActiveTab(ws);
  const id = `tab-${ws.nextTabSeq}`;
  const tab = createTab(id, path ?? active.path, viewMode ?? active.viewMode);
  return { ...ws, tabs: [...ws.tabs, tab], activeTabId: id, activePane: "primary", nextTabSeq: ws.nextTabSeq + 1 };
}

export function selectTab(ws: FilesWorkspaceState, tabId: string): FilesWorkspaceState {
  return ws.tabs.some((t) => t.id === tabId) ? { ...ws, activeTabId: tabId, activePane: "primary" } : ws;
}

export function cycleTab(ws: FilesWorkspaceState, delta: 1 | -1): FilesWorkspaceState {
  if (ws.tabs.length <= 1) return ws;
  const idx = ws.tabs.findIndex((t) => t.id === ws.activeTabId);
  return { ...ws, activeTabId: ws.tabs[(idx + delta + ws.tabs.length) % ws.tabs.length].id, activePane: "primary" };
}

export function closeTab(ws: FilesWorkspaceState, tabId: string): FilesWorkspaceState {
  if (ws.tabs.length <= 1) return ws;
  const idx = ws.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return ws;
  const closing = ws.tabs[idx];
  const nextTabs = ws.tabs.filter((t) => t.id !== tabId);
  const closedTabs = [
    ...ws.closedTabs,
    { path: closing.path, viewMode: closing.viewMode, history: [...closing.history], historyIndex: closing.historyIndex },
  ].slice(-MAX_CLOSED);
  const nextActive = ws.activeTabId === tabId ? nextTabs[Math.min(idx, nextTabs.length - 1)].id : ws.activeTabId;
  return { ...ws, tabs: nextTabs, activeTabId: nextActive, closedTabs };
}

export function reopenClosedTab(ws: FilesWorkspaceState): FilesWorkspaceState {
  if (ws.closedTabs.length === 0 || ws.tabs.length >= MAX_TABS) return ws;
  const restored = ws.closedTabs[ws.closedTabs.length - 1];
  const id = `tab-${ws.nextTabSeq}`;
  const tab: FilesTab = {
    id,
    path: restored.path,
    viewMode: restored.viewMode,
    history: [...restored.history],
    historyIndex: Math.max(0, Math.min(restored.history.length - 1, restored.historyIndex)),
  };
  return { ...ws, tabs: [...ws.tabs, tab], activeTabId: id, closedTabs: ws.closedTabs.slice(0, -1), activePane: "primary", nextTabSeq: ws.nextTabSeq + 1 };
}

export function recordTabNavigation(ws: FilesWorkspaceState, tabId: string, path: string): FilesWorkspaceState {
  const clean = path.trim();
  if (!clean) return ws;
  return {
    ...ws,
    tabs: ws.tabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      if (tab.history[tab.historyIndex] === clean) return tab.path === clean ? tab : { ...tab, path: clean };
      const nextHist = [...tab.history.slice(0, tab.historyIndex + 1), clean].slice(-MAX_HISTORY);
      return { ...tab, path: clean, history: nextHist, historyIndex: nextHist.length - 1 };
    }),
  };
}

export function stepTabHistory(
  ws: FilesWorkspaceState,
  tabId: string,
  delta: -1 | 1,
): { workspace: FilesWorkspaceState; targetPath: string | null } {
  const tab = ws.tabs.find((t) => t.id === tabId);
  if (!tab) return { workspace: ws, targetPath: null };
  const nextIndex = tab.historyIndex + delta;
  if (nextIndex < 0 || nextIndex >= tab.history.length) return { workspace: ws, targetPath: null };
  const targetPath = tab.history[nextIndex];
  const nextTabs = ws.tabs.map((t) => (t.id === tabId ? { ...t, path: targetPath, historyIndex: nextIndex } : t));
  return { workspace: { ...ws, tabs: nextTabs }, targetPath };
}

export function setTabViewMode(ws: FilesWorkspaceState, tabId: string, mode: FilesViewMode): FilesWorkspaceState {
  const normalized = normalizeViewMode(mode);
  return { ...ws, tabs: ws.tabs.map((t) => (t.id === tabId ? { ...t, viewMode: normalized } : t)) };
}

export function toggleSplitPane(
  ws: FilesWorkspaceState,
  fallbackPath?: string,
  direction?: SplitDirection,
): FilesWorkspaceState {
  const targetDir: SplitDirection = direction ?? ws.splitDirection ?? "horizontal";
  const nextOpen = ws.splitOpen && (!direction || ws.splitDirection === direction) ? false : true;
  return {
    ...ws,
    splitOpen: nextOpen,
    splitDirection: targetDir,
    splitPath: ws.splitPath || fallbackPath || getActiveTab(ws).path,
    activePane: nextOpen ? ws.activePane : "primary",
  };
}

export function setSplitPath(ws: FilesWorkspaceState, path: string): FilesWorkspaceState {
  const clean = path.trim();
  return clean ? { ...ws, splitPath: clean } : ws;
}

export function setActivePane(ws: FilesWorkspaceState, pane: PaneId): FilesWorkspaceState {
  return pane === "secondary" && !ws.splitOpen ? ws : { ...ws, activePane: pane };
}
