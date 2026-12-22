import assert from "node:assert/strict";
import { test } from "node:test";
import { createMcpController } from "../src/lib/catalog/catalog-mcp-api.ts";

test("after a failed project read, refresh and install stay on the project the panel names", async () => {
  const calls: Array<{ project: string; action: string }> = [];
  let down = false;
  const fetcher = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { project: string; action: string };
    calls.push({ project: body.project, action: body.action });
    if (down) return Response.json({ error: "unavailable" }, { status: 503 });
    const installationScope = body.project === "@host" ? "host" : "project";
    return body.action === "inspect"
      ? Response.json({ project: body.project, installationScope, revision: "rev-1", servers: [] })
      : Response.json({ project: body.project, installationScope, action: "upsert", server: "remote", revision: "rev-2" });
  }) as typeof fetch;
  const controller = createMcpController(() => {}, fetcher);
  await controller.refresh();
  down = true;
  await controller.setTarget("shop");
  down = false;
  await controller.refresh();
  assert.equal(controller.target, "shop");
  await controller.install({ server: "remote", url: "https://service.example/mcp" });
  assert.deepEqual(calls.find((call) => call.action === "upsert"), { project: "shop", action: "upsert" });
});
