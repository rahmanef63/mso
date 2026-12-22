import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";
import { ApiError, readModels, type AssistantModel } from "./assistant-api.ts";

export type HostModels = {
  models: AssistantModel[];
  /** The model this host is configured to use; empty when it cannot be determined. */
  defaultRef: string;
  /** False only when the host positively reports that no AI provider is connected. */
  providerReady: boolean;
};

const CONFIG_TIMEOUT_MS = 10_000;
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

async function readHostConfig(signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge) {
  const response = await fetcher(resolveApiUrl("/api/config", bridge), {
    method: "GET", credentials: bridge.apiBaseOrigin ? "include" : "same-origin", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(CONFIG_TIMEOUT_MS)]),
    headers: { Accept: "application/json" },
  });
  const body: unknown = response.ok ? await response.json().catch(() => null) : null;
  if (!isRecord(body) || !Array.isArray(body.providers) || typeof body.provider !== "string") return null;
  const connected = body.providers.filter(isRecord)
    .filter((p) => typeof p.id === "string" && (p.hasKey === true || p.kind === "custom"))
    .map((p) => String(p.id));
  if (body.hasApiKey === true && !connected.includes(body.provider)) connected.unshift(body.provider);
  const model = typeof body.model === "string" ? body.model.trim() : "";
  return { connected, defaultRef: model && connected.includes(body.provider) ? `${body.provider}/${model}` : "" };
}

/**
 * A saved ref survives a catalog refresh even when the new list (another provider, a
 * custom endpoint that changed) no longer offers it: it is the model the route actually
 * streams, so rewriting it here would switch providers behind the owner's back. A bare id
 * from an older snapshot is upgraded to its canonical ref, because the route requires
 * `provider/model`. When two providers expose the same bare id there is no evidence which
 * one the owner meant, so it stays and the route answers an explicit error.
 */
export function pickModel(saved: string, { models, defaultRef }: Pick<HostModels, "models" | "defaultRef">): string {
  if (!saved) return defaultRef || models[0]?.ref || "";
  if (models.some((m) => m.ref === saved)) return saved;
  const byId = models.filter((m) => m.id === saved);
  return byId.length === 1 ? byId[0]!.ref : saved;
}

/**
 * Offers only models the host can actually call. The unfiltered catalog lists every
 * known provider, so its first entry is usually one this host holds no key for.
 */
export async function readHostModels(
  signal: AbortSignal, fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<HostModels> {
  const config = await readHostConfig(signal, fetcher, bridge);
  signal.throwIfAborted();
  if (!config) return { models: await readModels(signal, fetcher, bridge), defaultRef: "", providerReady: true };
  if (!config.connected.length) return { models: [], defaultRef: "", providerReady: false };
  const lists = await Promise.allSettled(config.connected.map((id) => readModels(signal, fetcher, bridge, id)));
  const failed = lists.find((list) => list.status === "rejected");
  if (failed && lists.every((list) => list.status === "rejected")) {
    throw failed.reason instanceof ApiError ? failed.reason : new ApiError("Could not load models. Check the backend and retry.", 502);
  }
  const byRef = new Map(lists.flatMap((list) => list.status === "fulfilled" ? list.value : []).map((m) => [m.ref, m]));
  return { models: [...byRef.values()], defaultRef: config.defaultRef, providerReady: true };
}
