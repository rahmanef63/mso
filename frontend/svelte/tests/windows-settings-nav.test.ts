import assert from "node:assert/strict";
import test from "node:test";
import { filterWinRows, WIN_PAGES } from "../src/lib/settings/windows-settings-nav.ts";

test("windows settings rail lists home through software update", () => {
  const ids = WIN_PAGES.map((page) => page.id);
  assert.deepEqual(ids, [
    "home", "system", "devices", "network", "personalization", "apps",
    "account", "time", "accessibility", "privacy", "update",
  ]);
  assert.ok(WIN_PAGES.every((page) => page.label.length > 0 && page.icon.length > 0));
  const appearance = WIN_PAGES.flatMap((page) => page.rows).find((row) => row.section === "appearance");
  assert.equal(appearance?.section, "appearance");
});

test("windows settings search finds wallpaper and ignores a blank query", () => {
  assert.equal(filterWinRows("   ").length, 0);
  const hits = filterWinRows("wallpaper");
  assert.ok(hits.some((row) => /wallpaper/i.test(`${row.title} ${row.subtitle}`)));
});

test("Windows search resolves control names to unique sections with the correct back destination", () => {
  assert.deepEqual(filterWinRows("dock").map(row => [row.section, row.page]), [["appearance", "personalization"]]);
  assert.equal(filterWinRows("backup")[0]?.section, "system");
  assert.equal(filterWinRows("auto-lock").filter(row => row.section === "account").length, 1);
});
