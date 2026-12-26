import { ApiError } from "../host-api.ts";
import type { ShellBridge } from "../shell-bridge.ts";
import {
  readCloudflareZones, readDokployProjects, readInfraProviderRows, runInfraDoctor,
  type CloudflareZone, type DokployProject, type DoctorResult, type InfraProviderRow,
} from "./infra-workspace-api.ts";

export type InfraTab = "providers" | "dokploy" | "cloudflare";

type Inventory = {
  providers: InfraProviderRow[];
  projects: DokployProject[];
  zones: CloudflareZone[];
  inventoryErrors: Partial<Record<Exclude<InfraTab, "providers">, string>>;
};

export type InfraWorkspaceState =
  | { kind: "loading"; tab: InfraTab }
  | (Inventory & {
      kind: "ready"; tab: InfraTab; doctor: DoctorResult[];
      inventoryError: string | null; doctorBusy: boolean;
    })
  | { kind: "error"; tab: InfraTab; message: string; forbidden?: boolean };

/** Owner-only state owner for the Infrastructure window: one provider read, a shared tab,
 *  and inventory that degrades into a notice instead of hiding the provider list. */
export function createInfraWorkspaceController(
  update: (state: InfraWorkspaceState) => void, fetcher = fetch, bridge?: ShellBridge,
) {
  let generation = 0; let active: AbortController | undefined; let disposed = false;
  let tab: InfraTab = "providers";
  let inventory: Inventory | undefined;
  let doctor: DoctorResult[] = [];
  let doctorBusy = false;

  const emit = () => {
    if (disposed || !inventory) return;
    const inventoryError = Object.values(inventory.inventoryErrors).join(" ") || null;
    update({ kind: "ready", tab, ...inventory, doctor, inventoryError, doctorBusy });
  };

  async function loadInventory(providers: InfraProviderRow[], signal: AbortSignal): Promise<Inventory> {
    const wantsProjects = providers.some((row) => row.id === "dokploy" && row.configured);
    const wantsZones = providers.some((row) => row.id === "cloudflare" && row.configured);
    const [projects, zones] = await Promise.allSettled([
      wantsProjects ? readDokployProjects(signal, fetcher, bridge) : [],
      wantsZones ? readCloudflareZones(signal, fetcher, bridge) : [],
    ]);
    for (const result of [projects, zones]) {
      if (result.status === "rejected" && result.reason instanceof ApiError &&
          (result.reason.status === 401 || result.reason.status === 403)) throw result.reason;
    }
    const inventoryErrors: Inventory["inventoryErrors"] = {};
    if (projects.status === "rejected") inventoryErrors.dokploy = "Dokploy projects could not be listed.";
    if (zones.status === "rejected") inventoryErrors.cloudflare = "Cloudflare zones could not be listed.";
    return {
      providers, inventoryErrors,
      projects: projects.status === "fulfilled" ? projects.value : [],
      zones: zones.status === "fulfilled" ? zones.value : [],
    };
  }

  function rejectAccess(error: unknown): boolean {
    if (!(error instanceof ApiError) || (error.status !== 401 && error.status !== 403)) return false;
    inventory = undefined;
    doctor = [];
    doctorBusy = false;
    update({ kind: "error", tab, message: error.message, ...(error.status === 403 ? { forbidden: true } : {}) });
    return true;
  }

  async function refresh() {
    if (disposed) return;
    const run = ++generation;
    active?.abort();
    const controller = (active = new AbortController());
    inventory = undefined;
    doctorBusy = false;
    doctor = [];
    update({ kind: "loading", tab });
    try {
      const providers = await readInfraProviderRows(controller.signal, fetcher, bridge);
      if (disposed || run !== generation) return;
      const next = await loadInventory(providers, controller.signal);
      if (disposed || run !== generation) return;
      inventory = next;
      emit();
    } catch (error) {
      if (disposed || run !== generation || controller.signal.aborted) return;
      if (rejectAccess(error)) return;
      update({
        kind: "error", tab,
        message: error instanceof ApiError ? error.message : "Could not load infrastructure. Check the backend and retry.",
      });
    }
  }

  return {
    refresh,
    async setTab(next: InfraTab) {
      tab = next;
      await refresh();
    },
    async runDoctor(id: string | null): Promise<DoctorResult[]> {
      if (disposed || !active || !inventory || doctorBusy) return [];
      const run = generation;
      const { signal } = active;
      doctorBusy = true;
      emit();
      try {
        const results = await runInfraDoctor(id, signal, fetcher, bridge);
        if (disposed || run !== generation) return [];
        doctor = results;
        return results;
      } catch (error) {
        if (!disposed && run === generation && !rejectAccess(error)) {
          doctor = [{ id: id ?? "all", ok: false, detail: error instanceof ApiError ? error.message : "Diagnostics failed." }];
        }
        return [];
      } finally {
        if (!disposed && run === generation) { doctorBusy = false; emit(); }
      }
    },
    dispose() { disposed = true; generation++; active?.abort(); },
  };
}
