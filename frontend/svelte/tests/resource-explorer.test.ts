import assert from "node:assert/strict";
import test from "node:test";
import { readResourceFile, readResources, resourceDownloadTimeoutMs, resourceUrl } from "../src/lib/resource-explorer/resources-api.ts";
import { detectShellBridge } from "../src/lib/shell-bridge.ts";

const resource = { id: "shot_fixture", filename: "result.json", kind: "report" as const, project: "mso", feature: "checks",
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

test("a removed artifact reports 404 instead of returning a body to save", async () => {
  await assert.rejects(
    readResourceFile(resource, signal, bridge, async () => Response.json({ error: "resource_not_found" }, { status: 404 })),
    (error: unknown) => error instanceof Error && /expired or is unavailable/.test(error.message),
  );
});

test("an HTML fallback page is not accepted as an artifact body", async () => {
  await assert.rejects(
    readResourceFile(resource, signal, bridge, async () => new Response("<!doctype html><html></html>", { status: 200, headers: { "Content-Type": "text/html" } })),
    (error: unknown) => error instanceof Error && /expired or is unavailable/.test(error.message),
  );
});

test("a present artifact yields its bytes for the caller to save", async () => {
  const blob = await readResourceFile(resource, signal, bridge, async (input) => {
    assert.doesNotMatch(String(input), /mode=preview/);
    return new Response('{"result":"ok"}', { status: 200, headers: { "Content-Type": "application/json" } });
  });
  assert.equal(await blob.text(), '{"result":"ok"}');
});

test("a JSON report whose text contains HTML markup still downloads: only the content type decides", async () => {
  // Reports are JSON documents; a report about a web page legitimately contains HTML in a string.
  // The guard must key on the served content type, not on what the bytes look like.
  const blob = await readResourceFile(resource, signal, bridge, async () => new Response(
    '{"result":"<html><body>rendered</body></html>"}',
    { status: 200, headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="report.json"' } },
  ));
  assert.equal(await blob.text(), '{"result":"<html><body>rendered</body></html>"}');
});

test("a genuine artifact labelled with its own manifest type is accepted for every supported kind", async () => {
  const kinds = [
    { mime: "application/json", body: '{"ok":true}' },
    { mime: "image/png", body: "png-bytes" },
    { mime: "image/jpeg", body: "jpeg-bytes" },
    { mime: "image/webp", body: "webp-bytes" },
  ];
  for (const row of kinds) {
    const blob = await readResourceFile(resource, signal, bridge, async () => new Response(row.body, {
      status: 200, headers: { "Content-Type": row.mime, "Content-Disposition": 'attachment; filename="a"' },
    }));
    assert.equal(await blob.text(), row.body, `${row.mime} must be accepted`);
  }
});

test("the download budget scales with the recorded size so a 12 MiB artifact is not cut off at 30 s", async () => {
  // Artifacts are capped at 12 MiB; at ~64 KiB/s that is 192 s, well past the old flat 30 s cap.
  const big = { ...resource, bytes: 12 * 1024 * 1024 };
  let seen: AbortSignal | undefined;
  const blob = await readResourceFile(big, signal, bridge, async (_input, init) => {
    seen = init?.signal ?? undefined;
    return new Response("ok", { status: 200, headers: { "Content-Type": "application/json" } });
  });
  assert.equal(await blob.text(), "ok");
  assert.ok(seen, "the request must carry a timeout signal");
  // The budget itself: small artifacts keep the 30 s floor, a capped 12 MiB one gets ~192 s.
  assert.equal(resourceDownloadTimeoutMs(0), 30_000);
  assert.equal(resourceDownloadTimeoutMs(512 * 1024), 30_000);
  assert.equal(resourceDownloadTimeoutMs(12 * 1024 * 1024), 192_000);
  assert.ok(resourceDownloadTimeoutMs(12 * 1024 * 1024) > 30_000, "a capped artifact must outlast the old flat cap");
});
