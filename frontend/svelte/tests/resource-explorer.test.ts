import assert from "node:assert/strict";
import test from "node:test";
import { readResources, resourceUrl } from "../src/lib/resource-explorer/resources-api.ts";
import { detectShellBridge } from "../src/lib/shell-bridge.ts";

const resource = { id: "shot_fixture", filename: "result.json", kind: "report", project: "mso", feature: "checks",
  createdAt: "2026-12-07T07:00:00.000Z", bytes: 14, sessionId: "mcp-resource", sessionName: "harper",
  sessionTitle: "Morning report", source: "mcp" };
const signal = new AbortController().signal;
const bridge = detectShellBridge();
const filters = { q: "team & progress", kind: "report" as const, before: "cursor" };

test("reads one filtered session page and derives private preview/download paths", async () => {
  const page = await readResources(filters, signal, bridge, async (input, init) => {
    const url = new URL(String(input), "https://fixture.test");
    assert.equal(url.pathname, "/api/v1/agent-sessions");
    assert.deepEqual(Object.fromEntries(url.searchParams), { view: "resources", ...filters });
    assert.equal(init?.cache, "no-store");
    return Response.json({ resources: [{ ...resource, path: "/private/ignored" }], nextBefore: "older", unavailableSources: 1 });
  });
  assert.deepEqual(page, { resources: [resource], nextBefore: "older", unavailableSources: 1 });
  assert.match(resourceUrl(page.resources[0], true, bridge), /session=mcp-resource&artifact=shot_fixture&mode=preview$/);
  assert.doesNotMatch(resourceUrl(page.resources[0], false, bridge), /mode=/);
});

test("reports invalid DTOs or unavailable owner access instead of a false empty result", async () => {
  await assert.rejects(readResources(filters, signal, bridge, async () => Response.json({}, { status: 403 })), /Owner session/);
  await assert.rejects(readResources(filters, signal, bridge, async () => Response.json({
    resources: [{ ...resource, kind: "unknown" }], unavailableSources: 0,
  })), /Invalid resource metadata/);
});
