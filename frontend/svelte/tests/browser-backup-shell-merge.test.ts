import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACCENT_KEY,
  BROWSER_PREFS_KIND,
  BROWSER_PREFS_SCHEMA,
  LEGACY_STATE_KIND,
  TEXT_SIZE_KEY,
  parseBrowserBackup,
  restoreBrowserPrefs,
  validateStoredValue,
  type BrowserPrefsBlob,
  type StorageLike,
} from "../src/lib/settings/browser-backup.ts";
import { SHELL_STORAGE_KEY } from "../src/lib/shell/shell-prefs-store.ts";

// A v1 `sv:shell` row carried { desktop, mobile }; this build stores eleven fields
// in that key. Importing the old row must change only the two fields it
// describes, keep every dock and menu-bar preference the user already has, and
// still honour a value the file states explicitly (including one equal to the
// default). Malformed rows stay refused and the write stays all-or-nothing.

const CURRENT_ROW = {
  desktop: "macos",
  mobile: "ios",
  override: "windows",
  iosStyle: "modern",
  dockPosition: "left",
  dockVisibility: "auto",
  dockGrouped: true,
  dockSize: "small",
  dockMagnify: false,
  menuBarStats: false,
  menuBarAiUsage: false,
};

const V1_SHELL_ROW = JSON.stringify({ desktop: "windows", mobile: "android" });

function memoryStorage(seed: Record<string, string> = {}): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map<string, string>(Object.entries(seed));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
    dump: () => Object.fromEntries(data),
  };
}

/** The v1 envelope shape from 0c324015^ collectLocalState(). */
function legacyOf(keys: Record<string, string>) {
  return JSON.stringify({
    kind: LEGACY_STATE_KIND,
    schema: 1,
    appVersion: "1.0.0",
    exportedAt: "2026-01-01T00:00:00.000Z",
    keys,
  });
}

function blobOf(keys: Record<string, string>): BrowserPrefsBlob {
  return { kind: BROWSER_PREFS_KIND, schema: BROWSER_PREFS_SCHEMA, appVersion: "x", exportedAt: "2026-01-01T00:00:00.000Z", keys };
}

function parsedLegacy(keys: Record<string, string>): BrowserPrefsBlob {
  const parsed = parseBrowserBackup(legacyOf(keys));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.blob;
}

function storedRow(storage: StorageLike): Record<string, unknown> {
  const raw = storage.getItem(SHELL_STORAGE_KEY);
  assert.ok(raw, "sv:shell should still be stored");
  return JSON.parse(raw) as Record<string, unknown>;
}

test("a synthetic v1 partial row keeps dock and menu-bar fields it never carried", () => {
  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW) });
  const result = restoreBrowserPrefs(parsedLegacy({ [SHELL_STORAGE_KEY]: V1_SHELL_ROW }), storage);
  assert.deepEqual(result, { ok: true, restored: [SHELL_STORAGE_KEY] });

  assert.deepEqual(storedRow(storage), {
    ...CURRENT_ROW,
    desktop: "windows",
    mobile: "android",
  });
});

test("a v1 partial row still updates unrelated keys the file does carry", () => {
  const storage = memoryStorage({
    [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW),
    [ACCENT_KEY]: "#111111",
    [TEXT_SIZE_KEY]: "10",
  });
  const result = restoreBrowserPrefs(
    parsedLegacy({
      [SHELL_STORAGE_KEY]: V1_SHELL_ROW,
      [ACCENT_KEY]: "#0A84FF",
      [TEXT_SIZE_KEY]: "20",
    }),
    storage,
  );
  assert.equal(result.ok, true);
  assert.equal(storage.getItem(ACCENT_KEY), "#0a84ff");
  assert.equal(storage.getItem(TEXT_SIZE_KEY), "20");
  assert.equal(storedRow(storage).dockGrouped, true);
});

