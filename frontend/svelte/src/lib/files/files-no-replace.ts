import { resolveApiUrl, detectShellBridge, type ShellBridge } from "../shell-bridge.ts";

/** The host's move and copy replace whatever is at the destination. This wraps a fetcher so each
 *  of those requests first asks whether the destination exists, and answers 409 when it does.
 *  An unclear answer also stops the transfer. Two processes can still race between the two calls. */
export function withoutReplacing(fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge()) {
  const taken: string[] = [];
  const guarded: typeof fetch = async (input, init) => {
    if (!/\/api\/v1\/fs\/(?:move|copy)$/.test(String(input))) return fetcher(input, init);
    const { to } = JSON.parse(String(init?.body)) as { to: string };
    const query = new URLSearchParams({ path: to }).toString();
    const probe = await fetcher(resolveApiUrl(`/api/v1/fs/usage?${query}`, bridge), {
      method: "GET", credentials: init?.credentials, cache: "no-store",
      signal: init?.signal, headers: { Accept: "application/json" },
    });
    if (probe.status === 404) return fetcher(input, init);
    if (!probe.ok) return probe;
    taken.push(to.slice(to.lastIndexOf("/") + 1));
    return Response.json({ error: "exists" }, { status: 409 });
  };
  /** Explains the refusals so far, or null when nothing was in the way. */
  const reason = (): string | null => taken.length
    ? `Nothing was replaced. Already at the destination: ${taken.slice(0, 5).join(", ")}${taken.length > 5 ? ` and ${taken.length - 5} more` : ""}.`
    : null;
  return { fetcher: guarded, reason };
}

/** The message for the items of a batch that failed, or null when none did. */
export function refusal(verb: string, failed: readonly string[], guard: { reason: () => string | null }): string | null {
  return failed.length ? [`Could not ${verb}: ${failed.join(", ")}.`, guard.reason()].filter(Boolean).join(" ") : null;
}
