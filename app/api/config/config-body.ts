import { parseModelBinding } from "@/lib/ai/model-binding";
import { safeProviderId, slugifyProvider } from "@/lib/config/store";

type CustomBody = {
  name?: string;
  baseURL?: string;
  baseUrl?: string;
  apiKey?: string;
  protocol?: "anthropic" | "openai";
  models?: string[];
};

type ConfigBody = {
  apiKey?: string;
  anthropicApiKey?: string;
  model?: string;
  provider?: string;
  customProvider?: CustomBody;
  tokenSaver?: string;
  alfaModel?: { ref: string; enabled: boolean; revision: string };
  alfaVerify?: { provider: string; revision: string };
  // Existing callers select by default. The models add CLI sends false.
  select?: boolean;
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const optionalString = (value: unknown): value is string | undefined => value === undefined || typeof value === "string";
const revision = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

/** Validate the owner's JSON before resolving a provider, verifying access or writing credentials. */
export function assertConfigBody(body: unknown): asserts body is ConfigBody {
  if (!record(body)
    || ![body.apiKey, body.anthropicApiKey, body.tokenSaver].every(optionalString)
    || !optionalString(body.provider)
    || (body.select !== undefined && typeof body.select !== "boolean")
    || (body.model !== undefined && (typeof body.model !== "string" || !body.model.trim()))) {
    throw new Error("invalid");
  }

  // Each account operation is exclusive, including its nested fields.
  if (body.alfaVerify !== undefined) {
    const entry = body.alfaVerify;
    if (Object.keys(body).length !== 1 || !record(entry) || Object.keys(entry).length !== 2
      || typeof entry.provider !== "string" || !revision(entry.revision)) {
      throw new Error("invalid");
    }
    safeProviderId(entry.provider);
  }
  if (body.alfaModel !== undefined) {
    const entry = body.alfaModel;
    if (Object.keys(body).length !== 1 || !record(entry) || Object.keys(entry).length !== 3
      || typeof entry.enabled !== "boolean" || !revision(entry.revision)
      || typeof entry.ref !== "string" || entry.ref.trim() !== entry.ref) {
      throw new Error("invalid");
    }
    const binding = parseModelBinding(entry.ref);
    if (!binding) throw new Error("invalid");
    safeProviderId(binding.provider);
  }

  if (body.provider !== undefined) safeProviderId(body.provider.trim());
  if (body.customProvider !== undefined) {
    const c = body.customProvider;
    if (!record(c) || !optionalString(c.name) || ![c.baseURL, c.baseUrl, c.apiKey].every(optionalString)
      || (c.protocol !== undefined && c.protocol !== "anthropic" && c.protocol !== "openai")
      || (c.models !== undefined && (!Array.isArray(c.models) || c.models.some(m => typeof m !== "string")))) {
      throw new Error("invalid");
    }
    slugifyProvider(c.name ?? "");
  }
}
