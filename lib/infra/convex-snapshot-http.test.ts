import { expect, it, vi } from "vitest";
import { withSnapshotClient } from "./convex-snapshot-http";

vi.mock("./store", () => ({ readInfraProvider: async () => ({ teamToken: "synthetic-team-fixture" }) }));
const deployment = "destination-fixture-123";
const key = "prod:" + deployment + "|synthetic-deploy-key-fixture-1234567890";
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });

function provider(origin: string) {
  const calls: { url: string; authorization: string | null }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, authorization: new Headers(init?.headers).get("authorization") });
    if (url.endsWith("/create_deploy_key")) {
      expect(JSON.parse(String(init?.body))).toMatchObject({ allowedActions: ["deployment:data:view"] });
      expect(Number(JSON.parse(String(init?.body)).expiresAt)).toBeGreaterThan(Date.now() + 30 * 60000);
      return json({ deployKey: key });
    }
    if (url.endsWith("/delete_deploy_key")) return json({});
    if (url.endsWith("/api/deployment/url_for_key")) {
      expect(JSON.parse(String(init?.body))).toEqual({ deployKey: key });
      return json(origin);
    }
    expect(url).toBe(origin + "/api/query");
    expect(new Headers(init?.headers).get("authorization")).toBe("Convex " + key);
    return json({ status: "success", value: { state: "completed" } });
  });
  return { calls, fetchImpl };
}

it.each([
  "https://destination-fixture-123.convex.cloud",
  "https://destination-fixture-123.ap-southeast-2.convex.cloud",
])("uses the resolved deployment origin for snapshot requests: %s", async origin => {
  const api = provider(origin);
  const result = await withSnapshotClient(deployment, ["deployment:data:view"], client =>
    client.query("_system/cli/queryImport", { importId: "synthetic-import" }), api);
  expect(result).toEqual({ state: "completed" });
  expect(api.calls.filter(call => call.url.endsWith("/api/query")).map(call => call.url)).toEqual([origin + "/api/query"]);
  expect(api.calls.filter(call => call.url.endsWith("/delete_deploy_key"))).toHaveLength(1);
});

it.each([
  "https://different-fixture-123.ap-southeast-2.convex.cloud",
  "https://destination-fixture-123.convex.cloud.attacker.test",
  "http://destination-fixture-123.convex.cloud",
])("refuses an unsafe resolved origin and still revokes the temporary key: %s", async origin => {
  const api = provider(origin), callback = vi.fn();
  await expect(withSnapshotClient(deployment, ["deployment:data:view"], callback, api))
    .rejects.toThrow("invalid_convex_deployment_url_response");
  expect(callback).not.toHaveBeenCalled();
  expect(api.calls.filter(call => call.url.endsWith("/api/query"))).toHaveLength(0);
  expect(api.calls.filter(call => call.authorization === "Convex " + key)).toHaveLength(0);
  expect(api.calls.filter(call => call.url.endsWith("/delete_deploy_key"))).toHaveLength(1);
});
