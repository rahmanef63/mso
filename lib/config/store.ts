import { expandOwnerStorePath } from "@/lib/owner-store-path.js";
import os from "os";
import path from "path";
import { envCredentialStore, PROVIDERS } from "@/lib/models";
import { DEFAULT_PROVIDER, defaultModelFor } from "@/lib/models/defaults";
import { mutateConfigFile, readConfigFile } from "./store-io";
import { connection, preferencePatch, StaleConnection, withCredentialEpochs } from "./alfa-access";
import type { CustomProviderConn, OAuthBundle, OsConfig } from "./store-types";

export type { CustomProviderConn, OAuthBundle, OsConfig } from "./store-types";

const OWNER_CONFIG_PATH = expandOwnerStorePath(process.env.OS_CONFIG_STORE ?? path.join(os.homedir(), ".mso", "config.json"));
const MULTIUSER_ROOT = expandOwnerStorePath(process.env.OS_MULTIUSER_ROOT ?? path.join(os.homedir(), ".mso", "users"));
const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const RESERVED_RECORD_KEYS = new Set(["__proto__", "prototype", "constructor"]);

export function safeTenantId(value: string): string {
  if (!TENANT_ID_RE.test(value) || RESERVED_RECORD_KEYS.has(value)) throw new Error("invalid tenant id");
  return value;
}

// owner (undefined) keeps the legacy single-file store — no migration. A named
// tenant resolves to <root>/<id>/config.json, contained under the multiuser root.
function configPath(tenant?: string): string {
  if (tenant === undefined) return OWNER_CONFIG_PATH;
  const id = safeTenantId(tenant);
  const resolved = path.resolve(MULTIUSER_ROOT, id, "config.json");
  const rel = path.relative(path.resolve(MULTIUSER_ROOT), resolved);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("invalid tenant id");
  return resolved;
}

export const DEFAULT_MODEL = defaultModelFor(DEFAULT_PROVIDER);
export { DEFAULT_PROVIDER };

export function safeProviderId(value: string): string {
  if (!PROVIDER_ID_RE.test(value) || RESERVED_RECORD_KEYS.has(value)) throw new Error("invalid provider id");
  return value;
}

// A model id is not free text: it is spliced into a provider request body and, on some
// providers, into a path. Nothing validated the model half of a `provider/model` ref — only the
// provider was checked — so a config value could carry anything into an outbound request.
// Deliberately permissive about the shapes real catalogues use (OpenRouter's `vendor/model`,
// `:free` suffixes, dots and underscores) and strict about everything else. Brackets are listed
// because 9router-style routers expose variant suffixes (`cx/gpt-6-astra[1m]`); a stored id that
// the regex rejected used to throw inside resolveModelRef and surface as a bogus
// `no_api_key:<provider>` 501, so a perfectly valid model looked like a missing credential.
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/[\]-]{0,199}$/;

export function safeModelId(value: string): string {
  if (!MODEL_ID_RE.test(value) || RESERVED_RECORD_KEYS.has(value) || value.includes("..")) {
    throw new Error("invalid model id");
  }
  return value;
}

function recordValue<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return Object.entries(record ?? {}).find(([name]) => name === key)?.[1];
}

function recordSet<T>(record: Record<string, T> | undefined, key: string, value: T): Record<string, T> {
  return Object.fromEntries([
    ...Object.entries(record ?? {}).filter(([name]) => name !== key),
    [key, value],
  ]);
}

function recordDelete<T>(record: Record<string, T> | undefined, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record ?? {}).filter(([name]) => name !== key));
}

/** Reads degrade to "nothing configured"; writes refuse a damaged store instead. */
export async function readConfig(tenant?: string, strict = false): Promise<OsConfig> {
  if (strict) return readConfigFile(configPath(tenant));
  try {
    return await readConfigFile(configPath(tenant));
  } catch {
    return {};
  }
}

async function mutateConfig(patch: (current: OsConfig) => OsConfig | Promise<OsConfig>, tenant?: string): Promise<void> {
  await mutateConfigFile(configPath(tenant), async current => withCredentialEpochs(current, await patch(current)));
}

export async function ownerConnection(cfg: OsConfig, provider: string) {
  const id = safeProviderId(provider);
  const fallback = isBuiltinProvider(id) && !cfg.keys?.[id] ? await envCredentialStore().getKey(undefined, id) : null;
  return connection(cfg, id, fallback);
}

export async function setAlfaModelEnabled(ref: string, enabled: boolean, revision: string): Promise<void> {
  const cut = ref.indexOf("/");
  const id = safeProviderId(ref.slice(0, cut));
  const fallback = isBuiltinProvider(id) ? await envCredentialStore().getKey(undefined, id) : null;
  await mutateConfig(current => preferencePatch(current, connection(current, id, fallback), ref.slice(cut + 1), enabled, revision));
}

