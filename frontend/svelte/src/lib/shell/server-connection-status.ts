import { ApiError, readStats } from "../host-api.ts";

export type ServerConnectionProbe =
  | { kind: "checking" }
  | { kind: "verified"; checkedAt: number }
  | { kind: "unavailable"; accessDenied: boolean };

export async function checkServerConnection(
  signal: AbortSignal,
  fetcher?: typeof fetch,
): Promise<ServerConnectionProbe> {
  try {
    await readStats(signal, fetcher);
    signal.throwIfAborted();
    return { kind: "verified", checkedAt: Date.now() };
  } catch (error) {
    signal.throwIfAborted();
    return {
      kind: "unavailable",
      accessDenied: error instanceof ApiError && (error.status === 401 || error.status === 403),
    };
  }
}
