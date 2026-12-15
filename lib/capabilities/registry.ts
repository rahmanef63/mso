import { scopeRank } from "./scope";
import type { CapabilityTool } from "./tool";
import type { CapabilityActionSpec, V3ToolDefinition } from "./v3-types";
import { resolveActionSpec, validateActionArgs } from "./action-validate";
import { V3ActionError } from "./response";

export interface CapabilityActionEntry {
  tool: CapabilityTool;
  actionName: string;
  spec: CapabilityActionSpec;
}

export interface CapabilityRegistry {
  getTool(name: string): CapabilityTool | undefined;
  listTools(): CapabilityTool[];
  listActions(): CapabilityActionEntry[];
  findByLegacyAlias(legacyName: string): CapabilityActionEntry | undefined;
  findById(id: string): CapabilityActionEntry | undefined;
  search(query: string): CapabilityActionEntry[];
}

export function defineV3Tool(config: V3ToolDefinition): CapabilityTool {
  if (!config.actions.length) throw new Error(`${config.name}: at least one action is required`);
  const seenActions = new Set<string>();
  const seenIds = new Set<string>();
  const actionMap: Record<string, CapabilityActionSpec> = Object.create(null) as Record<string, CapabilityActionSpec>;
  for (const action of config.actions) {
    if (!action.action || !action.id) throw new Error(`${config.name}: action and id are required`);
    if (seenActions.has(action.action)) throw new Error(`${config.name}: duplicate action "${action.action}"`);
    if (seenIds.has(action.id)) throw new Error(`${config.name}: duplicate capability id "${action.id}"`);
    seenActions.add(action.action);
    seenIds.add(action.id);
    actionMap[action.action] = action;
  }
  const scope = config.actions.reduce(
    (lowest, action) => (scopeRank(action.scope) < scopeRank(lowest) ? action.scope : lowest),
    config.actions[0].scope,
  );
  const allRead = config.actions.every((action) => action.risk === "read" && action.scope === "read");
  const destructive = config.actions.some(
    (action) => action.risk === "destructive" || action.annotations?.destructiveHint === true,
  );
  const openWorld = config.actions.some((action) => action.annotations?.openWorldHint === true);
  const idempotent = allRead || config.actions.every((action) => action.annotations?.idempotentHint === true);
  const annotations = {
    ...(allRead ? { readOnlyHint: true } : {}),
    ...(idempotent ? { idempotentHint: true } : {}),
    ...(destructive ? { destructiveHint: true } : {}),
    ...(openWorld ? { openWorldHint: true } : {}),
  };
  const visible = config.actions.filter((action) => !action.hiddenInDefault).map((action) => action.action);
  const inputSchema = {
    type: "object" as const,
    properties: {
      ...config.properties,
      action: { type: "string", enum: visible, description: "Action to run on this capability tool." },
    },
    required: config.defaultAction ? [] : ["action"],
  };
  const tool: CapabilityTool = {
    name: config.name,
    title: config.title,
    description: config.description,
    category: config.category,
    v3: true,
    ...(config.defaultAction ? { defaultAction: config.defaultAction } : {}),
    scope,
    inputSchema,
    annotations,
    actions: actionMap,
    ...(config.meta ? { meta: config.meta } : {}),
    ...(config.result ? { result: config.result } : {}),
    async run(args, context) {
      const resolved = resolveActionSpec(tool, args);
      if (!resolved.ok) throw new V3ActionError(resolved.errorCode, resolved.message, { protocolError: true });
      const valid = validateActionArgs(resolved.spec, args);
      if (!valid.ok) throw new V3ActionError(valid.errorCode, valid.message, { protocolError: true });
      return resolved.spec.run(args, context);
    },
  };
  return tool;
}

function scoreEntry(entry: CapabilityActionEntry, tokens: string[]): number {
  const id = entry.spec.id.toLowerCase();
  const action = entry.actionName.toLowerCase();
  const toolName = entry.tool.name.toLowerCase();
  const description = entry.spec.description.toLowerCase();
  const category = (entry.tool.category ?? "").toLowerCase();
  const aliases = (entry.spec.legacyAliases ?? []).map((alias) => alias.toLowerCase());
  let score = 0;
  for (const token of tokens) {
    if (id === token) score += 12; else if (id.includes(token)) score += 6;
    if (action === token) score += 8; else if (action.includes(token)) score += 4;
    if (toolName === token) score += 6; else if (toolName.includes(token)) score += 3;
    if (aliases.includes(token)) score += 7; else if (aliases.some((alias) => alias.includes(token))) score += 3;
    if (description.includes(token)) score += 2;
    if (category.includes(token)) score += 1;
  }
  return score;
}

export function createCapabilityRegistry(tools: readonly CapabilityTool[]): CapabilityRegistry {
  const toolMap = new Map<string, CapabilityTool>();
  const entries: CapabilityActionEntry[] = [];
  const byId = new Map<string, CapabilityActionEntry>();
  const byAlias = new Map<string, CapabilityActionEntry>();
  for (const tool of tools) {
    if (toolMap.has(tool.name)) throw new Error(`duplicate tool name: ${tool.name}`);
    toolMap.set(tool.name, tool);
    if (!tool.actions) continue;
    for (const [actionName, spec] of Object.entries(tool.actions)) {
      if (!spec) continue;
      if (byId.has(spec.id)) throw new Error(`duplicate capability id: ${spec.id}`);
      const entry: CapabilityActionEntry = { tool, actionName, spec };
      entries.push(entry);
      byId.set(spec.id, entry);
      for (const alias of spec.legacyAliases ?? []) {
        if (!alias) continue;
        const existing = byAlias.get(alias);
        if (existing && existing.spec.id !== spec.id) throw new Error(`duplicate legacy alias: ${alias}`);
        byAlias.set(alias, entry);
      }
    }
  }
  return {
    getTool: (name) => toolMap.get(name),
    listTools: () => [...toolMap.values()],
    listActions: () => [...entries],
    findByLegacyAlias: (legacyName) => byAlias.get(legacyName),
    findById: (id) => byId.get(id),
    search(query) {
      const tokens = query.toLowerCase().split(/\s+/).map((token) => token.trim()).filter(Boolean);
      if (!tokens.length) return [...entries].sort((a, b) => a.spec.id.localeCompare(b.spec.id));
      return entries
        .map((entry) => ({ entry, score: scoreEntry(entry, tokens) }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score || a.entry.spec.id.localeCompare(b.entry.spec.id))
        .map((row) => row.entry);
    },
  };
}