// Compare inside the same queue as login and logout. A refresh for a previous
// connection cannot re-create a removed credential or overwrite a new one.
export async function commitCodexRefresh(expected: string, fresh: OAuthBundle): Promise<string> {
  const id = "openai-codex";
  let written = "";
  await mutateConfigFile(configPath(), current => {
    const before = connection(current, id);
    if (!before.bundle?.access || before.revision !== expected || !fresh.access
        || !Number.isFinite(fresh.expires) || fresh.expires <= Date.now()
        || (before.bundle?.accountId && fresh.accountId !== before.bundle.accountId)) throw new StaleConnection();
    const patch = withCredentialEpochs(current, { oauthTokens: recordSet(current.oauthTokens, id, fresh) });
    written = connection({ ...current, ...patch }, id).revision;
    return patch;
  });
  if (connection(await readConfig(undefined, true), id).revision !== written) throw new StaleConnection();
  return written;
}

export async function writeConfig(patch: OsConfig, tenant?: string): Promise<void> {
  await mutateConfig(() => patch, tenant);
}

export async function resolveModelRef(tenant?: string): Promise<string> {
  const c = await readConfig(tenant);
  const provider = safeProviderId(c.provider || DEFAULT_PROVIDER);
  // Validated here as well as at the parse boundary, because this is the path a stored config
  // takes into an outbound request. Throwing on a bad value is correct: the caller turns it into
  // a 400, and a model id that cannot be sent is not a model id.
  const model = safeModelId(c.model || defaultModelFor(provider));
  return `${provider}/${model}`;
}

export function hostCredentialStore() {
  const env = envCredentialStore();
  return {
    async getKey(tenant: string | undefined, provider: string) {
      const safe = safeProviderId(provider);
      const c = await readConfig(tenant);
      const fromFile = recordValue(c.keys, safe) ?? (safe === "anthropic" ? c.anthropicApiKey : undefined);
      if (fromFile) return fromFile;
      // Owner may fall back to process env (dev/single-tenant). A named tenant must
      // not inherit the host's env keys — it resolves only from its own file.
      return tenant === undefined ? env.getKey(tenant, safe) : null;
    },
    async setKey(tenant: string | undefined, provider: string, key: string) {
      const safe = safeProviderId(provider);
      await mutateConfig((c) => ({ keys: recordSet(c.keys, safe, key) }), tenant);
    },
    async deleteKey(tenant: string | undefined, provider: string) {
      const safe = safeProviderId(provider);
      await mutateConfig((c) => ({ keys: recordDelete(c.keys, safe) }), tenant);
    },
  };
}

export function slugifyProvider(name: string): string {
  let slug = "";
  let pendingDash = false;
  for (const ch of name.trim().toLowerCase()) {
    const alnum = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9");
    if (alnum) {
      if (pendingDash && slug) slug += "-";
      slug += ch;
      pendingDash = false;
    } else pendingDash = true;
    if (slug.length >= 40) break;
  }
  return slug ? safeProviderId(slug) : "";
}

export function isBuiltinProvider(slug: string): boolean {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, slug);
}

export async function selectedCustomConn(tenant?: string): Promise<CustomProviderConn | null> {
  const c = await readConfig(tenant);
  const provider = safeProviderId(c.provider || DEFAULT_PROVIDER);
  return recordValue(c.customProviders, provider) ?? null;
}

export async function upsertCustomProvider(slug: string, conn: CustomProviderConn, tenant?: string): Promise<void> {
  const safe = safeProviderId(slug);
  await mutateConfig((c) => ({ customProviders: recordSet(c.customProviders, safe, conn) }), tenant);
}

export async function removeCustomProvider(slug: string, tenant?: string): Promise<void> {
  const safe = safeProviderId(slug);
  await mutateConfig((c) => ({ customProviders: recordDelete(c.customProviders, safe) }), tenant);
}

export async function readOAuthBundle(slug: string, tenant?: string): Promise<OAuthBundle | null> {
  const safe = safeProviderId(slug);
  const c = await readConfig(tenant);
  return recordValue(c.oauthTokens, safe) ?? null;
}

export async function writeOAuthBundle(slug: string, bundle: OAuthBundle, tenant?: string): Promise<void> {
  const safe = safeProviderId(slug);
  await mutateConfig((c) => ({ oauthTokens: recordSet(c.oauthTokens, safe, bundle) }), tenant);
}

export async function removeOAuthBundle(slug: string, tenant?: string): Promise<void> {
  const safe = safeProviderId(slug);
  await mutateConfig((c) => ({ oauthTokens: recordDelete(c.oauthTokens, safe) }), tenant);
}
