// Shell app registry read model and its controller.
// Route verified: GET /api/v1/shell-apps -> lib/surfaces/shell-apps.ts `shellAppSettings`,
// which returns { schemaVersion: 1, revision, configurable, apps }.
import { ApiError } from "../host-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import {
  connectShellApp, importShellAppManifest, isValidAppId, shellCall, uninstallShellApp, updateShellApp,
  type ShellAppDraft, type ShellAppMode,
} from "./catalog-shell-api.ts";
import { parseConnectedAppManifest, type ConnectedAppManifest } from "./catalog-shell-model.ts";

export type { ShellBridge };

export type ShellAppRegistryRow = {
  id: string; title: string; description: string; origin: string; url?: string;
  renderer: "iframe" | "remote"; sandbox: string; blocked?: boolean; reason?: string;
  msoSession?: boolean; definition: ShellAppDraft; manifest?: ConnectedAppManifest;
};
export type ShellAppRegistry = {
  schemaVersion: 1; revision: string; configurable: boolean; apps: ShellAppRegistryRow[];
};
export type ShellAppRegistryState =
  | { kind: "loading" }
  | { kind: "ready"; registry: ShellAppRegistry; busy: boolean; notice: string | null; error: string | null }
  | { kind: "error"; message: string; forbidden?: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isOptStr = (value: unknown): value is string | undefined => value === undefined || typeof value === "string";

function parseRegistryRow(value: unknown): ShellAppRegistryRow | null {
  if (!isRecord(value) || !isValidAppId(String(value.id ?? "")) || typeof value.title !== "string"
      || typeof value.description !== "string" || typeof value.origin !== "string"
      || (value.renderer !== "iframe" && value.renderer !== "remote") || typeof value.sandbox !== "string"
      || !isOptStr(value.url) || !isOptStr(value.reason) || !isRecord(value.definition)) return null;
  const definition = value.definition;
  if (!isValidAppId(String(definition.id ?? "")) || typeof definition.title !== "string"
      || typeof definition.description !== "string" || typeof definition.url !== "string"
      || (definition.mode !== "embed" && definition.mode !== "tab")) return null;
  let manifest: ConnectedAppManifest | undefined;
  if (value.manifest !== undefined) {
    try { manifest = parseConnectedAppManifest(JSON.stringify(value.manifest)); } catch { manifest = undefined; }
  }
  return {
    id: value.id as string, title: value.title, description: value.description, origin: value.origin,
    renderer: value.renderer, sandbox: value.sandbox,
    definition: {
      id: definition.id as string, title: definition.title, description: definition.description,
      url: definition.url, mode: definition.mode,
    },
    ...(value.url !== undefined ? { url: value.url } : {}),
    ...(value.blocked === true ? { blocked: true } : {}),
    ...(value.reason !== undefined ? { reason: value.reason } : {}),
    ...(value.msoSession === true ? { msoSession: true } : {}),
    ...(manifest ? { manifest } : {}),
  };
}

export async function readShellAppRegistry(
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ShellAppRegistry> {
  const data = await shellCall({ path: "/api/v1/shell-apps" }, signal, fetcher, bridge);
  if (!isRecord(data) || data.schemaVersion !== 1 || typeof data.revision !== "string"
      || typeof data.configurable !== "boolean" || !Array.isArray(data.apps)) {
    throw new ApiError("The MSO shell app registry response is invalid.", 502);
  }
  const apps: ShellAppRegistryRow[] = [];
  for (const row of data.apps) {
    const parsed = parseRegistryRow(row);
    if (!parsed) throw new ApiError("The MSO shell app registry response is invalid.", 502);
    apps.push(parsed);
  }
  return { schemaVersion: 1, revision: data.revision, configurable: data.configurable, apps };
}

export function parseConnectedManifest(raw: string): ConnectedAppManifest {
  return parseConnectedAppManifest(raw);
}

/** Registry controller: every mutation re-reads before committing, so a 409 can
 *  never leave the view claiming a revision the host no longer has. */
export function createShellRegistryController(
  update: (state: ShellAppRegistryState) => void, fetcher = fetch, bridge?: ShellBridge,
) {
  let generation = 0; let active: AbortController | undefined; let disposed = false;
  let current: ShellAppRegistry | null = null;

  async function load(work: ((signal: AbortSignal, revision: string) => Promise<string>) | null, verify?: (next: ShellAppRegistry) => boolean) {
    if (disposed) return false;
    const runId = ++generation;
    active?.abort();
    const ctrl = (active = new AbortController());
    if (work && current) update({ kind: "ready", registry: current, busy: true, notice: null, error: null });
    else update({ kind: "loading" });
    let notice: string | null = null;
    try {
      if (work) {
        notice = await work(ctrl.signal, current?.revision ?? "");
        if (disposed || runId !== generation) return false;
      }
      const registry = await readShellAppRegistry(ctrl.signal, fetcher, bridge);
      if (disposed || runId !== generation) return false;
      current = registry;
      if (verify && !verify(registry)) {
        update({ kind: "ready", registry, busy: false, notice: null, error: "The app list did not confirm your change. Refresh before retrying." });
        return false;
      }
      update({ kind: "ready", registry, busy: false, notice, error: null });
      return true;
    } catch (error) {
      if (disposed || runId !== generation || ctrl.signal.aborted) return false;
      const message = error instanceof ApiError ? error.message : "Could not read the shell app registry.";
      const forbidden = error instanceof ApiError && error.status === 403;
      if (!work || !current) { update({ kind: "error", message, ...(forbidden ? { forbidden: true } : {}) }); return false; }
      if (error instanceof ApiError && error.status === 409) {
        try {
          const fresh = await readShellAppRegistry(ctrl.signal, fetcher, bridge);
          if (!disposed && runId === generation) current = fresh;
        } catch { /* keep the last known registry */ }
      }
      if (disposed || runId !== generation || ctrl.signal.aborted) return false;
      update({ kind: "ready", registry: current, busy: false, notice: null, error: message });
      return false;
    }
  }

  return {
    async refresh() { await load(null); },
    async connect(draft: ShellAppDraft) {
      return load((signal, revision) => connectShellApp(draft, revision, signal, fetcher, bridge)
        .then(() => `Connected ${draft.id}.`), next => next.apps.some(app => app.id === draft.id));
    },
    async importManifest(manifest: ConnectedAppManifest, binding: { id: string; url: string; mode: ShellAppMode }) {
      return load((signal, revision) => importShellAppManifest(manifest, binding, revision, signal, fetcher, bridge)
        .then(() => `Imported ${binding.id}.`), next => next.apps.some(app => app.id === binding.id));
    },
    async updateApp(draft: ShellAppDraft) {
      await load((signal, revision) => updateShellApp(draft, revision, signal, fetcher, bridge)
        .then(() => `Updated ${draft.id}.`));
    },
    async uninstall(id: string) {
      return load((signal, revision) => uninstallShellApp(id, revision, signal, fetcher, bridge)
        .then(() => `Disabled ${id}.`), next => !next.apps.some(app => app.id === id));
    },
    get registry() { return current; },
    dispose() { disposed = true; generation++; active?.abort(); },
  };
}
