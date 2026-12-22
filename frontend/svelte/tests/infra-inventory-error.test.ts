import assert from "node:assert/strict";
import { test } from "node:test";
import { createInfraWorkspaceController, type InfraWorkspaceState } from "../src/lib/infra/infra-workspace-controller.ts";
import { infraPayload } from "./_integrations-fixtures.ts";

test("running diagnostics keeps a failed inventory visible instead of claiming it is empty", async () => {
  const states: InfraWorkspaceState[] = [];
  const controller = createInfraWorkspaceController((state) => states.push(state), async (input) => {
    const url = String(input);
    if (url === "/api/v1/infra/providers") return Response.json(infraPayload);
    if (url === "/api/v1/infra/providers/doctor") return Response.json({ results: [] });
    return Response.json({ error: "upstream" }, { status: 502 });
  });
  await controller.refresh();
  const before = states.at(-1);
  assert.ok(before?.kind === "ready" && before.inventoryError);
  await controller.runDoctor(null);
  const after = states.at(-1);
  assert.equal(after?.kind === "ready" && after.inventoryError, before.inventoryError);
  controller.dispose();
});
