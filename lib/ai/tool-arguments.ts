import type { OaTool } from "./openai-stream";

/** Raised when running the call would execute something the model did not ask for. */
export class IncompleteToolCallError extends Error {
  constructor(name: string, reason: "output-limit" | "malformed") {
    super(reason === "output-limit"
      ? `The model reached its output limit while writing the ${name} call. The call was not run; ask for a smaller step.`
      : `The model sent unreadable arguments for ${name}. The call was not run; retry the request.`);
    this.name = "IncompleteToolCallError";
  }
}

/**
 * Parse streamed tool arguments without inventing a different call.
 *
 * `{}` is a safe stand-in only when the tool has required fields: the kernel then
 * refuses the call and the model can correct itself. A tool whose fields are all
 * optional would run with its defaults, so that turn stops instead.
 */
export function parseToolArguments(raw: unknown, name: string, tools?: OaTool[]): Record<string, unknown> {
  if (raw === undefined || raw === null || raw === "") return {};
  try {
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (parsed === null) return {};
    if (typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* Handled below together with non-object values. */ }
  const required = tools?.find((tool) => tool.name === name)?.input_schema?.required;
  if (Array.isArray(required) && required.length) return {};
  throw new IncompleteToolCallError(name, "malformed");
}
