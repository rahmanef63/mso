import assert from "node:assert/strict";
import test from "node:test";
import { createFilesController, type FilesState } from "../src/lib/files/files-controller.ts";
import { buildRawFileUrl, buildZipDownloadUrl } from "../src/lib/files/files-extended-api.ts";
import { joinFsPath as joinEditorPath } from "../src/lib/editor/editor-api.ts";

const bridge = { surface: "web" as const, apiBaseOrigin: null };

test("delete and rename act on the exact listed name, never a trimmed neighbour", async () => {
  const states: FilesState[] = [];
  const sent: unknown[] = [];
  const entries = ["report", "report ", "a..b", "back\\slash", "line\nbreak"].map((name) => ({ name, kind: "file", size: 1 }));
  const files = createFilesController((s) => states.push(s), {
    bridge,
    fetcher: async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/v1/fs/list")) return Response.json({ path: "/w", parent: null, entries });
      if (url.startsWith("/api/v1/fs/usage")) return Response.json({}, { status: 404 });
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    },
  });
  await files.openDir("/w");
  assert.equal(await files.removeEntry("report "), true);
  assert.equal(await files.renameEntry("report ", "summary"), true);
  assert.equal(await files.renameEntry("report ", "report"), true);
  assert.equal(await files.removeEntry("a..b"), true);
  assert.equal(await files.removeEntry("back\\slash"), true);
  assert.equal(await files.batchTransfer("move", ["report ", "line\nbreak"], "/x"), true);
  assert.deepEqual(sent, [
    { path: "/w/report " },
    { from: "/w/report ", to: "/w/summary" },
    { from: "/w/report ", to: "/w/report" },
    { path: "/w/a..b" },
    { path: "/w/back\\slash" },
    { from: "/w/report ", to: "/x/report " },
    { from: "/w/line\nbreak", to: "/x/line\nbreak" },
  ]);
  for (const bad of ["..", ".", "", "a/b", "a\0b"]) assert.equal(await files.removeEntry(bad), false);
  assert.equal(sent.length, 7);
  files.dispose();
});

test("links for listed files keep the exact name and do not throw while rendering", () => {
  const pathOf = (url: string) => new URL(url, "http://localhost").searchParams.get("path");
  assert.equal(pathOf(buildRawFileUrl("/w/line\nbreak", bridge)), "/w/line\nbreak");
  assert.equal(pathOf(buildRawFileUrl("/w/100% #1?.txt ", bridge)), "/w/100% #1?.txt ");
  assert.throws(() => buildRawFileUrl("/w/../etc", bridge), /parent traversal/);
  assert.match(buildZipDownloadUrl("/w", ["a ", "b..c"], {}, bridge), /n=a\+&n=b\.\.c/);
  assert.equal(joinEditorPath("/w", "report "), "/w/report ");
});
