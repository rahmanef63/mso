import assert from "node:assert/strict";
import test from "node:test";
import { createFilesActions } from "../src/lib/files/files-actions.ts";
import { deleteFsEntry } from "../src/lib/files/files-api.ts";
import { copyFsEntry } from "../src/lib/files/files-ops-api.ts";
import { createFilesController, type FilesState } from "../src/lib/files/files-controller.ts";
import { createPathFollower } from "../src/lib/files/files-nav.ts";
import { mountFilesWorkspace, type MountState } from "../src/lib/files/files-mount.ts";
import { setWinState } from "../src/lib/shell/window-feature-state.ts";

const bridge = { surface: "web" as const, apiBaseOrigin: null };
const list = (path: string) => Response.json({
  path, parent: "/", entries: [{ name: "a.txt", kind: "file", size: 1 }, { name: "b.txt", kind: "file", size: 1 }, { name: "d", kind: "dir", size: 0 }],
});

async function setup(onOther: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  let view: FilesState = { kind: "loading", path: "/w" };
  const controller = createFilesController((s) => { view = s; }, {
    bridge,
    fetcher: async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      return url.pathname.endsWith("/list") ? list(url.searchParams.get("path") ?? "") : onOther(url, init);
    },
  });
  await controller.openDir("/w");
  const deps = {
    get view() { return view; }, controller, selectedNames: new Set<string>(), selectedName: null as string | null,
    filteredEntries: [], editing: false, editPath: null as string | null, draft: "", editorEl: undefined,
    uploading: false, uploadCount: 0, uploadProgress: null, uploadClash: null as null | { items: { relPath: string }[]; names: string[] },
    navigateHref: () => {},
  };
  const ready = () => { assert.equal(view.kind, "ready"); return view as Extract<FilesState, { kind: "ready" }>; };
  return { controller, deps, ready, actions: createFilesActions(deps as never) };
}

test("single clicks follow an open inspector but do not start a preview or discard an edit", async () => {
  const { controller, actions, ready, deps } = await setup(() => Response.json("body"));
  const click = { detail: 1 } as MouseEvent;
  const a = { name: "a.txt", kind: "file" as const, size: 4 };
  const b = { ...a, name: "b.txt" };
  actions.handleActivateEntry(a, click);
  assert.equal(ready().preview.kind, "idle");
  await controller.openFile(a);
  actions.handleActivateEntry(b, click);
  const preview = ready().preview;
  assert.ok(preview.kind !== "idle" && preview.path === "/w/b.txt");
  await controller.openFile(b);
  await actions.startEdit("/w/b.txt", "body");
  deps.draft = "keep my draft";
  actions.handleActivateEntry(a, click);
  assert.equal(deps.selectedName, "b.txt");
  assert.equal(deps.draft, "keep my draft");
  assert.match(ready().notice ?? "", /Save or cancel/);
  deps.draft = "body";
  actions.handleActivateEntry({ name: "d", kind: "dir", size: 0 }, click);
  assert.equal(ready().preview.kind, "idle");
  assert.equal(ready().path, "/w");
  controller.dispose();
});

test("an unsaved quick edit survives every way of leaving the file", async () => {
  let disk = "one\r\ntwo\r\n";
  const { deps, ready, actions, controller } = await setup((url, init) => {
    if (url.pathname.endsWith("/read")) return Response.json(disk);
    disk = (JSON.parse(String(init?.body)) as { content: string }).content;
    return Response.json({ ok: true });
  });
  await controller.openFile("/w/a.txt");
  await actions.startEdit("/w/a.txt", "one\r\ntwo\r\n");
  assert.equal(deps.draft, "one\ntwo\n");
  assert.equal(actions.draftHeld(), false);
  deps.draft = "one\n2\n";
  actions.closePreview();
  actions.navigateTo("/w/d");
  actions.handleOpenResult("/w/b.txt", "file");
  actions.handleActivateEntry({ name: "b.txt", kind: "file", size: 1 });
  actions.handleActivateEntry({ name: "d", kind: "dir", size: 0 });
  actions.goParent();
  actions.refresh();
  actions.startRename("a.txt");
  await Promise.resolve();
  assert.equal(ready().path, "/w");
  const preview = ready().preview;
  assert.equal(preview.kind === "ready" && preview.path, "/w/a.txt");
  assert.equal(deps.editing, true);
  assert.equal(deps.draft, "one\n2\n");
  assert.match(ready().notice ?? "", /Save or cancel/);

  disk = "changed elsewhere";
  await actions.saveEdit("/w/a.txt");
  assert.equal(disk, "changed elsewhere");
  assert.match(ready().actionError ?? "", /changed on disk/);
  disk = "one\r\ntwo\r\n";
  await actions.saveEdit("/w/a.txt");
  assert.equal(disk, "one\r\n2\r\n");
  assert.equal(deps.editing, false);
  controller.dispose();
});

test("quick edit refuses a file that did not decode as UTF-8", async () => {
  const { deps, ready, actions, controller } = await setup(() => Response.json("caf\uFFFD"));
  await controller.openFile("/w/a.txt");
  await actions.startEdit("/w/a.txt", "caf\uFFFD");
  assert.equal(deps.editing, false);
  assert.match(ready().notice ?? "", /Read only/);
  controller.dispose();
});

