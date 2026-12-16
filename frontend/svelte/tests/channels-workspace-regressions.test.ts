import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createChannelsWorkspaceController, type ChannelsWorkspaceState,
} from "../src/lib/integrations/channels-workspace.ts";
import { channelsPayload } from "./_integrations-fixtures.ts";

test("reloading after a channel revision conflict cannot overwrite the changed row with a stale edit", async () => {
  const states: ChannelsWorkspaceState[] = [];
  let writes = 0;
  let changed = false;
  const controller = createChannelsWorkspaceController(state => states.push(state), async (input, request) => {
    if (String(input) !== "/api/v1/channels") return Response.json({});
    if (request?.method === "POST") {
      writes++;
      changed = true;
      return Response.json({ error: "channel_revision_changed" }, { status: 409 });
    }
    return Response.json(changed ? {
      ...channelsPayload,
      revision: channelsPayload.revision + 1,
      channels: channelsPayload.channels.map(row => ({ ...row, updatedAt: "2026-12-02T00:00:00.000Z" })),
    } : channelsPayload);
  });
  await controller.refresh();
  const initial = states.at(-1);
  assert.equal(initial?.kind, "ready");
  const row = initial.workspace.channels[0]!;
  const draft = {
    name: "Edited locally", provider: row.provider, credentialUser: row.credentialUser,
    credentialConnection: row.credentialConnection, enabled: row.enabled,
    defaultTarget: "", workflowId: "", agentGroupId: "",
  };
  assert.equal(await controller.save(row, draft), false);
  assert.equal(states.at(-1)?.kind, "error");
  await controller.refresh();
  assert.equal(states.at(-1)?.kind, "ready");
  assert.equal(await controller.save(row, draft), false);
  assert.equal(writes, 1);
  controller.dispose();
});

test("a channel action denied by the server closes the usable workspace state", async () => {
  const states: ChannelsWorkspaceState[] = [];
  const controller = createChannelsWorkspaceController(state => states.push(state), async (input, request) => {
    if (String(input) !== "/api/v1/channels") return Response.json({});
    if (request?.method === "POST") return Response.json({ error: "owner_required" }, { status: 403 });
    return Response.json(channelsPayload);
  });
  await controller.refresh();
  assert.equal(await controller.send("ch-1", "-100123", "hello"), false);
  const denied = states.at(-1);
  assert.equal(denied?.kind, "error");
  assert.equal(denied.forbidden, true);
  assert.equal(await controller.toggle("ch-1", true), false);
  controller.dispose();
});
