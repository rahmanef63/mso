import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { installDemoFetch, isDemoMode, uninstallDemoFetch } from "../src/lib/demo/demo-adapter.ts";
import { buildRawFileUrl, buildThumbnailUrl, buildZipDownloadUrl, uploadFsFiles } from "../src/lib/files/files-extended-api.ts";
import { resolveRawMediaUrl } from "../src/lib/media/media-api.ts";
import { readPreviewText } from "../src/lib/media/media-text-transport.ts";

let live = 0;
beforeEach(() => { live = 0; installDemoFetch(async () => { live += 1; throw new Error("reached the host"); }); });
afterEach(() => { uninstallDemoFetch(); assert.equal(live, 0); });

const post = (path: string, body: unknown) => fetch(path, { method: "POST", body: JSON.stringify(body) });
const list = async (path: string) => (await (await fetch(`/api/v1/fs/list?path=${path}`)).json()).entries.map((e: { name: string }) => e.name);

test("a write the demo cannot simulate fails instead of claiming success", async () => {
  for (const [path, method] of [["/api/v1/managed-apps", "POST"], ["/api/v1/shell-apps/x", "DELETE"], ["/api/v1/sys/update", "POST"]]) {
    const res = await fetch(path!, { method });
    assert.equal(res.status, 501, path);
    assert.match((await res.json()).error, /offline demo/);
  }
  assert.equal((await fetch("/api/auth/logout", { method: "POST" })).status, 200);
});

test("moving a demo file or folder onto itself or into itself keeps it", async () => {
  assert.equal((await post("/api/v1/fs/move", { from: "~/notes.txt", to: "~/notes.txt" })).status, 400);
  assert.equal((await post("/api/v1/fs/move", { from: "~/notes", to: "~/notes/inner" })).status, 400);
  assert.ok((await list("~")).includes("notes.txt"));
  assert.deepEqual(await list("~/notes"), ["welcome.md"]);
});

test("demo media elements and uploads stay in the page", async () => {
  await fetch("/api/health");
  assert.match(await (await readPreviewText("~/README.md", new AbortController().signal)).text, /MSO Demo Workspace/);
  assert.match(resolveRawMediaUrl("~/README.md"), /^data:text\/plain/);
  assert.equal(resolveRawMediaUrl("/etc/photo.png"), "data:,");
  const file = new File([new Uint8Array([1, 2])], "a.png", { type: "image/png" });
  const outcome = await uploadFsFiles("~/docs", [{ file, relPath: "a.png" }], undefined, { onProgress: () => {} });
  assert.deepEqual(outcome, { written: 1, failed: [] });
  assert.match(resolveRawMediaUrl("~/docs/a.png"), /^blob:/);
});

test("the demo is still a demo after an app rewrites the address", () => {
  assert.equal(isDemoMode(), true);
  uninstallDemoFetch();
  assert.equal(isDemoMode(), false);
  assert.equal(resolveRawMediaUrl("~/a.png"), "/api/v1/fs/raw?path=~%2Fa.png");
});

test("Files previews stay in the page and a ZIP download says it is unavailable", async () => {
  await list("~");
  assert.match(buildRawFileUrl("~/notes.txt"), /^data:text\/plain/);
  assert.equal(buildThumbnailUrl("~/missing.png"), "data:,");
  assert.throws(() => buildZipDownloadUrl("~", ["notes.txt"]), /not available in the demo/);
});