test("leaving the folder does not cancel a running change, and its result is still reported", async () => {
  const gate = Promise.withResolvers<Response>();
  let aborted = false;
  const { controller, ready } = await setup((_url, init) => {
    init?.signal?.addEventListener("abort", () => { aborted = true; });
    return gate.promise;
  });
  const change = controller.mkdir("new");
  await controller.openDir("/w/d");
  assert.equal(aborted, false);
  assert.equal(ready().busy, true);
  gate.resolve(Response.json({ kind: "dir" }));
  assert.equal(await change, true);
  assert.equal(ready().path, "/w/d");
  assert.equal(ready().busy, false);
  assert.match(ready().notice ?? "", /Created folder "new"/);
  controller.dispose();
});

test("an upload that would replace files asks first and can skip them", async () => {
  const { deps, actions, controller } = await setup(() => Response.json({ written: 0 }));
  const sent: string[][] = [];
  controller.uploadFiles = async (items) => { sent.push(items.map((i) => i.relPath)); return null; };
  const items = ["a.txt", "fresh.txt", "d/inner.txt"].map((relPath) => ({ relPath, file: new File(["x"], "x") }));
  await actions.handleUpload(items);
  assert.deepEqual(sent, []);
  const clash = () => deps.uploadClash as { names: string[] } | null;
  assert.deepEqual(clash()?.names, ["a.txt", "d"]);
  await actions.resolveUploadClash("skip");
  assert.deepEqual(sent, [["fresh.txt"]]);
  await actions.handleUpload(items);
  await actions.resolveUploadClash("cancel");
  assert.equal(sent.length, 1);
  await actions.handleUpload(items);
  await actions.resolveUploadClash("replace");
  assert.deepEqual(sent.slice(1), [items.map((i) => i.relPath)]);
  assert.equal(clash(), null);
  controller.dispose();
});

test("files dropped on a folder go there, and still ask before replacing", async (t) => {
  const { actions, controller, deps } = await setup(() => Response.json({ ok: true }));
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => list(new URL(String(input), "http://localhost").searchParams.get("path") ?? "");
  t.after(() => { globalThis.fetch = original; });
  const dests: (string | undefined)[] = [];
  controller.uploadFiles = async (_items, _progress, dest) => { dests.push(dest); return null; };
  await actions.handleUpload([{ relPath: "fresh.txt", file: new File(["x"], "x") }], "/w/d");
  assert.deepEqual(dests, ["/w/d"]);
  await actions.handleUpload([{ relPath: "a.txt", file: new File(["x"], "x") }], "/w/d");
  assert.equal(dests.length, 1);
  assert.deepEqual((deps.uploadClash as { names: string[] } | null)?.names, ["a.txt"]);
  await actions.resolveUploadClash("replace");
  assert.deepEqual(dests, ["/w/d", "/w/d"]);
  controller.dispose();
});

test("a restored quick edit reopens its own file, not a namesake in the current folder", async (t) => {
  const reads: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.endsWith("/list")) return list("/w");
    reads.push(url.searchParams.get("path") ?? "");
    return Response.json("text");
  };
  t.after(() => { globalThis.fetch = original; });
  setWinState("draft-win", "files.draft", { editing: true, editPath: "/elsewhere/a.txt", draft: "mine" });
  const state = { selectedNames: new Set() } as unknown as MountState;
  const mounted = mountFilesWorkspace({
    winId: "draft-win", initialPath: "/w", loadUsage: async () => {}, onState: () => {}, onPath: () => {},
  }, state);
  await mounted.ready;
  assert.deepEqual(reads, ["/elsewhere/a.txt"]);
  assert.equal(state.draft, "mine");
  assert.equal(state.editing, true);
  mounted.controller.dispose();
});

test("changes get a long timeout, because the host carries on after the browser gives up", async (t) => {
  const original = AbortSignal.timeout;
  const used: number[] = [];
  AbortSignal.timeout = (ms) => { used.push(ms); return new AbortController().signal; };
  t.after(() => { AbortSignal.timeout = original; });
  const ok: typeof fetch = async () => Response.json({ ok: true });
  const { signal } = new AbortController();
  await deleteFsEntry("/w/big", signal, ok, bridge);
  await copyFsEntry("/w/big", "/x/big", signal, ok, bridge);
  assert.deepEqual(used, [600_000, 600_000]);
});

test("a path set by browser Back is opened, an echo of our own report is not", () => {
  const opened: string[] = [];
  const follower = createPathFollower("~", (path) => opened.push(path));
  follower.changed("~", "~");
  follower.reported("/w");
  follower.changed("/w", "/w");
  follower.reported("/w/a");
  follower.changed("/w/a", "/w/a/deeper");
  assert.deepEqual(opened, []);
  follower.changed("/w", "/w/a");
  follower.changed("/w/a", "/w");
  assert.deepEqual(opened, ["/w", "/w/a"]);
  follower.changed("~", "/w/a");
  assert.equal(opened.length, 2);
});
