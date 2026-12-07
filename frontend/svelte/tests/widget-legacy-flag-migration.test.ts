import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ENABLED,
  DEFAULT_WIDGET_STATE,
  WIDGET_STORAGE_KEY,
  readWidgetState,
} from "../src/lib/shell/widget-registry.ts";
import type { StorageLike } from "../src/lib/shell/shell-prefs-store.ts";

// v1 kept a pre-registry on/off flag in its own key, `sv:desktop-widgets`, as the
// string "1"/"0". `load()` read it when `mso:desktop-widgets` was absent:
//
//   on: localStorage.getItem(LEGACY_KEY) !== "0"
//
// v2 only reads the registry key, so a browser that had the desktop widgets turned
// OFF before the registry existed - and never wrote the new key - comes back after
// the cutover with the widgets ON. Synthetic storage only.

const LEGACY_FLAG_KEY = "sv:desktop-widgets";

function storageOf(entries: Record<string, string>, throwOnGet = false): StorageLike {
  return {
    getItem: (key: string) => {
      if (throwOnGet) throw new Error("storage blocked");
      return Object.hasOwn(entries, key) ? entries[key]! : null;
    },
    setItem: () => {},
  };
}

test("the pre-registry sv:desktop-widgets flag still decides the on/off state", () => {
  const off = readWidgetState(storageOf({ [LEGACY_FLAG_KEY]: "0" }));
  assert.equal(off.on, false, "a user who had the widgets off must not get them back");
  assert.deepEqual(off.enabled, [...DEFAULT_ENABLED]);

  const on = readWidgetState(storageOf({ [LEGACY_FLAG_KEY]: "1" }));
  assert.equal(on.on, true);
});

test("an absent legacy flag keeps the default desktop", () => {
  const state = readWidgetState(storageOf({}));
  assert.deepEqual(state, DEFAULT_WIDGET_STATE);
});

test("the registry key wins when both exist", () => {
  const state = readWidgetState(storageOf({
    [WIDGET_STORAGE_KEY]: JSON.stringify({ on: true, enabled: ["cpu"], sizes: {} }),
    [LEGACY_FLAG_KEY]: "0",
  }));
  assert.equal(state.on, true);
  assert.deepEqual(state.enabled, ["cpu"]);
});

test("blocked storage still falls back to the default desktop", () => {
  assert.deepEqual(readWidgetState(storageOf({}, true)), DEFAULT_WIDGET_STATE);
});
