import assert from "node:assert/strict";
import test from "node:test";
import { createDemoFetch } from "../src/lib/demo/demo-adapter.ts";
import { demoInfraGet } from "../src/lib/demo/demo-infra.ts";
import { createInfraWorkspaceController, type InfraWorkspaceState } from "../src/lib/infra/infra-workspace-controller.ts";

const paths = ["/api/v1/infra/dokploy/projects", "/api/v1/infra/cloudflare/zones"];
const url = (path: string) => new URL(path, "https://demo.example.test");

test("Infra demo loads both inventories on each tab without reaching a provider", async () => {
  const offline = createDemoFetch(async () => assert.fail("unexpected network access"));
  const states: InfraWorkspaceState[] = [];
  const workspace = createInfraWorkspaceController((state) => states.push(state), offline);
  try {
    for (const tab of ["dokploy", "cloudflare", "providers"] as const) {
      await workspace.setTab(tab);
      const view = states.at(-1);
      assert.ok(view?.kind === "ready");
      assert.equal(view.tab, tab);
      assert.equal(view.inventoryError, null);
      assert.deepEqual(view.projects, [{ projectId: "demo-project", name: "MSO Demo" }]);
      assert.deepEqual(view.zones, [{ id: "demo-zone", name: "demo.example.test" }]);
    }
    for (const path of paths) {
      assert.equal((await offline(path, { method: "POST" })).status, 501);
    }
  } finally {
    workspace.dispose();
  }
});

test("Infra demo only handles exact inventory paths and declines connection selection", async () => {
  for (const path of paths) {
    assert.equal(demoInfraGet(url(path + "/other")), undefined);
    for (const key of ["user", "connection", "cwd"]) {
      const response = demoInfraGet(url(path + "?" + key + "=alternate"));
      assert.equal(response?.status, 501);
      assert.match((await response.json()).error, /offline demo/);
    }
  }
  assert.equal(demoInfraGet(url("/api/v1/infra/providers/doctor")), undefined);
});
