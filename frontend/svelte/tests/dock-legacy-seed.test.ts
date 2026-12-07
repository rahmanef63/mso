import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDockMigration,
  planDockMigration,
  type DockSizeChoice,
} from "../src/lib/shell/dock-appearance.ts";
import { normalizeShellPrefs } from "../src/lib/shell/shell-prefs-store.ts";
import type { StorageLike } from "../src/lib/shell/shell-prefs-store.ts";

// Prototype of the one-shot legacy seed for the two v1 dock preferences.
// v1 schema, verified against frontend/slices/appshell/lib/dock-prefs.ts at
// 0c324015^:  key "sv:dock", { size: "small"|"medium"|"large", magnify: boolean }.
// Nothing runs at startup; these tests drive a synthetic storage only.

const V1_ALL_ON = JSON.stringify({ size: "large", magnify: false });

function storageOf(entries: Record<string, string>): StorageLike & { dump: () => Record<string, string>; writes: () => number } {
  const data = new Map<string, string>(Object.entries(entries));
  let writes = 0;
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { writes += 1; data.set(key, value); },
    dump: () => Object.fromEntries(data),
    writes: () => writes,
  };
}

const shellRow = (storage: { getItem: (key: string) => string | null }) =>
  JSON.parse(storage.getItem("sv:shell")!) as Record<string, unknown>;

test("an empty shell row takes both v1 fields, leaving every other field alone", () => {
  const storage = storageOf({ "sv:dock": V1_ALL_ON, "sv:shell": JSON.stringify({ desktop: "windows", mobile: "android" }) });
  const plan = applyDockMigration(storage);
  assert.deepEqual(plan, { changed: true, patch: { dockSize: "large", dockMagnify: false } });

  const row = shellRow(storage);
  assert.equal(row.desktop, "windows");
  assert.equal(row.mobile, "android");
  assert.equal(row.dockSize, "large");
  assert.equal(row.dockMagnify, false);
});

test("explicit v2 values win, field by field, including at the default", () => {
  assert.deepEqual(planDockMigration({ dockSize: "small" }, { size: "large", magnify: false }), {
    patch: { dockMagnify: false }, changed: true,
  });
  assert.deepEqual(planDockMigration({ dockSize: "auto", dockMagnify: true }, { size: "large", magnify: false }), {
    patch: {}, changed: false,
  });
  assert.deepEqual(planDockMigration({}, { magnify: true }), {
    patch: { dockMagnify: true }, changed: true,
  });
});

test("repeating the seed is idempotent and stops writing", () => {
  const storage = storageOf({ "sv:dock": V1_ALL_ON, "sv:shell": JSON.stringify({ desktop: "macos", mobile: "ios" }) });
  const first = applyDockMigration(storage);
  assert.equal(first.changed, true);
  const afterFirst = storage.dump()["sv:shell"];
  const writesAfterFirst = storage.writes();

  const second = applyDockMigration(storage);
  assert.deepEqual(second, { changed: false, patch: {} });
  assert.equal(storage.dump()["sv:shell"], afterFirst, "second run must not rewrite the row");
  assert.equal(storage.writes(), writesAfterFirst, "second run must not write at all");

  // A third run is still a no-op, so a startup hook could call it every boot.
  assert.deepEqual(applyDockMigration(storage), { changed: false, patch: {} });
});

test("a malformed or absent legacy record seeds nothing", () => {
  for (const legacy of [undefined, "{not json", "large", "42", "[]", JSON.stringify({ size: "huge" }), JSON.stringify({ size: 64, magnify: "no" })]) {
    const storage = storageOf(legacy === undefined ? {} : { "sv:dock": legacy });
    assert.deepEqual(applyDockMigration(storage), { changed: false, patch: {} }, String(legacy));
    assert.deepEqual(storage.dump(), legacy === undefined ? {} : { "sv:dock": legacy }, "storage untouched");
  }
});

test("unrelated localStorage keys are byte-identical after a seed", () => {
  const storage = storageOf({
    "sv:dock": V1_ALL_ON,
    "sv:shell": JSON.stringify({ desktop: "macos" }),
    "mso.shell.accent": "#123456",
    "mso.shell.textSize": "20",
    "mso:desktop-widgets": JSON.stringify({ on: true, enabled: ["cpu"], sizes: { cpu: "l" } }),
    "mso.device.id": "do-not-touch",
  });
  const before = storage.dump();
  applyDockMigration(storage);
  const after = storage.dump();
  for (const key of Object.keys(before)) {
    if (key === "sv:shell") continue;
    assert.equal(after[key], before[key], key);
  }
  assert.deepEqual(JSON.parse(after["sv:shell"]!), { desktop: "macos", dockSize: "large", dockMagnify: false });
});

test("the seeded fields survive normalization now that ShellPrefs carries them", () => {
  // This used to be the prototype's blocking limit. With dockSize/dockMagnify in
  // ShellPrefs the app's own writer keeps them, so the seed is durable.
  const storage = storageOf({ "sv:dock": V1_ALL_ON, "sv:shell": JSON.stringify({ desktop: "macos" }) });
  applyDockMigration(storage);
  const normalized = normalizeShellPrefs(shellRow(storage));
  assert.equal(normalized.dockSize, "large");
  assert.equal(normalized.dockMagnify, false);
});

test("a storage that refuses writes reports no change instead of throwing", () => {
  const storage: StorageLike = {
    getItem: () => JSON.stringify({ desktop: "macos" }),
    setItem: () => { throw new Error("QuotaExceededError"); },
  };
  // The legacy key is read from the same storage, so this row also answers sv:dock:
  // it parses as a shell row with no size/magnify, i.e. nothing to seed.
  assert.deepEqual(applyDockMigration(storage), { changed: false, patch: {} });

  const throwingLegacy: StorageLike = {
    getItem: (key: string) => (key === "sv:dock" ? V1_ALL_ON : JSON.stringify({ desktop: "macos" })),
    setItem: () => { throw new Error("QuotaExceededError"); },
  };
  assert.deepEqual(applyDockMigration(throwingLegacy), { changed: false, patch: {} });
});

test("the size patch is always one of the four accepted choices", () => {
  const choices: DockSizeChoice[] = ["auto", "small", "medium", "large"];
  for (const size of choices) {
    const plan = planDockMigration({}, { size });
    if (plan.patch.dockSize !== undefined) assert.ok(choices.includes(plan.patch.dockSize));
    if (size === "auto") assert.equal(plan.patch.dockSize, undefined, "auto is never seeded");
  }
});
