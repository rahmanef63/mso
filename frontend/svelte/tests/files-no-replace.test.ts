import assert from "node:assert/strict";
import test from "node:test";
import { createFilesActions } from "../src/lib/files/files-actions.ts";
import { createAtlasActions } from "../src/lib/files/files-atlas-actions.ts";
import { createInitialAtlasUi } from "../src/lib/files/files-atlas-keys.ts";
import { createFilesController, type FilesState } from "../src/lib/files/files-controller.ts";
import type { FilesUndoEntry } from "../src/lib/files/files-undo.ts";

const bridge = { surface: "web" as const, apiBaseOrigin: null };
const kind = "file" as const;

function host(paths: string[]) {
  const disk = new Map(paths.map((p) => [p, `content of ${p}`]));
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const path = url.searchParams.get("path") ?? "";
    if (url.pathname.endsWith("/list")) {
      const entries = [...disk.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => ({ name: p.slice(path.length + 1), kind, size: 1 }));
      return Response.json({ path, parent: null, entries });
    }
    if (url.pathname.endsWith("/usage")) return disk.has(path) ? Response.json({ used: 1, total: 2 }) : Response.json({}, { status: 404 });
    const body = JSON.parse(String(init?.body)) as { from: string; to: string };
    disk.set(body.to, disk.get(body.from)!);
    if (url.pathname.endsWith("/move")) disk.delete(body.from);
    return Response.json({ ok: true });
  };
  return { disk, fetcher };
}

async function setup(paths: string[], t: { after: (fn: () => void) => void }) {
  const { disk, fetcher } = host(paths);
  const original = globalThis.fetch;
  globalThis.fetch = fetcher;
  t.after(() => { globalThis.fetch = original; });
  let view: FilesState = { kind: "loading", path: "/w" };
  const controller = createFilesController((s) => { view = s; }, { bridge, fetcher });
  await controller.openDir("/w");
  const error = () => (view.kind === "ready" ? view.actionError ?? "" : "");
  return { disk, controller, error, get view() { return view; } };
}

test("rename, copy and move refuse a destination that already exists", async (t) => {
  const f = await setup(["/w/a", "/w/b", "/w/c", "/x/a"], t);
  assert.equal(await f.controller.renameEntry("a", "b"), false);
  assert.match(f.error(), /Already at the destination: b/);
  await f.controller.batchTransfer("copy", ["a", "c"], "/x");
  assert.match(f.error(), /Already at the destination: a/);
  await f.controller.batchTransfer("move", ["a"], "/x");
  assert.deepEqual(Object.fromEntries(f.disk), {
    "/w/a": "content of /w/a", "/w/b": "content of /w/b", "/w/c": "content of /w/c",
    "/x/a": "content of /x/a", "/x/c": "content of /w/c",
  });
});

test("undo of a partial move only reverses the items that moved, and stays selected for the rest", async (t) => {
  const f = await setup(["/w/a", "/w/b", "/x/a"], t);
  const undo: FilesUndoEntry[] = [];
  const deps = {
    get view() { return f.view; }, controller: f.controller, selectedNames: new Set(["a", "b"]),
    onUndoEntry: (e: FilesUndoEntry) => undo.push(e),
  };
  await createFilesActions(deps as never).handleBatchTransfer("move", "/x");
  assert.deepEqual(undo.map((e) => e.pairs), [[{ from: "/w/b", to: "/x/b" }]]);
  assert.deepEqual([...deps.selectedNames], ["a"]);

  // Something new took the original place: undo must leave it alone.
  f.disk.set("/w/b", "newer file");
  const ui = createInitialAtlasUi("/w");
  const atlas = createAtlasActions({ get view() { return f.view; }, controller: f.controller, ui } as never);
  atlas.pushUndo(undo[0]);
  await atlas.runUndoOrRedo("undo");
  assert.equal(f.disk.get("/w/b"), "newer file");
  assert.equal(f.disk.get("/x/b"), "content of /w/b");

  atlas.parkEntries("/x", [{ name: "b", kind }]);
  await atlas.deliverShelf("move");
  await atlas.transferAcrossPanes("copy", "/x", ["b"], "/w");
  assert.equal(f.disk.get("/w/b"), "newer file");
});
