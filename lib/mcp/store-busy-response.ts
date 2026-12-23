import { STORE_BUSY_RETRY_MS, SecurityStoreBusyError, logStoreBusy, storeBusyDetail, storeBusyMessage } from "@/lib/security-store-busy";
import type { RpcId } from "./dispatch-types";

/** JSON-RPC answer for a store that stayed busy before any tool was dispatched. */
export function storeBusyResponse(error: unknown, id: RpcId, headers: Record<string, string>): Response {
  if (!(error instanceof SecurityStoreBusyError)) throw error;
  const detail = storeBusyDetail(error);
  logStoreBusy(detail);
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, error: { code: -32000, message: storeBusyMessage(detail), data: detail } },
    { status: 503, headers: { ...headers, "Cache-Control": "no-store", ...(detail.retryable ? { "Retry-After": String(STORE_BUSY_RETRY_MS / 1000) } : {}) } },
  );
}
