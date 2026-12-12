import { safeModelId, safeProviderId } from "@/lib/config/store";
import { PROVIDERS } from "@/lib/models";

/**
 * Optional exact model selection for subagents.
 *
 * A caller may ask a subagent to run on one specific model instead of inheriting
 * the session's selected model. The request is verified **before** any model is
 * prepared, so an unavailable or unverifiable id is refused rather than quietly
 * falling back to the session default — a silent fallback is the failure mode
 * this exists to prevent.
 *
 * What "verified" means per provider, and nothing more:
 *   - `openai-codex`: the id must appear in the authenticated account's own model
 *     list (`/models` on the Codex endpoint with the owner's OAuth bundle). That
 *     is account entitlement, not a guess from a catalog.
 *   - a configured custom provider: the id must appear in the `models` list the
 *     owner declared for it in the runtime config.
 *   - any other built-in provider: there is no offline entitlement source here,
 *     so the request is refused as unverifiable rather than assumed available.
 *
 * No model id is hardcoded, aliased or defaulted, and no credential is sent
 * anywhere new: Codex verification reuses the owner's existing bundle against the
 * existing endpoint.
 */

export type SubagentModelBinding = { provider: string; model: string };

export class SubagentModelBindingError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
    this.name = "SubagentModelBindingError";
  }
}

export type ModelBindingDeps = {
  /** Custom providers from the runtime config (only `models` is consulted). */
  readCustomProviders: () => Promise<Record<string, { models?: string[] }> | undefined>;
  /** OAuth bundle for a provider, or null when the account is not linked. */
  readOAuthBundle: (provider: string) => Promise<unknown | null>;
  /** Model ids the authenticated provider account may use. */
  listCodexModels: (bundle: unknown) => Promise<string[]>;
};

/** The provider whose entitlement list can be read from the owner's own account. */
export const CODEX_PROVIDER = "openai-codex";

const blank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");
const supplied = (value: unknown) => value !== undefined;

/**
 * Resolve an optional requested model binding.
 *
 * Returns `undefined` only when the caller supplied **neither** field, which is
 * the existing behaviour: the subagent inherits the session's selected model.
 *
 * Absence is defined strictly as `undefined`, i.e. the field was not supplied at
 * all. Anything actually sent — a blank string, whitespace, `null`, a number — is
 * a malformed request and fails, because treating it as omission would let a
 * caller who asked for a specific model silently receive the session default
 * instead. The MCP dispatcher does not type-check optional properties, so this
 * is the layer that has to.
 */
export async function resolveExplicitModelBinding(
  raw: { model?: unknown; provider?: unknown },
  deps: ModelBindingDeps
): Promise<SubagentModelBinding | undefined> {
  const hasModel = supplied(raw.model);
  const hasProvider = supplied(raw.provider);
  // Neither field was sent: inherit the session model, exactly as before.
  if (!hasModel && !hasProvider) return undefined;
  // Half a binding is a caller mistake, not a request to fall back.
  if (hasModel !== hasProvider) throw new SubagentModelBindingError("model_binding_incomplete");
  // Supplied but not a usable string: malformed, never omission.
  if (typeof raw.model !== "string" || typeof raw.provider !== "string") {
    throw new SubagentModelBindingError("invalid_model_binding");
  }
  if (blank(raw.model) || blank(raw.provider)) throw new SubagentModelBindingError("invalid_model_binding");

  let model: string;
  let provider: string;
  try {
    model = safeModelId((raw.model as string).trim());
    provider = safeProviderId((raw.provider as string).trim());
  } catch {
    throw new SubagentModelBindingError("invalid_model_binding");
  }

  if (provider === CODEX_PROVIDER) {
    const bundle = await deps.readOAuthBundle(provider);
    if (!bundle) throw new SubagentModelBindingError(`model_binding_unavailable:${provider}:no_oauth_account`);

    const available = await deps.listCodexModels(bundle);
    // An empty list is indistinguishable from an unreachable upstream, so it is
    // reported as unverifiable rather than as "this model does not exist".
    if (available.length === 0) throw new SubagentModelBindingError(`model_unverifiable:${provider}:no_model_list`);
    if (!available.includes(model)) throw new SubagentModelBindingError(`unknown_model:${provider}:${model}`);
    return { provider, model };
  }

  const custom = (await deps.readCustomProviders())?.[provider];
  if (!custom) {
    // The registry is a literal type; widen it for the membership check.
    const known: Readonly<Record<string, unknown>> = PROVIDERS;
    if (known[provider]) throw new SubagentModelBindingError(`model_unverifiable:${provider}:no_model_list`);
    throw new SubagentModelBindingError(`unknown_provider:${provider}`);
  }

  const declared = custom.models ?? [];
  if (declared.length === 0) throw new SubagentModelBindingError(`model_unverifiable:${provider}:no_declared_models`);
  if (!declared.includes(model)) throw new SubagentModelBindingError(`unknown_model:${provider}:${model}`);
  return { provider, model };
}
