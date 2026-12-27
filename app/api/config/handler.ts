import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { requireSession } from "@/lib/auth/require-session";
import {
  ownerConnection,
  setAlfaModelEnabled,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER,
  readConfig,
  writeConfig,
  hostCredentialStore,
  isBuiltinProvider,
  slugifyProvider,
  upsertCustomProvider,
  removeCustomProvider,
  removeOAuthBundle,
  safeProviderId,
} from "@/lib/config/store";
import { alfaStatus, StaleConnection, validPreferences } from "@/lib/config/alfa-access";
import { IS_DEMO } from "@/lib/demo";
import { PROVIDERS } from "@/lib/models";
import { defaultModelFor } from "@/lib/models/defaults";
import { errorMessage } from "@/lib/host/error-message";
import { resolveSafeProviderEndpoint } from "@/lib/host/ssrf";
import { assertConfigBody } from "./config-body";

// GET → masked config + the list of connected providers (built-in-with-key +
// custom). POST → set a built-in provider/model/key, OR add a custom provider.
// DELETE ?provider=slug → forget a provider (its key + custom wiring). Session-gated;
// raw keys never leave the server.

const mask = (k: string) => (k ? `${k.slice(0, 6)}…${k.slice(-4)}` : "");

export async function handleGetConfig(): Promise<Response> {
  if (!(await requireSession("owner"))) {
    return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const cfg = await readConfig(undefined, true).catch(() => null);
  if (!cfg || !validPreferences(cfg)) {
    return MsoResponse.json({ error: "Model preferences unavailable" }, { status: 503 });
  }
  const provider = cfg.provider || DEFAULT_PROVIDER;
  const keys = cfg.keys ?? {};
  const custom = cfg.customProviders ?? {};
  const oauth = cfg.oauthTokens ?? {};
  // Masked shows only a locally-stored key; hasApiKey also honours an env fallback.
  const stored = keys[provider] ?? (provider === "anthropic" ? cfg.anthropicApiKey : undefined) ?? "";
  const key = stored || (await hostCredentialStore().getKey(undefined, provider)) || "";

  const connected = Object.fromEntries(await Promise.all(Object.keys(PROVIDERS).map(async (id) =>
    [id, Boolean(await hostCredentialStore().getKey(undefined, id))] as const)));
  const ids = new Set([...Object.keys(keys), ...Object.keys(custom), ...Object.keys(oauth),
    ...Object.keys(connected).filter((id) => connected[id])]);
  const providers = await Promise.all([...ids].sort().map(async (id) => ({
    alfa: await alfaStatus(cfg, await ownerConnection(cfg, id)),
    id,
    kind: oauth[id] ? "oauth" : isBuiltinProvider(id) ? "builtin" : "custom",
    hasKey: !!keys[id] || !!oauth[id] || connected[id] === true,
    masked: oauth[id] ? "signed in" : mask(keys[id] ?? ""),
    baseUrl: custom[id]?.baseUrl,
    protocol: custom[id]?.protocol,
    models: custom[id]?.models,
  }))).catch(() => null);
  if (!providers) return MsoResponse.json({ error: "Model preferences unavailable" }, { status: 503 });

  return MsoResponse.json({
    provider,
    model: cfg.model || defaultModelFor(provider),
    hasApiKey: key.length > 0,
    apiKeyMasked: stored ? mask(stored) : "",
    providers,
    tokenSaver: cfg.tokenSaver ?? "off",
  });
}

export async function handlePostConfig(req: MsoRequest): Promise<Response> {
  if (!(await requireSession("owner"))) {
    return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await req.json();
    assertConfigBody(body);
  } catch {
    return MsoResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (body.alfaModel || body.alfaVerify) {
    if (IS_DEMO) return MsoResponse.json({ error: "Offline demo" }, { status: 403 });
    try {
      if (body.alfaVerify) {
        const { verifyAlfaListing } = await import("@/lib/ai/alfa-listing");
        await verifyAlfaListing(body.alfaVerify.provider, body.alfaVerify.revision);
      } else if (body.alfaModel) {
        await setAlfaModelEnabled(body.alfaModel.ref, body.alfaModel.enabled, body.alfaModel.revision);
      }
      return MsoResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof StaleConnection) return MsoResponse.json({ error: "Connection changed. Refresh AI Settings." }, { status: 409 });
      if (body.alfaVerify) return MsoResponse.json({ error: "No verified chat models. Check access and try again." }, { status: 503 });
      return MsoResponse.json({ error: "Model preferences unavailable" }, { status: 503 });
    }
  }

  // Token-saver-only update (independent of provider — don't touch the selection).
  if (typeof body.tokenSaver === "string" && !body.provider && !body.customProvider && body.apiKey === undefined) {
    const v = body.tokenSaver;
    await writeConfig({ tokenSaver: v === "caveman" || v === "ponytail" ? v : "off" });
    return MsoResponse.json({ ok: true });
  }

  // ── Add or edit a custom provider ───────────────────────────────────────────
  if (body.customProvider) {
    const c = body.customProvider;
    const slug = slugifyProvider(String(c.name ?? ""));
    if (!slug) return MsoResponse.json({ error: "Provider name is required" }, { status: 400 });
    if (isBuiltinProvider(slug) || slug === "openai-codex") {
      return MsoResponse.json({ error: `"${slug}" is a built-in provider — choose another name` }, { status: 400 });
    }
    const existing = (await readConfig()).customProviders?.[slug];
    // Editing an already-connected provider (adding models, changing protocol) must not
    // force the owner to paste the key again — they no longer have it, it only lives
    // server-side. A key is required only for the first connect.
    const key = c.apiKey?.trim() ?? "";
    if (!key && !existing) return MsoResponse.json({ error: "API key is required" }, { status: 400 });
    let safe: URL;
    try {
      safe = (await resolveSafeProviderEndpoint(String(c.baseURL ?? c.baseUrl ?? existing?.baseUrl ?? ""))).url;
    } catch (e) {
      return MsoResponse.json({ error: errorMessage(e) }, { status: 400 });
    }
    const protocol = c.protocol === "anthropic" ? "anthropic" : c.protocol === "openai" ? "openai" : existing?.protocol ?? "openai";
    // Omitted `models` keeps what is stored; an explicit array replaces it. Before this,
    // omitting the field wrote `models: []`, so any edit silently erased the model list.
    const models = c.models === undefined
      ? existing?.models
      : (c.models ?? []).map((m) => String(m).trim()).filter(Boolean);
    await upsertCustomProvider(slug, {
      baseUrl: safe.toString().replace(/\/$/, ""),
      protocol,
      ...(models?.length ? { models } : {}),
    });
    if (key) await hostCredentialStore().setKey(undefined, slug, key);
    if (body.select === false) return MsoResponse.json({ ok: true, slug, selected: false });
    const model = body.model?.trim() || models?.[0];
    if (model) await writeConfig({ provider: slug, model });
    return MsoResponse.json({ ok: true, slug, selected: Boolean(model) });
  }

  // ── Set a built-in provider / model / key ──────────────────────────────────
  const cfg = await readConfig();
  const provider = (body.provider ?? (body.anthropicApiKey !== undefined ? "anthropic" : cfg.provider) ?? DEFAULT_PROVIDER).trim();
  if (!isBuiltinProvider(provider) && provider !== "openai-codex" && !Object.hasOwn(cfg.customProviders ?? {}, provider)) {
    return MsoResponse.json({ error: "Unknown provider" }, { status: 400 });
  }
  if (body.select !== false) {
    const model = body.model?.trim() || (provider === cfg.provider ? cfg.model : undefined)
      || cfg.customProviders?.[provider]?.models?.[0] || (isBuiltinProvider(provider) ? defaultModelFor(provider) : undefined);
    if (!model) return MsoResponse.json({ error: "Select a model for this provider" }, { status: 400 });
    await writeConfig({ provider, model });
  }

  // Key routes through the per-provider store. Empty string clears it (incl. the
  // legacy anthropicApiKey alias) so a cleared key doesn't linger.
  const apiKey = body.apiKey ?? body.anthropicApiKey;
  if (typeof apiKey === "string") {
    const store = hostCredentialStore();
    if (apiKey.trim()) {
      await store.setKey(undefined, provider, apiKey.trim());
    } else {
      await store.deleteKey(undefined, provider);
      if (provider === "anthropic") await writeConfig({ anthropicApiKey: undefined });
    }
  }
  return MsoResponse.json({ ok: true });
}

export async function handleDeleteConfig(req: MsoRequest): Promise<Response> {
  if (!(await requireSession("owner"))) {
    return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const slug = new URL(req.url).searchParams.get("provider")?.trim();
  if (!slug) return MsoResponse.json({ error: "provider required" }, { status: 400 });
  try { safeProviderId(slug); } catch (error) {
    return MsoResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
  await hostCredentialStore().deleteKey(undefined, slug);
  await removeCustomProvider(slug);
  await removeOAuthBundle(slug);
  // Reset a deleted selection; the default provider may still need credentials.
  const cfg = await readConfig();
  if (cfg.provider === slug) await writeConfig({ provider: DEFAULT_PROVIDER, model: DEFAULT_MODEL });
  return MsoResponse.json({ ok: true });
}
