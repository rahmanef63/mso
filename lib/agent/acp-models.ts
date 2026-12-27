/** Public model names only. Agent-supplied metadata, credentials and internal options never leave the transport. */
export interface AcpModelMenu {
  configId: string | null;
  current: string | null;
  models: Array<{ id: string; name: string }>;
}

const object = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);
const clean = (x: unknown): x is string =>
  typeof x === "string" && x.length > 0 && x.length <= 256 && x.trim() === x && !/[\x00-\x1f\x7f]/.test(x);

/** ACP v1 configOptions are authoritative. Legacy model lists are read-only. */
export function acpModelMenu(payload: unknown): AcpModelMenu {
  const empty = (): AcpModelMenu => ({ configId: null, current: null, models: [] });
  if (!object(payload)) return empty();
  const rows = new Map<string, string>();
  let configId: string | null = null, current: unknown;
  const push = (id: unknown, name: unknown) => {
    if (clean(id) && !rows.has(id)) rows.set(id, clean(name) ? name : id);
  };
  if ("configOptions" in payload && !Array.isArray(payload.configOptions)) return empty();
  const options = Array.isArray(payload.configOptions) ? payload.configOptions.filter(object) : [];
  const selectors = options.filter(o => o.category === "model");
  if (selectors.length) {
    const selected = selectors[0]!;
    if (selectors.length !== 1 || selected.type !== "select" || !clean(selected.id)
      || !Array.isArray(selected.options) || options.filter(o => o.id === selected.id).length !== 1) return empty();
    configId = selected.id;
    current = selected.currentValue;
    const grouped = selected.options.some(o => object(o) && "group" in o);
    for (const item of selected.options) {
      if (!object(item)) return empty();
      if (grouped) {
        if (!clean(item.group) || !Array.isArray(item.options)) return empty();
        for (const child of item.options) if (object(child)) push(child.value, child.name);
      } else push(item.value, item.name);
    }
  } else if (object(payload.models) && Array.isArray(payload.models.availableModels)) {
    current = payload.models.currentModelId;
    for (const item of payload.models.availableModels) if (object(item)) push(item.modelId, item.name);
  }
  return { configId, current: clean(current) && rows.has(current) ? current : null,
    models: Array.from(rows, ([id, name]) => ({ id, name })) };
}
