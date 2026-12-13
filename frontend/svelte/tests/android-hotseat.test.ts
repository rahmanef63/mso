import assert from "node:assert/strict";
import { test } from "node:test";
import { androidHotseat, ANDROID_HOTSEAT_LIMIT } from "../src/lib/shell/android-hotseat.ts";
import { DOCK_APPS, type DockAppDef } from "../src/lib/shell/shell-registry.ts";

const app = (id: string): DockAppDef => ({ app: id, label: id, title: id });

test("android hotseat keeps five preferred apps and never the whole catalog", () => {
  const picked = androidHotseat(DOCK_APPS);
  assert.equal(picked.length, ANDROID_HOTSEAT_LIMIT);
  assert.deepEqual(picked.map((item) => item.app), ["assistant", "files", "editor", "docs", "workflows"]);
  assert.ok(picked.length < DOCK_APPS.length);
});

test("android hotseat fills from whatever apps the role can see", () => {
  const picked = androidHotseat([app("settings"), app("files"), app("media")]);
  assert.deepEqual(picked.map((item) => item.app), ["files", "settings", "media"]);
});