test("explicit imported values win, including a field set to its default", () => {
  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW) });
  const explicit = JSON.stringify({
    desktop: "dashboard",
    dockPosition: "bottom",
    dockVisibility: "always",
    dockGrouped: false,
    menuBarStats: true,
    menuBarAiUsage: true,
  });
  const result = restoreBrowserPrefs(parsedLegacy({ [SHELL_STORAGE_KEY]: explicit }), storage);
  assert.equal(result.ok, true);
  assert.deepEqual(storedRow(storage), {
    ...CURRENT_ROW,
    desktop: "dashboard",
    dockPosition: "bottom",
    dockVisibility: "always",
    dockGrouped: false,
    menuBarStats: true,
    menuBarAiUsage: true,
  });
});

test("a full v2 row is still restored whole", () => {
  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW) });
  const incoming = { ...CURRENT_ROW, desktop: "windows", dockPosition: "right", menuBarStats: true };
  const result = restoreBrowserPrefs(blobOf({ [SHELL_STORAGE_KEY]: JSON.stringify(incoming) }), storage);
  assert.equal(result.ok, true);
  assert.deepEqual(storedRow(storage), incoming);
});

test("a malformed row is skipped and the stored row is untouched", () => {
  for (const raw of ["not json", "[]", JSON.stringify("macos"), JSON.stringify({}), JSON.stringify({ desktop: "amiga", dockGrouped: "yes" })]) {
    assert.equal(validateStoredValue(SHELL_STORAGE_KEY, raw), null, raw);
  }

  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW) });
  const blob = parsedLegacy({ [SHELL_STORAGE_KEY]: JSON.stringify({ desktop: "amiga" }) });
  assert.deepEqual(blob.keys, {});
  const result = restoreBrowserPrefs(blob, storage);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Nothing in this file/);
  assert.deepEqual(storedRow(storage), CURRENT_ROW);
});

test("one unusable member is dropped while the usable ones still apply", () => {
  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW) });
  const mixed = JSON.stringify({ desktop: "windows", dockGrouped: "yes", menuBarStats: false });
  const result = restoreBrowserPrefs(parsedLegacy({ [SHELL_STORAGE_KEY]: mixed }), storage);
  assert.equal(result.ok, true);
  // dockGrouped stays true: the file's value was unusable, so it is not treated
  // as an instruction to reset it.
  assert.deepEqual(storedRow(storage), { ...CURRENT_ROW, desktop: "windows", menuBarStats: false });
});

test("denied and unknown keys are still refused and never written", () => {
  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW) });
  const parsed = parseBrowserBackup(legacyOf({
    "mso.device.id": "a".repeat(32),
    "sv:dock": JSON.stringify({ size: "large", magnify: false }),
    [SHELL_STORAGE_KEY]: V1_SHELL_ROW,
  }));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(
    parsed.skipped.map((row) => [row.key, row.reason]),
    [["mso.device.id", "security"], ["sv:dock", "unknown"]],
  );
  restoreBrowserPrefs(parsed.blob, storage);
  assert.equal(storage.getItem("mso.device.id"), null);
  assert.equal(storage.getItem("sv:dock"), null);
  assert.equal(storedRow(storage).desktop, "windows");
});

test("a refused write rolls the merged row back to the previous values", () => {
  const seeded = {
    [ACCENT_KEY]: "#111111",
    [SHELL_STORAGE_KEY]: JSON.stringify(CURRENT_ROW),
  };
  const data = new Map<string, string>(Object.entries(seeded));
  let writes = 0;
  const storage: StorageLike = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      writes += 1;
      if (writes === 2) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
    removeItem: (key) => { data.delete(key); },
  };
  const result = restoreBrowserPrefs(
    blobOf({ [ACCENT_KEY]: "#222222", [SHELL_STORAGE_KEY]: V1_SHELL_ROW }),
    storage,
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.rolledBack, true);
  // The accent write landed first and must be undone; the shell row never landed.
  assert.equal(data.get(ACCENT_KEY), "#111111");
  assert.deepEqual(JSON.parse(data.get(SHELL_STORAGE_KEY)!), CURRENT_ROW);
});
