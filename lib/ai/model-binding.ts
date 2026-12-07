/**
 * Parse the `provider/model` ref the assistant composer sends.
 *
 * The route used to ignore `body.model` entirely and always stream the configured
 * default, which made the model picker a dead control. The binding is validated
 * here rather than in `prepareSelectedModel` because that function throws a plain
 * `Error` for a bad provider id, which the route would have reported as a 502
 * provider outage instead of a 400 client mistake.
 *
 * The split is on the FIRST slash: model ids legitimately contain slashes
 * (`ollama-cloud/deepseek-v4.1-flash:1017`), provider ids do not.
 */
export type ModelBinding = { provider: string; model: string };

export class InvalidModelBindingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidModelBindingError";
  }
}

const PROVIDER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// Mirrors MODEL_ID_RE in lib/config/store.ts so a ref accepted here cannot be
// rejected later by safeModelId during resolution.
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,199}$/;

export function parseModelBinding(raw: unknown): ModelBinding | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") throw new InvalidModelBindingError("model must be a string");
  const ref = raw.trim();
  if (!ref) return undefined;
  const cut = ref.indexOf("/");
  if (cut <= 0 || cut === ref.length - 1) {
    throw new InvalidModelBindingError("model must be provider/model");
  }
  const provider = ref.slice(0, cut);
  const model = ref.slice(cut + 1);
  if (!PROVIDER_RE.test(provider)) throw new InvalidModelBindingError("invalid provider id");
  if (!MODEL_RE.test(model) || model.includes("..")) throw new InvalidModelBindingError("invalid model id");
  return { provider, model };
}
