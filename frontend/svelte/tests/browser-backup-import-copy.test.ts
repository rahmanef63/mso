import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  IMPORT_PREVIEW_PROMISE,
  IMPORT_PREVIEW_SCOPE,
} from "../src/lib/settings/browser-backup-copy.ts";
import {
  LEGACY_STATE_KIND,
  parseBrowserBackup,
  restoreBrowserPrefs,
  type StorageLike,
} from "../src/lib/settings/browser-backup.ts";
import { SHELL_STORAGE_KEY } from "../src/lib/shell/shell-prefs-store.ts";

// The confirm box is the last thing a user reads before storage is written, so
// its promise has to hold for both file shapes the import accepts: a complete v2
// file replaces every value it lists, and a v1 file lists two of eleven fields, so
// the rest keep what the browser already has. It must also stay explicit about
// the reload and about the blast radius, and must not quietly drop the
// device-only note that lives in the same card.

const CARD = readFileSync(new URL("../src/lib/settings/BrowserBackupCard.svelte", import.meta.url), "utf8");

const STORED = {
  desktop: "macos",
  mobile: "ios",
  override: "auto",
  iosStyle: "classic",
  dockPosition: "left",
  dockVisibility: "smart",
  dockGrouped: true,
  dockSize: "small",
  dockMagnify: false,
  menuBarStats: false,
  menuBarAiUsage: false,
};

function memoryStorage(seed: Record<string, string> = {}): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map<string, string>(Object.entries(seed));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
    dump: () => Object.fromEntries(data),
  };
}

function blobOf(keys: Record<string, string>) {
  const parsed = parseBrowserBackup(JSON.stringify({
    kind: LEGACY_STATE_KIND, schema: 1, appVersion: "1.0.0",
    exportedAt: "2026-01-01T00:00:00.000Z", keys,
  }));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.blob;
}

test("the promise names what replaces, what stays, and the reload", () => {
  assert.match(IMPORT_PREVIEW_PROMISE, /in this file replace yours/);
  assert.match(IMPORT_PREVIEW_PROMISE, /does not include stay as they are/);
  assert.match(IMPORT_PREVIEW_PROMISE, /MSO reloads/);
  // No wholesale claim: a v1 file does not replace the whole preference set.
  assert.doesNotMatch(IMPORT_PREVIEW_PROMISE, /REPLACED/);
  assert.doesNotMatch(IMPORT_PREVIEW_PROMISE, /all (your )?preferences are/i);
  assert.match(IMPORT_PREVIEW_SCOPE, /Files on disk and server settings are untouched/);
});

test("the card renders the shared promise and keeps the device-only note", () => {
  assert.match(CARD, /IMPORT_PREVIEW_PROMISE/);
  assert.match(CARD, /IMPORT_PREVIEW_SCOPE/);
  // The old sentence is gone, so no second copy can drift.
  assert.doesNotMatch(CARD, /preferences are REPLACED/);
  // Unchanged semantics that must survive the copy edit.
  assert.match(CARD, /approved-device identity is deliberately left out/);
  assert.match(CARD, /reload: \(\) => window\.location\.reload\(\)/);
});

test("a complete file replaces every value it lists, as the promise says", () => {
  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(STORED) });
  const complete = { ...STORED, desktop: "windows", mobile: "android", dockPosition: "right", menuBarStats: true };
  assert.equal(restoreBrowserPrefs(blobOf({ [SHELL_STORAGE_KEY]: JSON.stringify(complete) }), storage).ok, true);
  assert.deepEqual(JSON.parse(storage.dump()[SHELL_STORAGE_KEY]!), complete);
});

test("a partial file changes its two fields and leaves the rest, as the promise says", () => {
  const storage = memoryStorage({ [SHELL_STORAGE_KEY]: JSON.stringify(STORED) });
  const partial = { desktop: "windows", mobile: "android" };
  assert.equal(restoreBrowserPrefs(blobOf({ [SHELL_STORAGE_KEY]: JSON.stringify(partial) }), storage).ok, true);
  assert.deepEqual(JSON.parse(storage.dump()[SHELL_STORAGE_KEY]!), { ...STORED, ...partial });
});

test("an unreadable pick goes through the flow refusal, so a staged file survives", () => {
  // A read failure is not a reason to drop an import the user already staged:
  // the card must route it through the refusal that names the surviving file.
  assert.match(CARD, /flow\.readFailed\("That file could not be read\."\)/);
  assert.doesNotMatch(CARD, /flow\.setError\("That file could not be read\."\)/);
  // Which file would be written is still printed in the confirm box.
  assert.match(CARD, /\{view\.pending\.file\} holds/);
});
