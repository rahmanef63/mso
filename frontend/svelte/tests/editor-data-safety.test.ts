import assert from "node:assert/strict";
import test from "node:test";
import { createMultiTabEditor, type MultiTabState } from "../src/lib/editor/editor-tabs.ts";

function fixture(initial: Record<string, string>) {
  const disk = new Map(Object.entries(initial));
  const states: MultiTabState[] = [];
  let readStatus = 0;
  const editor = createMultiTabEditor((state) => states.push(state), {
    fetcher: async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/read")) {
        if (readStatus) return Response.json({ error: "x" }, { status: readStatus });
        const path = url.searchParams.get("path") ?? "";
        return disk.has(path) ? Response.json(disk.get(path)) : Response.json({ error: "x" }, { status: 404 });
      }
      const body = JSON.parse(String(init?.body)) as { path: string; content: string };
      disk.set(body.path, body.content);
      return Response.json({ ok: true });
    },
  });
  const tab = () => states.at(-1)!.tabs.find((t) => t.path === states.at(-1)!.activePath)!;
  return { disk, editor, tab, failReads: (status: number) => { readStatus = status; } };
}

test("a CRLF file is edited as LF and saved back as CRLF", async () => {
  const { disk, editor, tab } = fixture({ "/w/a.bat": "one\r\ntwo\r\n" });
  await editor.openTab("/w/a.bat");
  assert.equal(tab().content, "one\ntwo\n");
  assert.equal(tab().dirty, false);
  editor.updateContent("one\ntwo\nthree\n");
  const restored = fixture({ "/w/a.bat": "one\r\ntwo\r\n" });
  restored.editor.restoreSnapshot(editor.snapshot());
  assert.equal(await editor.saveTab(), true);
  assert.equal(disk.get("/w/a.bat"), "one\r\ntwo\r\nthree\r\n");
  assert.equal(await restored.editor.saveTab(), true);
  assert.equal(restored.disk.get("/w/a.bat"), "one\r\ntwo\r\nthree\r\n");
});

test("a file that did not decode as UTF-8 cannot be edited or saved", async () => {
  for (const raw of ["caf\uFFFD\n", "ELF\u0000\u0001"]) {
    const { disk, editor, tab } = fixture({ "/w/bin": raw });
    await editor.openTab("/w/bin");
    assert.match(tab().readOnly ?? "", /Read only/);
    editor.updateContent("changed");
    assert.equal(tab().dirty, false);
    assert.equal(await editor.saveTab(), false);
    assert.equal(disk.get("/w/bin"), raw);
  }
});

test("saving never replaces disk content the tab did not load", async () => {
  const { disk, editor, tab, failReads } = fixture({ "/w/a.txt": "v1\n", "/w/taken.txt": "keep me" });
  await editor.openTab("/w/a.txt");
  editor.updateContent("mine\n");
  disk.set("/w/a.txt", "theirs\n");
  assert.equal(await editor.saveTab(), false);
  assert.equal(disk.get("/w/a.txt"), "theirs\n");
  assert.equal(tab().conflict, true);
  assert.equal(tab().content, "mine\n");
  assert.equal(await editor.saveTab("/w/a.txt", true), true);
  assert.equal(disk.get("/w/a.txt"), "mine\n");
  assert.equal(tab().conflict, false);

  editor.createTab("/w/taken.txt");
  assert.equal(await editor.saveTab(), false);
  assert.equal(disk.get("/w/taken.txt"), "keep me");
  assert.equal(await editor.reloadTab(), true);
  assert.equal(tab().content, "keep me");
  assert.equal(tab().dirty, false);

  editor.updateContent("edited");
  failReads(500);
  assert.equal(await editor.saveTab(), false);
  assert.equal(disk.get("/w/taken.txt"), "keep me");
  failReads(0);
  disk.delete("/w/taken.txt");
  assert.equal(await editor.saveTab(), true);
  assert.equal(disk.get("/w/taken.txt"), "edited");
});
