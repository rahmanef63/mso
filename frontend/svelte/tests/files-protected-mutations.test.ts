import assert from "node:assert/strict";
import test from "node:test";
import { createVirtualFs } from "../src/lib/demo/demo-fs.ts";
import { createFilesActions } from "../src/lib/files/files-actions.ts";
import { createAtlasActions } from "../src/lib/files/files-atlas-actions.ts";
import { createInitialAtlasUi } from "../src/lib/files/files-atlas-keys.ts";
import { createFilesController, type FilesState } from "../src/lib/files/files-controller.ts";
import { withoutReplacing } from "../src/lib/files/files-no-replace.ts";

const bridge = { surface: "web" as const, apiBaseOrigin: null };
const home = "/home/demo";
const path = home + "/docs/shortcuts.md";

async function setup() {
  const fs = createVirtualFs();
  const requests: string[] = [];
  let view: FilesState = { kind: "loading", path: home };
  const controller = createFilesController((next) => { view = next; }, {
    bridge, fetcher: async (input) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/list")) return fs.list(url.searchParams.get("path"));
      if (url.pathname.endsWith("/read")) return fs.read(url.searchParams.get("path"));
      requests.push(url.pathname);
      if (url.pathname.endsWith("/mkdir")) return Response.json({ kind: "dir" });
      return Response.json({ ok: true });
    },
  });
  await controller.openDir(home);
  const ready = () => { assert.equal(view.kind, "ready"); return view as Extract<FilesState, { kind: "ready" }>; };
  const deps = {
    get view() { return view; }, controller, selectedNames: new Set(["docs"]), selectedName: "docs",
    filteredEntries: [], editing: false, editPath: null as string | null, draft: "", editorEl: undefined,
    confirmDeleteName: null as string | null, renameDraft: "revised",
  };
  const actions = createFilesActions(deps as never);
  return { fs, ready, deps, actions, controller, requests };
}

test("deleting, renaming or moving a parent cannot discard an unsaved child edit", async () => {
  const { fs, ready, deps, actions, controller, requests } = await setup();
  await controller.openFile(path);
  const loaded = await fs.read(path).json();
  actions.startDelete("docs");
  assert.equal(deps.confirmDeleteName, "docs");
  await actions.startEdit(path, loaded);
  deps.draft += "Keep this change";
  await actions.confirmDelete("docs");
  assert.deepEqual(requests, []);
  assert.equal(deps.confirmDeleteName, null);
  actions.startDelete("docs");
  assert.equal(deps.confirmDeleteName, null);
  await actions.handleBatchDelete();
  await actions.handleBatchTransfer("move", home + "/projects");
  await actions.submitRename("docs");
  assert.deepEqual(requests, []);
  assert.deepEqual([...deps.selectedNames], ["docs"]);
  assert.equal(ready().preview.kind, "ready");
  assert.equal(deps.draft, loaded + "Keep this change");
  assert.match(ready().notice ?? "", /Save or cancel/);
  actions.startDelete("notes");
  assert.equal(deps.confirmDeleteName, "notes");
  deps.draft = loaded;
  actions.startDelete("docs");
  assert.equal(deps.confirmDeleteName, "docs");
  controller.dispose();
});

test("split, shelf, batch rename and history respect dirty drafts before a mutation starts", async () => {
  const ui = createInitialAtlasUi(home);
  ui.batchRenameOpen = true;
  let mutations = 0;
  const atlas = createAtlasActions({
    view: { kind: "ready", path: home, entries: [{ name: "docs", kind: "dir", size: 0 }] },
    ui, draftHeld: () => true, controller: {
      setNotice() {}, runMutation() { mutations++; return Promise.resolve(true); },
    },
  } as never);
  atlas.parkEntries(home, [{ name: "docs", kind: "dir" }]);
  atlas.pushUndo({ kind: "rename", dir: home, pairs: [{ from: "notes", to: "docs" }], label: "Rename" });
  await atlas.deliverShelf("move");
  await atlas.transferAcrossPanes("move", home, ["docs"], home + "/projects");
  await atlas.applyBatchRename([{ from: "docs", to: "revised", changed: true, issue: "ok" }]);
  await atlas.runUndoOrRedo("undo");
  assert.equal(mutations, 0);
  assert.equal(ui.undoStack.undo.length, 1);
  assert.equal(ui.batchRenameOpen, true);
  await atlas.transferAcrossPanes("copy", home, ["docs"], home + "/projects");
  assert.equal(mutations, 1);
});

test("folder creation keeps trimmed duplicates and invalid names out of the request", async () => {
  const { ready, controller, requests } = await setup();
  for (const name of [" docs ", "README.md", "  ", "a/b", ".."]) {
    assert.equal(await controller.mkdir(name), false);
    assert.match(ready().actionError ?? "", /already exists|required|single segment/);
  }
  assert.deepEqual(requests, []);
  assert.equal(await controller.mkdir(" Jan "), true);
  assert.deepEqual(requests, ["/api/v1/fs/mkdir"]);
  assert.match(ready().notice ?? "", /"Jan"/);
  controller.dispose();
});

test("offline folder totals and destination probes reflect the actual subtree", async () => {
  const fs = createVirtualFs();
  assert.equal(fs.mkdir("~/docs").status, 409);
  assert.equal(fs.mkdir("~/README.md").status, 409);
  assert.equal(fs.usage("~/projects/docs").status, 404);
  const probe = await fs.usage("~/projects").json();
  assert.equal(probe.files, 1);
  assert.equal(probe.dirs, 1);
  const guard = withoutReplacing(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.endsWith("/usage")) return fs.usage(url.searchParams.get("path"));
    const { from, to } = JSON.parse(String(init?.body));
    return fs.transfer(from, to, true);
  }, bridge);
  const move = (dest: string) => guard.fetcher("/api/v1/fs/move", {
    method: "POST", body: JSON.stringify({ from: home + "/docs", to: home + dest }),
  });
  assert.equal((await move("/projects")).status, 409);
  assert.equal((await move("/projects/docs")).status, 200);
  assert.equal(fs.usage("~/docs").status, 404);
  assert.equal(fs.read("~/projects/docs/shortcuts.md").status, 200);
  assert.equal((await fs.usage("~/projects").json()).dirs, 2);
});
