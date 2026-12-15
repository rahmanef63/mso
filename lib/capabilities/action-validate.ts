import type { CapabilityTool } from "./tool";
import type { CapabilityActionSpec, V3ErrorCode } from "./v3-types";

const hasOwn = (object: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(object, key);

function resolveFail(errorCode: V3ErrorCode, message: string) {
  return { ok: false as const, code: -32602, errorCode, message };
}

export type ResolveActionSpecResult =
  | { ok: true; spec: CapabilityActionSpec; actionName: string }
  | { ok: false; code: number; errorCode: V3ErrorCode; message: string };

export function resolveActionSpec(
  tool: CapabilityTool,
  args: Record<string, unknown>,
): ResolveActionSpecResult {
  const actions = tool.actions;
  if (!actions) return resolveFail("INVALID_ACTION", `${tool.name} does not declare actions`);
  const visible = Object.keys(actions).filter((name) => actions[name] && !actions[name].hiddenInDefault);
  const hint = visible.length ? ` (one of: ${visible.join(", ")})` : "";
  const raw = args.action;
  if (raw === undefined) {
    const fallback = tool.defaultAction;
    if (fallback !== undefined && hasOwn(actions, fallback)) {
      const spec = actions[fallback];
      if (spec) return { ok: true, spec, actionName: fallback };
    }
    return resolveFail("MISSING_ARGUMENT", `${tool.name} needs { action }${hint}`);
  }
  if (typeof raw !== "string") return resolveFail("INVALID_ACTION", `${tool.name} action must be a string${hint}`);
  if (!hasOwn(actions, raw)) return resolveFail("INVALID_ACTION", `${tool.name}: unknown action "${raw}"${hint}`);
  const spec = actions[raw];
  if (!spec) return resolveFail("INVALID_ACTION", `${tool.name}: unknown action "${raw}"${hint}`);
  return { ok: true, spec, actionName: raw };
}

export type ValidateActionArgsResult =
  | { ok: true }
  | { ok: false; errorCode: V3ErrorCode; message: string };

function checkSchemaValue(key: string, schema: Record<string, unknown>, value: unknown): string | undefined {
  const type = schema.type;
  if (type === "string" && typeof value !== "string") return `${key} must be a string`;
  if (type === "number" && (typeof value !== "number" || !Number.isFinite(value))) return `${key} must be a number`;
  if (type === "integer" && (typeof value !== "number" || !Number.isInteger(value))) return `${key} must be an integer`;
  if (type === "boolean" && typeof value !== "boolean") return `${key} must be a boolean`;
  if (type === "array" && !Array.isArray(value)) return `${key} must be an array`;
  if (type === "object" && (!value || typeof value !== "object" || Array.isArray(value))) return `${key} must be an object`;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return `${key} must be one of: ${schema.enum.map(String).join(", ")}`;
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) return `${key} must be >= ${schema.minimum}`;
    if (typeof schema.maximum === "number" && value > schema.maximum) return `${key} must be <= ${schema.maximum}`;
  }
  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) return `${key} must be at least ${schema.minLength} characters`;
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return `${key} must be at most ${schema.maxLength} characters`;
  }
  return undefined;
}

export function validateActionArgs(
  spec: CapabilityActionSpec,
  args: Record<string, unknown>,
): ValidateActionArgsResult {
  const props = (spec.properties ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const invalid = (errorCode: V3ErrorCode, message: string) => ({ ok: false as const, errorCode, message });
  if (spec.allowedKeys) {
    const allowed = new Set(spec.allowedKeys);
    for (const key of Object.keys(args)) {
      if (key === "action" || key === "workflow_id") continue;
      if (!allowed.has(key)) return invalid("INVALID_ARGUMENT", `${spec.id}: unexpected argument "${key}"`);
    }
  }
  for (const key of spec.required ?? []) {
    if (!hasOwn(args, key) || args[key] === undefined || args[key] === null) {
      return invalid("MISSING_ARGUMENT", `${spec.id} needs { ${key} }`);
    }
    const schema = props[key];
    if (schema?.type === "string" && args[key] === "") {
      return invalid("INVALID_ARGUMENT", `${spec.id}: ${key} must be a non-empty string`);
    }
  }
  for (const key of Object.keys(args)) {
    if (key === "action" || key === "workflow_id") continue;
    const schema = props[key];
    if (!schema || args[key] === undefined) continue;
    const issue = checkSchemaValue(key, schema, args[key]);
    if (issue) return invalid("INVALID_ARGUMENT", `${spec.id}: ${issue}`);
  }
  return { ok: true };
}
