import { randomBytes, randomUUID } from "node:crypto";
import { parseModelBinding } from "@/lib/ai/model-binding";
import { accountKeys, currentRevision, revisionFor, supported } from "./alfa-identity";
import type { OsConfig } from "./store-types";

// Proofs are short-lived, in-memory and owner-only. A restart needs explicit
// re-verification. Neither an environment variable nor the public registry is proof.
const listings = new Map<string, { revision: string; models: string[]; expiresAt: number }>();
const probes = new Map<string, string>();

export function withCredentialEpochs(current: OsConfig, patch: OsConfig): OsConfig {
  if (!("keys" in patch || "oauthTokens" in patch || "customProviders" in patch || "anthropicApiKey" in patch)) return patch;
  const next = { ...current, ...patch };
  const epochs = { ...current.alfaEpochs };
  for (const id of supported) {
    if (current.keys?.[id] !== next.keys?.[id] || current.oauthTokens?.[id] !== next.oauthTokens?.[id]
        || current.customProviders?.[id] !== next.customProviders?.[id]
        || (id === "anthropic" && current.anthropicApiKey !== next.anthropicApiKey)) epochs[id] = randomUUID();
  }
  return { ...patch, alfaEpochs: epochs };
}

export function connection(cfg: OsConfig, provider: string, envKey?: string | null) {
  const bundle = cfg.oauthTokens?.[provider];
  const key = cfg.keys?.[provider] || (provider === "anthropic" && cfg.anthropicApiKey) || envKey || "";
  const apiKey = typeof key === "string" ? key : "";
  const codex = provider === "openai-codex";
  const eligible = supported.some(id => id === provider) && !cfg.customProviders?.[provider]
    && (codex ? typeof bundle?.access === "string" && !!bundle.access.trim() && Number.isFinite(bundle.expires)
      && typeof bundle.accountId === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(bundle.accountId)
      : !bundle && !!apiKey.trim());
  const revision = revisionFor(provider, [cfg.alfaEpochs?.[provider], codex ? bundle : apiKey, eligible]);
  const identity = codex ? bundle?.accountId ?? "" : apiKey;
  const account = (seed: string, accounts: Record<string, string[]>) =>
    accountKeys(provider, revision, identity, seed, accounts);
  return { provider, revision, eligible, account, apiKey, bundle };
}
export type AlfaConnection = ReturnType<typeof connection>;

export function validPreferences(cfg: OsConfig): boolean {
  const strings = (v: unknown) => Array.isArray(v) && v.every(id => typeof id === "string");
  const prefs = cfg.alfaPreferences;
  return (cfg.disabledAlfaModels === undefined || strings(cfg.disabledAlfaModels))
    && (prefs === undefined || !!prefs && typeof prefs.seed === "string" && /^[a-f0-9]{64}$/.test(prefs.seed)
      && !!prefs.accounts && typeof prefs.accounts === "object" && !Array.isArray(prefs.accounts)
      && Object.entries(prefs.accounts).every(([key, refs]) => /^(?:s1:)?[a-f0-9]{64}$/.test(key) && strings(refs)));
}

function verified(cfg: OsConfig, c: AlfaConnection) {
  const hit = listings.get(c.provider);
  return validPreferences(cfg) && c.eligible && currentRevision(c.provider, c.revision)
    && hit?.revision === c.revision && hit.expiresAt > Date.now() ? hit : undefined;
}

const defaults = (cfg: OsConfig, provider: string) =>
  cfg.disabledAlfaModels?.filter(ref => ref.startsWith(provider + "/")) ?? [];

export async function alfaStatus(cfg: OsConfig, c: AlfaConnection) {
  const { revision, eligible, provider } = c;
  const hit = verified(cfg, c);
  const empty = { revision, status: eligible ? "unverified" : "unsupported",
    models: [] as string[], disabled: [] as string[], expiresAt: 0 };
  if (!hit) return empty;
  const prefs = cfg.alfaPreferences;
  let disabled = defaults(cfg, provider);
  if (prefs) {
    const { id, legacy } = await c.account(prefs.seed, prefs.accounts);
    if (hit !== verified(cfg, c)) return empty;
    disabled = prefs.accounts[legacy ?? id] ?? disabled;
  }
  return { revision, status: "verified", models: [...hit.models], expiresAt: hit.expiresAt,
    disabled: hit.models.filter(id => disabled.includes(provider + "/" + id)) };
}

export function beginListing(c: AlfaConnection) {
  if (!c.eligible || !currentRevision(c.provider, c.revision)) throw new Error("Unsupported provider");
  const nonce = randomUUID();
  probes.set(c.provider, nonce);
  listings.delete(c.provider);
  return nonce;
}

export function finishListing(c: AlfaConnection, nonce: string, ids: string[]) {
  if (!c.eligible || !currentRevision(c.provider, c.revision) || probes.get(c.provider) !== nonce) return false;
  probes.delete(c.provider);
  const models = [...new Set(ids.filter(id => {
    if (typeof id !== "string" || !id || id !== id.trim()) return false;
    try { if (!parseModelBinding(c.provider + "/" + id)) return false; } catch { return false; }
    // The OpenAI model index includes embeddings, audio and image models.
    if (c.provider === "openai") return /^(gpt-[4-9](?:[o.-]|$)|o[1-9](?:-|$))/.test(id)
      && !/audio|realtime|transcribe|image|tts|search|codex|deep-research|instruct|pro(?:-|$)/.test(id);
    return c.provider === "openai-codex" || id.startsWith("claude-");
  }))].slice(0, 500);
  const expiresAt = Math.min(Date.now() + 300_000, c.bundle?.expires ?? Infinity);
  if (!models.length || expiresAt <= Date.now()) return false;
  listings.set(c.provider, { revision: c.revision, models, expiresAt });
  return true;
}

export async function allowed(cfg: OsConfig, c: AlfaConnection, model: string, revision: unknown) {
  const hit = verified(cfg, c);
  if (!hit || revision !== c.revision) return false;
  const status = await alfaStatus(cfg, c);
  return hit === verified(cfg, c) && status.models.includes(model) && !status.disabled.includes(model);
}

export async function preferencePatch(cfg: OsConfig, c: AlfaConnection, model: string, enabled: boolean, revision: string): Promise<OsConfig> {
  if (!validPreferences(cfg)) throw new Error("Invalid model preferences");
  const hit = verified(cfg, c);
  if (revision !== c.revision || !hit?.models.includes(model)) throw new StaleConnection();
  const seed = cfg.alfaPreferences?.seed ?? randomBytes(32).toString("hex");
  const accounts = { ...cfg.alfaPreferences?.accounts };
  const { id, legacy } = await c.account(seed, accounts);
  if (hit !== verified(cfg, c)) throw new StaleConnection();
  const refs = new Set(accounts[legacy ?? id] ?? defaults(cfg, c.provider));
  if (legacy) delete accounts[legacy];
  const ref = c.provider + "/" + model;
  if (enabled) refs.delete(ref);
  else refs.add(ref);
  accounts[id] = [...refs].sort();
  return { alfaPreferences: { seed, accounts } };
}

export class StaleConnection extends Error {}
