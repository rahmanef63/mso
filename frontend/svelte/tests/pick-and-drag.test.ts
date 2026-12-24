import assert from "node:assert/strict";
import test from "node:test";
import { canDropInto, openDropped, shellWords } from "../src/lib/shell/file-drag.ts";
import { marqueeKeys } from "../src/lib/shell/marquee-select.ts";
import { pickAction, rangeKeys } from "../src/lib/shell/pick-gesture.ts";

const click = (over = {}) => ({ detail: 1, ctrlKey: false, metaKey: false, shiftKey: false, ...over });

test("a click selects, a double click opens, and touch or a keyboard opens at once", () => {
  assert.equal(pickAction(click()), "select");
  assert.equal(pickAction(click({ detail: 2 })), "open");
  assert.equal(pickAction(click({ detail: 2 }), { again: false }), "select", "the second click hit another row");
  assert.equal(pickAction(click({ detail: 0 })), "open", "Enter and Space");
  assert.equal(pickAction(undefined), "open", "a menu command");
  assert.equal(pickAction(click({ pointerType: "touch" })), "open");
  assert.equal(pickAction(click(), { tapOpens: true }), "open");
  assert.equal(pickAction(click({ detail: 2, metaKey: true })), "toggle");
  assert.equal(pickAction(click({ shiftKey: true })), "range");
});

test("a range runs both ways from the anchor", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual(rangeKeys(order, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(rangeKeys(order, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(rangeKeys(order, null, "c"), ["c"]);
  assert.deepEqual(rangeKeys(order, "gone", "c"), ["c"]);
});

test("the selection box adds to the kept selection without repeats", () => {
  const boxes = new Map([["a", { x: 0, y: 0, w: 10, h: 10 }], ["b", { x: 0, y: 20, w: 10, h: 10 }], ["c", { x: 0, y: 40, w: 10, h: 10 }]]);
  assert.deepEqual(marqueeKeys([], boxes, { x: 5, y: 15, w: 1, h: 30 }), ["b", "c"]);
  assert.deepEqual(marqueeKeys(["a", "b"], boxes, { x: 5, y: 15, w: 1, h: 10 }), ["a", "b"]);
});

test("files never drop into their own folder, themselves, or a folder inside themselves", () => {
  const drag = { dirPath: "/w/", entries: [{ name: "docs", kind: "dir" as const }] };
  assert.equal(canDropInto(drag, "/w"), false);
  assert.equal(canDropInto(drag, "/w/docs"), false);
  assert.equal(canDropInto(drag, "/w/docs/deep"), false);
  assert.equal(canDropInto(drag, "/w/docs-old"), true);
  assert.equal(canDropInto({ dirPath: "/", entries: [{ name: "a", kind: "file" }] }, "/"), false);
});

test("dropped paths reach a shell as quoted words", () => {
  assert.equal(shellWords(["/w/a.txt"]), "/w/a.txt ");
  assert.equal(shellWords(["/w/it's $(x).txt"]), "'/w/it'\\''s $(x).txt' ");
  assert.equal(shellWords(["/w/bad\rname"]), "", "a control character could run the line");
});

test("an app takes only the files it can open", () => {
  const got: string[][] = [];
  const opts = openDropped((paths) => got.push(paths), (name) => name.endsWith(".png"));
  const drag = { dirPath: "/w", entries: [{ name: "a.png", kind: "file" as const }, { name: "b.txt", kind: "file" as const }, { name: "c.png", kind: "dir" as const }] };
  assert.equal(opts.accepts?.(drag), true);
  opts.onFiles(drag, "", "copy");
  assert.deepEqual(got, [["/w/a.png"]]);
  assert.equal(opts.accepts?.({ dirPath: "/w", entries: [drag.entries[1]] }), false);
});
