import { convexDeploymentName, resolveConvexDeploymentOrigin, type FetchLike } from "./convex-cloud-core";
import { convexCloudManagementToken, withConvexEphemeralDeployKey } from "./convex-cloud-key";
import { IntegrationError } from "./identity";
import { SNAPSHOT_MAX_BYTES } from "./convex-snapshot-archive";

export type SnapshotDeps = { fetchImpl?: FetchLike; sleep?: (ms: number) => Promise<void> };
export type SnapshotClient = {
  request: (suffix: string, body?: unknown) => Promise<Response>;
  query: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

export async function withSnapshotClient<T>(deploymentName: string, actions: string[], fn: (client: SnapshotClient) => Promise<T>, deps: SnapshotDeps = {}) {
  const deployment = convexDeploymentName(deploymentName), token = await convexCloudManagementToken();
  const native = deps.fetchImpl ?? fetch;
  const fetchImpl: FetchLike = (url, init) => {
    if (String(url).endsWith("/create_deploy_key") && init?.method === "POST") {
      init = { ...init, body: JSON.stringify({ ...JSON.parse(String(init.body)), expiresAt: Date.now() + 3600000 }) };
    }
    return native(url, init);
  };
  return withConvexEphemeralDeployKey(deployment, token, actions, async key => {
    const origin = await resolveConvexDeploymentOrigin(deployment, key, native);
    const request = async (suffix: string, body?: unknown) => {
      const response = await native(`${origin}${suffix}`, {
        method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(60000),
        headers: { authorization: "Convex " + key, "content-type": body instanceof Buffer ? "application/octet-stream" : "application/json" },
        ...(body === undefined ? {} : { body: body instanceof Buffer ? new Uint8Array(body) : JSON.stringify(body) }),
      });
      if (!response.ok) throw new IntegrationError("convex_snapshot_http_" + response.status, 502);
      return response;
    };
    const query = async (name: string, args: Record<string, unknown>) => {
      const response = await request("/api/query", { path: name, args: [args], format: "convex_encoded_json" });
      const result = await response.json() as { status?: string; value?: Record<string, unknown> };
      if (result.status !== "success" || !result.value || typeof result.value !== "object") throw new IntegrationError("convex_snapshot_query_failed", 502);
      return result.value;
    };
    return fn({ request, query });
  }, fetchImpl);
}

export function convexInteger(value: unknown): string {
  if (value && typeof value === "object" && "$integer" in value && typeof value.$integer === "string") {
    const bytes = Buffer.from(value.$integer, "base64");
    if (bytes.length === 8) return bytes.readBigInt64LE().toString();
  }
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  throw new IntegrationError("invalid_snapshot_timestamp", 502);
}

export async function readSnapshotDownload(response: Response) {
  if (!response.body || Number(response.headers.get("content-length")) > SNAPSHOT_MAX_BYTES) throw new IntegrationError("snapshot_size_limit");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > SNAPSHOT_MAX_BYTES) throw new IntegrationError("snapshot_size_limit");
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => undefined); }
}

export const snapshotSleep = (deps: SnapshotDeps) => deps.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
