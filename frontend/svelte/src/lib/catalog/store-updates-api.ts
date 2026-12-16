import { ApiError } from "../host-api.ts";
import { readUpdateStatus, startUpdate, type UpdateStatus } from "../managed-apps/appdeck-api.ts";
import type { ShellBridge } from "../shell-bridge.ts";

export type StoreUpdateCheck = { status: UpdateStatus | null; error: string | null };

export async function readStoreUpdates(
  ids: readonly string[], check: boolean, signal: AbortSignal, fetcher = fetch, bridge?: ShellBridge,
): Promise<Map<string, StoreUpdateCheck>> {
  return new Map(await Promise.all(ids.map(async (id): Promise<[string, StoreUpdateCheck]> => {
    try {
      let status = await readUpdateStatus(id, signal, fetcher, bridge);
      if (check && (status.capabilities?.check !== false || status.error)) {
        status = await startUpdate(id, "check", signal, fetcher, bridge);
      }
      return [id, { status, error: status.error }];
    } catch (error) {
      return [id, { status: null, error: error instanceof ApiError ? error.message : "Could not read update status." }];
    }
  })));
}
