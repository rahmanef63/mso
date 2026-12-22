import { allows, type Scope } from "@/lib/capabilities/scope";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";

function minimalProp(raw: unknown, stripDescription: boolean): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { type: "string" };
  const obj = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof obj.type === "string") out.type = obj.type;
  if (Array.isArray(obj.enum)) out.enum = obj.enum;
  if (obj.items && typeof obj.items === "object") out.items = minimalProp(obj.items, true);
  if (!stripDescription && typeof obj.description === "string" && obj.description.length > 0) {
    out.description = obj.description.length > 90 ? `${obj.description.slice(0, 89)}…` : obj.description;
  }
  return Object.keys(out).length ? out : { type: "string" };
}

/** One tool-wide property must accept every value that any action declaring it accepts: a strict
 * client rejects a call against the advertised schema before the server can read it. */
function acceptedEnum(key: string, actions: readonly CapabilityActionSpec[]): unknown[] | undefined {
  const declared = actions.flatMap((act) => {
    const props = act.properties ?? {};
    return Object.hasOwn(props, key) ? [props[key] as { enum?: unknown }] : [];
  });
  if (!declared.length || declared.some((prop) => !Array.isArray(prop.enum))) return undefined;
  return [...new Set(declared.flatMap((prop) => prop.enum as unknown[]))];
}

export function visibleV3Actions(tool: CapabilityTool, callerScope?: Scope): CapabilityActionSpec[] {
  if (!tool.actions) return [];
  return Object.values(tool.actions).filter(
    (act) => !act.hiddenInDefault && (!callerScope || allows(callerScope, act.scope)),
  );
}

export function v3ToolVisibleForScope(tool: CapabilityTool, callerScope: Scope): boolean {
  if (!tool.v3 || !tool.actions) return allows(callerScope, tool.scope);
  return visibleV3Actions(tool, callerScope).length > 0;
}

export function projectV3InputSchema(
  tool: CapabilityTool,
  compact: boolean,
  callerScope?: Scope,
): { type: "object"; properties: Record<string, unknown>; required?: string[] } {
  const actions = visibleV3Actions(tool, callerScope);
  const properties: Record<string, unknown> = {};
  const baseProps = tool.inputSchema.properties ?? {};
  for (const [key, value] of Object.entries(baseProps)) {
    if (key === "action") continue;
    properties[key] = minimalProp(value, compact);
  }
  for (const act of actions) {
    const reqSet = new Set(act.required ?? []);
    for (const [key, value] of Object.entries(act.properties ?? {})) {
      if (key === "action" || key === "workflow_id" || key in properties) continue;
      if (compact && !reqSet.has(key)) continue;
      properties[key] = minimalProp(value, true);
    }
  }
  for (const [key, value] of Object.entries(properties) as Array<[string, Record<string, unknown>]>) {
    if (!Array.isArray(value.enum) || !actions.some((act) => Object.hasOwn(act.properties ?? {}, key))) continue;
    const accepted = acceptedEnum(key, actions);
    if (accepted) value.enum = accepted; else delete value.enum;
  }
  const actionEnum = actions.map((a) => a.action);
  const ordered: Record<string, unknown> = {
    action: {
      type: "string",
      enum: actionEnum,
      ...(!compact ? { description: "Action to execute." } : {}),
    },
    ...properties,
  };
  return {
    type: "object",
    properties: ordered,
    ...(tool.defaultAction ? {} : { required: ["action"] }),
  };
}

export function projectV3Annotations(tool: CapabilityTool, callerScope?: Scope) {
  const actions = visibleV3Actions(tool, callerScope);
  if (!actions.length) {
    return { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true };
  }
  const allRead = actions.every((a) => a.scope === "read" && a.risk === "read");
  const destructive = actions.some((a) => a.risk === "destructive" || a.annotations?.destructiveHint === true);
  const openWorld = actions.some((a) => a.annotations?.openWorldHint === true);
  const idempotent = allRead || actions.every((a) => a.annotations?.idempotentHint === true);
  return {
    readOnlyHint: allRead,
    destructiveHint: destructive,
    openWorldHint: openWorld,
    ...(idempotent ? { idempotentHint: true } : {}),
  };
}

export function projectV3Scopes(tool: CapabilityTool, callerScope?: Scope): Scope[] {
  const actions = visibleV3Actions(tool, callerScope);
  const seen = new Set<Scope>();
  for (const a of actions) seen.add(a.scope);
  return seen.size ? [...seen] : [tool.scope];
}
