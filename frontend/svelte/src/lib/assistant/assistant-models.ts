import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";
import { ApiError, type AssistantModel } from "./assistant-api.ts";

export type HostModels = {
  models: AssistantModel[];
  /** The model this host is configured to use; empty when it cannot be determined. */
  defaultRef: string;
  /** At least one unexpired listing, even if every model is hidden. */
  providerReady: boolean;
};

const CONFIG_TIMEOUT_MS = 10_000;
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export type AlfaListing = {
  revision: string;
  status: "verified" | "unsupported" | "unverified" | "sample";
  models: string[];
  disabled: string[];
  expiresAt: number;
};

export function parseAlfaListing(input: unknown, id: string, offline: boolean): AlfaListing | undefined {
  if (!isRecord(input) || typeof input.revision !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return;
  const { revision, status, disabled, models, expiresAt } = input;
  const sample = offline && id === "demo" && status === "sample" && revision === "offline";
  if (!sample && (offline || id === "demo" || !/^[a-f0-9]{64}$/.test(revision))) return;
  const unavailable = { revision, models: [], disabled: [], expiresAt: 0 };
  if (status === "unsupported" || status === "unverified") return { ...unavailable, status };
  if (!sample && status !== "verified") return;
  const valid = (ids: unknown): ids is string[] => Array.isArray(ids) && ids.length <= 500 && ids.every(v =>
    typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,199}$/.test(v) && !v.includes(".."));
  if (!valid(models) || !valid(disabled) || disabled.some(v => !models.includes(v))
      || !models.length || (sample && models.some(v => v !== "alfa"))) return;
  if (!sample && (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= Date.now())) {
    return { ...unavailable, status: "unverified" };
  }
  return { revision, status: sample ? "sample" : "verified", models: [...new Set(models)], disabled: [...new Set(disabled)],
    expiresAt: sample ? 0 : Number(expiresAt) };
}

async function readHostConfig(signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge) {
  const response = await fetcher(resolveApiUrl("/api/config", bridge), {
    method: "GET", credentials: bridge.apiBaseOrigin ? "include" : "same-origin", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(CONFIG_TIMEOUT_MS)]),
    headers: { Accept: "application/json" },
  });
  const body: unknown = response.ok ? await response.json().catch(() => null) : null;
  if (!isRecord(body) || !Array.isArray(body.providers) || typeof body.provider !== "string") return null;
  if (body.disabledAlfaModels !== undefined && (!Array.isArray(body.disabledAlfaModels)
      || body.disabledAlfaModels.some(ref => typeof ref !== "string"))) return null;
  const models: AssistantModel[] = [];
  let providerReady = false;
  const rows = body.providers.filter(isRecord);
  for (const row of rows) {
    const provider = row.id;
    if (typeof provider !== "string" || rows.filter(other => other.id === provider).length !== 1) continue;
    const proof = parseAlfaListing(row.alfa, provider, body.offlineDemo === true);
    if (!proof || !(proof.status === "sample" || (row.hasKey === true && proof.status === "verified"))) continue;
    providerReady = true;
    for (const id of proof.models) {
      if (proof.disabled.includes(id)) continue;
      models.push({ provider, id, name: id, ref: provider + "/" + id, revision: proof.revision, expiresAt: proof.expiresAt });
    }
  }
  const model = typeof body.model === "string" ? body.model.trim() : "";
  return { models, providerReady, defaultRef: model && body.provider ? body.provider + "/" + model : "" };
}

/**
 * Retain an unavailable saved ref internally so it cannot redirect to another provider.
 * The composer shows a prompt to choose again and blocks sending until then.
 */
export function pickModel(saved: string, { models, defaultRef }: Pick<HostModels, "models" | "defaultRef">): string {
  if (!saved) return defaultRef ? (models.some(m => m.ref === defaultRef) ? defaultRef : "") : models[0]?.ref || "";
  if (models.some((m) => m.ref === saved)) return saved;
  const byId = models.filter((m) => m.id === saved);
  // A fully qualified retired ref must not match a different provider's nested ID.
  return !saved.includes("/") && byId.length === 1 ? byId[0]!.ref : saved;
}

/** Read one atomic account listing. Never use public catalog rows as evidence of access. */
export async function readHostModels(
  signal: AbortSignal, fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<HostModels> {
  const config = await readHostConfig(signal, fetcher, bridge);
  signal.throwIfAborted();
  if (!config) throw new ApiError("Could not verify connected providers. Refresh AI Models.", 502);
  return config;
}
