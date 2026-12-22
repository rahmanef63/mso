/** Stop requests for executions owned by this runtime, including the child runs they started. */
const state = globalThis as typeof globalThis & { msoGraphCancelled?: Set<string>; msoGraphChildren?: Map<string, Set<string>> };
const cancelled = state.msoGraphCancelled ??= new Set<string>();
const children = state.msoGraphChildren ??= new Map<string, Set<string>>();
const POLL_MS = 250;

export function runStopped(id: string): boolean { return cancelled.has(id); }
export function assertRunActive(id: string): void { if (cancelled.has(id)) throw new Error("Stopped by user."); }

export function stopRun(id: string): void {
  if (cancelled.has(id)) return;
  cancelled.add(id);
  for (const child of children.get(id) ?? []) stopRun(child);
}

export function clearRun(id: string): void { cancelled.delete(id); children.delete(id); }

/** Follow one child run while its parent waits for it, so stopping the parent stops the child too. */
export async function withChildRun<T>(parent: string, child: string, fn: () => Promise<T>): Promise<T> {
  const linked = children.get(parent) ?? new Set<string>();
  children.set(parent, linked.add(child));
  if (cancelled.has(parent)) stopRun(child);
  try { return await fn(); }
  finally { linked.delete(child); if (!linked.size) children.delete(parent); }
}

/** Sleep that ends early, by throwing, when the run is stopped. */
export async function runSleep(id: string | undefined, ms: number): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    if (id) assertRunActive(id);
    const left = until - Date.now();
    if (left <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, id ? Math.min(POLL_MS, left) : left));
  }
}
