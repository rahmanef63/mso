import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDockMigration,
  type DockSizeChoice,
} from "../src/lib/shell/dock-appearance.ts";
import {
  DEFAULT_SHELL_PREFS,
  normalizeShellPrefs,
  readLocalShellPrefs,
  SHELL_STORAGE_KEY,
  writeLocalShellPrefs,
  type StorageLike,
} from "../src/lib/shell/shell-prefs-store.ts";

// Lifecycle regression for the v1 dock seed once ShellPrefs carries the fields.
// A "launch" is the app's own boot order: applyDockMigration() first, then
// readLocalShellPrefs(). Synthetic storage only.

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

const LAUNCH_ORDER = (storage: StorageLike) => {
  applyDockMigration(storage);
  return readLocalShellPrefs(storage);
};

const V1_LEGACY = JSON.stringify({ size: "large", magnify: false });

test("first launch imports the two v1 fields and the second launch keeps them", () => {
  const storage = storageOf({
    "sv:dock": V1_LEGACY,
    [SHELL_STORAGE_KEY]: JSON.stringify({ desktop: "windows" }),
  });

  const first = LAUNCH_ORDER(storage);
  assert.equal(first.prefs.dockSize, "large");
  assert.equal(first.prefs.dockMagnify, false);
  assert.equal(first.prefs.desktop, "windows", "unrelated v2 choice preserved");

  const afterFirst = storage.dump()[SHELL_STORAGE_KEY];
  const writesAfterFirst = storage.writes();

  const second = LAUNCH_ORDER(storage);
  assert.equal(second.prefs.dockSize, "large", "the seeded value is durable, not lost again");
  assert.equal(second.prefs.dockMagnify, false);
  assert.equal(second.prefs.desktop, "windows");
  assert.equal(storage.dump()[SHELL_STORAGE_KEY], afterFirst, "second launch must not rewrite the row");
  assert.equal(storage.writes(), writesAfterFirst, "second launch performs no write");
});

test("an existing v2 choice is never overwritten by the legacy record", () => {
  const storage = storageOf({
    "sv:dock": V1_LEGACY,
    [SHELL_STORAGE_KEY]: JSON.stringify({ desktop: "macos", dockSize: "small", dockMagnify: true }),
  });
  const before = storage.dump()[SHELL_STORAGE_KEY];
  const launched = LAUNCH_ORDER(storage);
  assert.equal(launched.prefs.dockSize, "small");
  assert.equal(launched.prefs.dockMagnify, true);
  assert.equal(storage.dump()[SHELL_STORAGE_KEY], before);
  assert.equal(storage.writes(), 0);
});

test("only the missing field is imported", () => {
  const storage = storageOf({
    "sv:dock": V1_LEGACY,
    [SHELL_STORAGE_KEY]: JSON.stringify({ desktop: "macos", dockSize: "medium" }),
  });
  const launched = LAUNCH_ORDER(storage);
  assert.equal(launched.prefs.dockSize, "medium", "explicit size kept");
  assert.equal(launched.prefs.dockMagnify, false, "missing flag imported");
  assert.equal(storage.writes(), 1);
});

test("a malformed legacy record launches on the defaults without writing", () => {
  for (const legacy of ["{not json", JSON.stringify({ size: "huge" }), JSON.stringify({ magnify: "yes" }), "[]"]) {
    const storage = storageOf({ "sv:dock": legacy, [SHELL_STORAGE_KEY]: JSON.stringify({ desktop: "macos" }) });
    const launched = LAUNCH_ORDER(storage);
    assert.deepEqual(launched.prefs, { ...DEFAULT_SHELL_PREFS, desktop: "macos" }, legacy);
    assert.equal(storage.writes(), 0, legacy);
  }
});

test("normalization validates both fields and keeps a written row round-tripping", () => {
  const valid = normalizeShellPrefs({ dockSize: "large", dockMagnify: false });
  assert.equal(valid.dockSize, "large");
  assert.equal(valid.dockMagnify, false);

  const malformed = normalizeShellPrefs({ dockSize: "gigantic", dockMagnify: "yes" });
  assert.equal(malformed.dockSize, "auto");
  assert.equal(malformed.dockMagnify, true);

  // A row that only carries the new fields is not "corrupt".
  const storage = storageOf({ [SHELL_STORAGE_KEY]: JSON.stringify({ dockSize: "small" }) });
  const read = readLocalShellPrefs(storage);
  assert.equal(read.corrupt, false);
  assert.equal(read.prefs.dockSize, "small");

  // Durable across the app's own writer now that ShellPrefs carries them.
  const prefs = { ...DEFAULT_SHELL_PREFS, dockSize: "small" as DockSizeChoice, dockMagnify: false };
  assert.equal(writeLocalShellPrefs(prefs, storage), true);
  assert.deepEqual(readLocalShellPrefs(storage).prefs, prefs);
});

test("a browser with no legacy key is untouched by the seed", () => {
  const storage = storageOf({ [SHELL_STORAGE_KEY]: JSON.stringify({ desktop: "macos" }) });
  const before = storage.dump()[SHELL_STORAGE_KEY];
  LAUNCH_ORDER(storage);
  assert.equal(storage.dump()[SHELL_STORAGE_KEY], before);
  assert.equal(storage.writes(), 0);
});
