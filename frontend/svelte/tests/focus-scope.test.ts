import assert from "node:assert/strict";
import { test } from "node:test";
import { trapFocus, wrapIndex } from "../src/lib/shell/focus-scope.ts";
import { createWindowStore, resolvesHomePath } from "../src/lib/shell/window-store.ts";

test("Tab wraps at both ends of a modal and pulls stray focus back in", () => {
  assert.equal(wrapIndex(3, 2, false), 0);
  assert.equal(wrapIndex(3, 0, true), 2);
  assert.equal(wrapIndex(3, 1, false), null);
  assert.equal(wrapIndex(3, -1, false), 0);
  assert.equal(wrapIndex(3, -1, true), 2);
  assert.equal(wrapIndex(0, -1, false), null);
});

test("a focused sheet wraps Tab past unavailable controls but leaves a focused heading alone", (t) => {
  const events = new EventTarget();
  const doc = { activeElement: null as Control | null };
  class Control {
    tabIndex = 0;
    isConnected = true;
    blockedBy = "";
    disabled = false;
    getClientRects() { return [{}]; }
    matches(selector: string) { return this.disabled && selector.includes(":disabled"); }
    closest(selector: string) { return this.blockedBy && selector.includes(this.blockedBy) ? this : null; }
    focus() { doc.activeElement = this; }
  }
  for (const [key, value] of Object.entries({ window: events, document: doc, HTMLElement: Control })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const trigger = new Control();
  const first = new Control();
  const last = new Control();
  const heading = Object.assign(new Control(), { tabIndex: -1 });
  const controls = [
    Object.assign(new Control(), { blockedBy: "[inert]" }),
    Object.assign(new Control(), { blockedBy: "[hidden]" }),
    heading, first, last,
    Object.assign(new Control(), { disabled: true }),
  ];
  const sheet = Object.assign(new Control(), {
    tabIndex: -1,
    querySelectorAll: () => controls,
    contains: (element: Control): boolean => element === sheet || controls.includes(element),
  });
  function tab(from: Control, shiftKey: boolean, target: Control | null) {
    from.focus();
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key: "Tab", shiftKey });
    events.dispatchEvent(event);
    assert.equal(event.defaultPrevented, target !== null);
    assert.equal(doc.activeElement, target ?? from);
  }
  trigger.focus();
  const release = trapFocus(sheet as unknown as HTMLElement);
  try {
    tab(Object.assign(new Control(), { blockedBy: '[aria-modal="true"]' }), false, null);
    tab(sheet, true, last);
    tab(sheet, false, first);
    tab(first, true, last);
    tab(last, false, first);
    tab(first, false, null);
    tab(heading, true, null);
    tab(heading, false, null);
  } finally {
    release();
  }
  assert.equal(doc.activeElement, trigger);
  tab(sheet, true, null);
  trigger.focus();
  const deactivate = trapFocus(sheet as unknown as HTMLElement);
  trigger.blockedBy = '[data-focused="false"]';
  first.focus();
  deactivate();
  assert.equal(doc.activeElement, first);
});

test("resolving ~ replaces the history entry, a real folder change does not", () => {
  const store = createWindowStore();
  const files = store.openWindow("files", "Files", undefined, "~", { multi: true });
  const home = store.getState();
  store.setWindowPayload(files, "/home/demo");
  const resolved = store.getState();
  assert.equal(resolvesHomePath(home, resolved), true);
  store.setWindowPayload(files, "/home/demo/docs");
  assert.equal(resolvesHomePath(resolved, store.getState()), false);
  const before = store.getState();
  store.openWindow("editor", "Code Editor", undefined, "/a.ts", { multi: true });
  assert.equal(resolvesHomePath(before, store.getState()), false);
});
