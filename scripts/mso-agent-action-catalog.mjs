// One canonical intent vocabulary for both legacy names and consolidated MCP
// actions. Only server-projected actions may contribute aliases to this turn.
export function catalogIndex(tools) {
  const index = new Map(tools.map(tool => [String(tool.name), tool]));
  for (const tool of tools) {
    for (const entry of tool.cliActions ?? []) {
      if (entry.canonicalTool && !index.has(entry.canonicalTool)) index.set(entry.canonicalTool, entry);
    }
  }
  return index;
}

export function toolForCall(tool, input) {
  if (!tool?.cliActions) return tool;
  const action = input?.action === undefined ? tool.defaultAction : input.action;
  const entry = tool.cliActions.find(row => row.action === action);
  if (!entry) return undefined;
  return { ...tool, actionName: entry.action, scope: entry.scope, approvalRequired: entry.scope !== "read", canonicalTool: entry.canonicalTool };
}

export function callLabel(tool, input) {
  const call = toolForCall(tool, input);
  const name = String(tool?.name || "tool");
  return call?.actionName ? name + "." + call.actionName : name;
}

export function selectedCatalog(tools, selected) {
  const out = [];
  for (const tool of tools) {
    if (selected.has(tool.name)) {
      out.push(tool);
      continue;
    }
    const actions = tool.cliActions?.filter(a => a.canonicalTool && selected.has(a.canonicalTool));
    if (!actions?.length) continue;
    const schema = tool.inputSchema, properties = schema.properties;
    const action = { ...properties.action, enum: actions.map(a => a.action) };
    // A domain default can be different from the requested action.
    const required = [...new Set([...(schema.required ?? []), "action"])];
    out.push({ ...tool, inputSchema: { ...schema, required, properties: { ...properties, action } } });
  }
  return out;
}
