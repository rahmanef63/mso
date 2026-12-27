import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { parseModelBinding } from "@/lib/ai/model-binding";
import type { OsConfig } from "./store-types";

// Proofs are short-lived, in-memory and owner-only. A restart needs explicit
// re-verification. Neither an environment variable nor the public registry is proof.
const processKey = randomBytes(32);
const listings = new Map<string, { revision: string; models: string[]; expiresAt: number }>();
const probes = new Map<string, string>();
const supported = ["openai", "anthropic", "openai-codex"];
const digest = (key: string | Buffer, data: unknown[]) =>
  createHmac("sha256", key).update(JSON.stringify(data)).digest("hex");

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
  const apiKey = cfg.keys?.[provider] || (provider === "anthropic" && cfg.anthropicApiKey) || envKey || "";
  const codex = provider === "openai-codex";
  const eligible = supported.includes(provider) && !cfg.customProviders?.[provider]
    && (codex ? !!bundle?.access && Number.isFinite(bundle.expires) && typeof bundle.accountId === "string"
      && !!bundle.accountId.trim() && bundle.accountId === bundle.accountId.trim() : !bundle && !!apiKey.trim());
  const revision = digest(processKey, [provider, cfg.alfaEpochs?.[provider], codex ? bundle : apiKey, eligible]);
  // This identifier is never returned by the config route. Only a keyed digest
  // under the local preferences seed is persisted, separate from the revision.
  const account = (seed: string) => digest(seed, [provider, codex ? bundle?.accountId : apiKey]);
  return { provider, revision, eligible, account, apiKey, bundle };
}
export type AlfaConnection = ReturnType<typeof connection>;

export function validPreferences(cfg: OsConfig): boolean {
  const strings = (v: unknown) => Array.isArray(v) && v.every(id => typeof id === "string");
  const prefs = cfg.alfaPreferences;
  return (cfg.disabledAlfaModels === undefined || strings(cfg.disabledAlfaModels))
    && (prefs === undefined || !!prefs && typeof prefs.seed === "string" && /^[a-f0-9]{64}$/.test(prefs.seed)
      && !!prefs.accounts && typeof prefs.accounts === "object" && !Array.isArray(prefs.accounts)
      && Object.values(prefs.accounts).every(strings));
}

function hidden(cfg: OsConfig, c: AlfaConnection) {
  const prefs = cfg.alfaPreferences;
  return prefs?.accounts[c.account(prefs.seed)] ?? cfg.disabledAlfaModels?.filter(ref => ref.startsWith(c.provider + "/")) ?? [];
}

export function alfaStatus(cfg: OsConfig, c: AlfaConnection) {
  const { revision, eligible, provider } = c;
  const hit = listings.get(provider);
  const verified = validPreferences(cfg) && eligible && hit?.revision === revision && hit.expiresAt > Date.now();
  if (!verified || !hit) return { revision, status: eligible ? "unverified" : "unsupported",
    models: [] as string[], disabled: [] as string[], expiresAt: 0 };
  const disabled = hidden(cfg, c);
  return { revision, status: "verified", models: [...hit.models], expiresAt: hit.expiresAt,
    disabled: hit.models.filter(id => disabled.includes(provider + "/" + id)) };
}

export function beginListing(c: AlfaConnection) {
  if (!c.eligible) throw new Error("Unsupported provider");
  const nonce = randomUUID();
  probes.set(c.provider, nonce);
  listings.delete(c.provider);
  return nonce;
}

export function finishListing(c: AlfaConnection, nonce: string, ids: string[]) {
  if (!c.eligible || probes.get(c.provider) !== nonce) return false;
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

export function allowed(cfg: OsConfig, c: AlfaConnection, model: string, revision: unknown) {
  const status = alfaStatus(cfg, c);
  return revision === c.revision && status.models.includes(model) && !status.disabled.includes(model);
}

export function preferencePatch(cfg: OsConfig, c: AlfaConnection, model: string, enabled: boolean, revision: string): OsConfig {
  if (!validPreferences(cfg)) throw new Error("Invalid model preferences");
  if (revision !== c.revision || !alfaStatus(cfg, c).models.includes(model)) throw new StaleConnection();
  const refs = new Set(hidden(cfg, c));
  const ref = c.provider + "/" + model;
  if (enabled) refs.delete(ref);
  else refs.add(ref);
  const seed = cfg.alfaPreferences?.seed ?? randomBytes(32).toString("hex");
  return { alfaPreferences: { seed, accounts: { ...cfg.alfaPreferences?.accounts, [c.account(seed)]: [...refs].sort() } } };
}

export class StaleConnection extends Error {}
