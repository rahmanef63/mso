// Keep only a window hint in a Jellykit visit. Searches and selected tools stay
// in the per-window feature store, never in the address or browser history.
export function jellykitRoute(payload: unknown): string {
  const category = typeof payload === "object" && payload !== null && "category" in payload
    ? payload.category : payload;
  return typeof category === "string" ? category.trim().replace(/^\/+|\/+$/g, "").toLowerCase() : "";
}

export function rememberJellykitWindow(id: string, payload: unknown) {
  const route = jellykitRoute(payload);
  const path = route ? "/jellykit/" + encodeURIComponent(route) : "/jellykit";
  if (location.pathname !== path || history.state?.jellykitWindow === id) return;
  history.replaceState({ ...history.state, jellykitWindow: id }, "");
}

export function jellykitHistoryWindow(): string | undefined {
  if (typeof window === "undefined") return;
  const id = window.history.state?.jellykitWindow;
  return typeof id === "string" ? id : undefined;
}
