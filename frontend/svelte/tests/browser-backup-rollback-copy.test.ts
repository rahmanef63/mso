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

// Settings -> Browser backup shows the flow error verbatim as role="alert".
// A refused write ends two ways, and the copy must not blur them:
//
//   complete rollback  -> nothing changed, so say so plainly
//   incomplete rollback -> something did change, so send the user to review
//                         their settings instead of claiming they were kept
//
// Before this test, the incomplete path appended "Some values may not have been
// restored." to a sentence that still said the current preferences were kept.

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

const backupJson = (keys: Record<string, string>) => JSON.stringify({
  kind: BROWSER_PREFS_KIND,
  schema: BROWSER_PREFS_SCHEMA,
  appVersion: "sha-abc",
  exportedAt: "2026-12-01T00:00:00.000Z",
  keys,
});

function flowWith(storage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}) {
  const reloads = { count: 0 };
  const flow = createBrowserBackupFlow({
    storage: () => storage,
    reload: () => { reloads.count += 1; },
    appVersion: "sha-abc",
  });
  return { flow, reloads };
}

test("a complete rollback says nothing changed and does not claim a partial restore", () => {
  const map = new Map<string, string>([[ACCENT_KEY, "#111111"], [SHELL_STORAGE_KEY, SHIPPED_ROW]]);
  let writes = 0;
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes += 1;
      if (writes === 2) throw new Error("QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key: string) => { map.delete(key); },
  };
  const { flow, reloads } = flowWith(storage);

  flow.openFile("b.json", backupJson({ [ACCENT_KEY]: "#222222", [TEXT_SIZE_KEY]: "70" }));
  const res = flow.confirm();
  assert.equal(res.ok, false);
  if (res.ok) return;

  const message = flow.snapshot().error ?? "";
  assert.match(message, /No changes were made/);
  assert.match(message, /current preferences were kept/i);
  assert.doesNotMatch(message, /may not have been restored/);
  assert.equal(flow.snapshot().notice, null);
  assert.equal(flow.snapshot().pending, null);
  assert.equal(reloads.count, 0);
  // Everything really is back where it started.
  assert.equal(map.get(ACCENT_KEY), "#111111");
  assert.deepEqual(JSON.parse(map.get(SHELL_STORAGE_KEY)!), JSON.parse(SHIPPED_ROW));
});

test("an incomplete rollback asks the user to review settings instead of claiming they were kept", () => {
  const map = new Map<string, string>([[ACCENT_KEY, "#111111"], [SHELL_STORAGE_KEY, SHIPPED_ROW]]);
  let writes = 0;
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes += 1;
      if (writes === 1) { map.set(key, value); return; }
      throw new Error("QuotaExceededError");
    },
    removeItem: (key: string) => { map.delete(key); },
  };
  const { flow, reloads } = flowWith(storage);

  flow.openFile("b.json", backupJson({ [ACCENT_KEY]: "#222222", [TEXT_SIZE_KEY]: "70" }));
  const res = flow.confirm();
  assert.equal(res.ok, false);
  if (res.ok) return;

  const message = flow.snapshot().error ?? "";
  assert.match(message, /review/i);
  assert.doesNotMatch(message, /current preferences were kept/i);
  assert.doesNotMatch(message, /No changes were made/);
  assert.equal(flow.snapshot().notice, null);
  assert.equal(flow.snapshot().pending, null);
  assert.equal(reloads.count, 0);
  // The write that landed is still there, which is exactly why the copy must not
  // promise the old value. A setting outside the file is untouched.
  assert.equal(map.get(ACCENT_KEY), "#222222");
  assert.equal(map.get(TEXT_SIZE_KEY), undefined);
  assert.deepEqual(JSON.parse(map.get(SHELL_STORAGE_KEY)!), JSON.parse(SHIPPED_ROW));
});
