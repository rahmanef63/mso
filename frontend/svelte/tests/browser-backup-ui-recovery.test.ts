import { test } from "node:test";
import assert from "node:assert/strict";
import { createBrowserBackupFlow } from "../src/lib/settings/browser-backup-flow.ts";
import {
  ACCENT_KEY,
  BROWSER_PREFS_KIND,
  BROWSER_PREFS_SCHEMA,
  TEXT_SIZE_KEY,
} from "../src/lib/settings/browser-backup.ts";
import { SHELL_STORAGE_KEY } from "../src/lib/shell/shell-prefs-store.ts";

// Settings -> Browser backup shows `snapshot().error` verbatim as a role="alert".
// Two storage failures reach the user with different promises: a clean rollback
// says the current preferences were kept, while a rollback that itself failed
// must admit that some values may have survived. The recoverable path is already
// covered; this pins the non-recoverable wording and what is left in storage.

const SHIPPED_ROW = JSON.stringify({
  desktop: "macos",
  mobile: "ios",
  override: "auto",
  iosStyle: "classic",
  dockPosition: "left",
  dockVisibility: "auto",
  dockGrouped: true,
  menuBarStats: false,
  menuBarAiUsage: false,
});

function backupJson(keys: Record<string, string>) {
  return JSON.stringify({
    kind: BROWSER_PREFS_KIND,
    schema: BROWSER_PREFS_SCHEMA,
    appVersion: "sha-abc",
    exportedAt: "2026-12-01T00:00:00.000Z",
    keys,
  });
}

/** Storage whose first write lands, whose second throws, and whose rollback of
 *  the first also throws - the only way `rolledBack` becomes false. */
function halfBrokenStorage(seed: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(seed));
  let writes = 0;
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes += 1;
      if (writes === 1) { map.set(key, value); return; }
      throw new Error("QuotaExceededError");
    },
    removeItem: (key: string) => { map.delete(key); },
  };
}

test("a rollback that itself fails is reported as unrecoverable and keeps unrelated settings", () => {
  const storage = halfBrokenStorage({ [ACCENT_KEY]: "#111111", [SHELL_STORAGE_KEY]: SHIPPED_ROW });
  let reloads = 0;
  const flow = createBrowserBackupFlow({
    storage: () => storage,
    reload: () => { reloads += 1; },
    appVersion: "sha-abc",
  });

  assert.equal(flow.openFile("b.json", backupJson({ [ACCENT_KEY]: "#222222", [TEXT_SIZE_KEY]: "70" })).ok, true);
  const res = flow.confirm();

  assert.equal(res.ok, false);
  if (res.ok) return;
  // The card renders this string as an alert, so the wording is the user-facing
  // contract: an unrecoverable write must not claim the old values were kept.
  assert.doesNotMatch(res.error, /current preferences were kept/);
  assert.match(res.error, /Some values may not have been restored/);
  assert.match(flow.snapshot().error ?? "", /Some values may not have been restored/);
  assert.equal(flow.snapshot().notice, null);
  assert.equal(flow.snapshot().pending, null);
  assert.equal(reloads, 0, "a failed import must not reload the cockpit");

  // The landed write is left behind because the rollback failed; the key that
  // never landed keeps its old value, and settings outside the file are intact.
  assert.equal(storage.map.get(ACCENT_KEY), "#222222");
  assert.equal(storage.map.get(TEXT_SIZE_KEY), undefined);
  assert.deepEqual(JSON.parse(storage.map.get(SHELL_STORAGE_KEY)!), JSON.parse(SHIPPED_ROW));
});

test("a recoverable rollback makes the narrower promise and stays retryable", () => {
  const map = new Map<string, string>([[ACCENT_KEY, "#111111"], [SHELL_STORAGE_KEY, SHIPPED_ROW]]);
  let writes = 0;
  const storage = {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes += 1;
      if (writes === 2) throw new Error("QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key: string) => { map.delete(key); },
  };
  let reloads = 0;
  const flow = createBrowserBackupFlow({
    storage: () => storage,
    reload: () => { reloads += 1; },
    appVersion: "sha-abc",
  });

  flow.openFile("b.json", backupJson({ [ACCENT_KEY]: "#222222", [TEXT_SIZE_KEY]: "70" }));
  const res = flow.confirm();
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.match(res.error, /current preferences were kept/);
  // No "may not have been restored" on the path that actually put everything back.
  assert.doesNotMatch(res.error, /Some values may not have been restored/);
  assert.equal(storage.map.get(ACCENT_KEY), "#111111");
  assert.deepEqual(JSON.parse(storage.map.get(SHELL_STORAGE_KEY)!), JSON.parse(SHIPPED_ROW));
  assert.equal(reloads, 0);

  // The failure left no pending import behind, so a second confirm is a no-op
  // rather than a silent rewrite.
  assert.equal(flow.snapshot().pending, null);
  assert.equal(flow.confirm().ok, false);
  assert.equal(storage.map.get(ACCENT_KEY), "#111111");
});
