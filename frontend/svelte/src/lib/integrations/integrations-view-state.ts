// Integrations view state: navigation history, exact-window persistence,
// and workspace id validation. Pure functions only, so every rule here is
// unit-testable without a DOM or a live host.

import type { IntegrationCategoryId } from "./integrations-catalog.ts";
import { deleteWinStateKey, getWinState, setWinState } from "../shell/window-feature-state.ts";

export type IntegrationsSection = "apps" | "connected" | "owner" | "demo" | "transfer" | "snapshots" | "composio";

export type IntegrationsRoute =
  | { kind: "section"; section: IntegrationsSection }
  | { kind: "provider"; providerId: string };

export type IntegrationsNavHistory = {
  entries: IntegrationsRoute[];
  index: number;
};

export type IntegrationsWindowState = {
  route: IntegrationsRoute;
  category: IntegrationCategoryId;
  userFilter: string | null;
};

export const INTEGRATIONS_WIN_STATE_KEY = "integrations.nav";

const MAX_HISTORY_ENTRIES = 30;
const WORKSPACE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
const DEFAULT_ROUTE: IntegrationsRoute = { kind: "section", section: "apps" };
const VALID_CATEGORIES = new Set<IntegrationCategoryId>([
  "all",
  "cloud",
  "messaging",
  "code",
  "payments",
  "ai",
  "custom",
  "other",
]);
const VALID_SECTIONS = new Set<IntegrationsSection>([
  "apps",
  "connected",
  "owner",
  "demo",
  "transfer",
  "snapshots",
  "composio",
]);

export function routesEqual(a: IntegrationsRoute, b: IntegrationsRoute): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "section" && b.kind === "section") return a.section === b.section;
  if (a.kind === "provider" && b.kind === "provider") return a.providerId === b.providerId;
  return false;
}

export function createNavHistory(initial: IntegrationsRoute = DEFAULT_ROUTE): IntegrationsNavHistory {
  return { entries: [initial], index: 0 };
}

export function currentNavRoute(history: IntegrationsNavHistory): IntegrationsRoute {
  return history.entries[history.index] ?? DEFAULT_ROUTE;
}

export function pushNavRoute(
  history: IntegrationsNavHistory,
  next: IntegrationsRoute,
): IntegrationsNavHistory {
  if (routesEqual(currentNavRoute(history), next)) return history;
  const base = history.entries.slice(0, history.index + 1);
  const appended = [...base, next];
  const trimmed =
    appended.length > MAX_HISTORY_ENTRIES
      ? appended.slice(appended.length - MAX_HISTORY_ENTRIES)
      : appended;
  return { entries: trimmed, index: trimmed.length - 1 };
}

export function canNavBack(history: IntegrationsNavHistory): boolean {
  return history.index > 0;
}

export function canNavForward(history: IntegrationsNavHistory): boolean {
  return history.index < history.entries.length - 1;
}

export function navBack(history: IntegrationsNavHistory): IntegrationsNavHistory {
  if (!canNavBack(history)) return history;
  return { entries: history.entries, index: history.index - 1 };
}

export function navForward(history: IntegrationsNavHistory): IntegrationsNavHistory {
  if (!canNavForward(history)) return history;
  return { entries: history.entries, index: history.index + 1 };
}

// Owner switch safety: provider detail and the composio session belong to the
// workspace that opened them. Drop them and clear back/forward history so a
// Back press cannot resurface the previous owner's view.
export function resetNavOnOwnerSwitch(history: IntegrationsNavHistory): IntegrationsNavHistory {
  const curr = currentNavRoute(history);
  if (curr.kind === "provider") return createNavHistory(DEFAULT_ROUTE);
  if (curr.kind === "section" && curr.section === "composio") return createNavHistory(DEFAULT_ROUTE);
  return createNavHistory(curr);
}

function isValidRoute(value: unknown): value is IntegrationsRoute {
  if (!value || typeof value !== "object") return false;
  const route = value as { kind?: unknown; section?: unknown; providerId?: unknown };
  if (route.kind === "section") {
    return typeof route.section === "string" && VALID_SECTIONS.has(route.section as IntegrationsSection);
  }
  if (route.kind === "provider") {
    return typeof route.providerId === "string" && route.providerId.length > 0;
  }
  return false;
}

export function loadIntegrationsWinState(winId: string | undefined): IntegrationsWindowState {
  const raw = getWinState<Partial<IntegrationsWindowState> | null>(
    winId,
    INTEGRATIONS_WIN_STATE_KEY,
    null,
  );

  const category: IntegrationCategoryId =
    raw?.category && VALID_CATEGORIES.has(raw.category) ? raw.category : "all";

  const filter = raw?.userFilter;
  const userFilter = typeof filter === "string" && filter.trim() ? filter.trim() : null;

  const route = isValidRoute(raw?.route) ? raw.route : DEFAULT_ROUTE;

  return { route, category, userFilter };
}

export function saveIntegrationsWinState(
  winId: string | undefined,
  state: IntegrationsWindowState,
): void {
  setWinState(winId, INTEGRATIONS_WIN_STATE_KEY, state);
}

export function clearIntegrationsWinState(winId: string | undefined): void {
  deleteWinStateKey(winId, INTEGRATIONS_WIN_STATE_KEY);
}

export function validateWorkspaceId(raw: string, existingIds: readonly string[]): string | null {
  const id = raw.trim();
  if (!id) return "Enter a workspace id.";
  if (id.length > 64) return "Workspace id must be 64 characters or fewer.";
  if (!WORKSPACE_ID_RE.test(id)) {
    return "Use letters, digits, dot, dash or underscore, starting with a letter or digit.";
  }
  if (RESERVED_IDS.has(id)) return "That workspace id is reserved. Choose another name.";
  if (existingIds.includes(id)) return `Workspace "${id}" already exists.`;
  return null;
}
