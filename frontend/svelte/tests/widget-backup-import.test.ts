import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collectBrowserPrefs,
  isKnownKey,
  parseBrowserBackup,
  restoreBrowserPrefs,
  type StorageLike,
} from "../src/lib/settings/browser-backup.ts";
import { createBrowserBackupFlow } from "../src/lib/settings/browser-backup-flow.ts";
import { WIDGET_STORAGE_KEY } from "../src/lib/shell/widget-registry.ts";
import { SHELL_STORAGE_KEY } from "../src/lib/shell/shell-prefs-store.ts";

// Widget state in a backup: known configuration only (on/enabled/sizes), previewed
// before it applies, and never at the cost of coordinates the browser already has.
// Synthetic storage only.

const WIDGET = WIDGET_STORAGE_KEY;

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(seed));
  let writes = 0;
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { writes += 1; data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
    dump: () => Object.fromEntries(data),
    writes: () => writes,
  };
}

const legacyFile = (keys: Record<string, string>) => JSON.stringify({
  kind: "mso.local-state", schema: 1, appVersion: "1.0.0",
  exportedAt: "2026-01-01T00:00:00.000Z", keys,
});

test("widget configuration imports; the browser's own coordinates survive", () => {
  const storage = memoryStorage({
    [WIDGET]: JSON.stringify({ on: false, enabled: ["mem"], sizes: { mem: "s" }, positions: { mem: { x: 4, y: 8 } } }),
    "mso.shell.accent": "#111111",
  });
  const parsed = parseBrowserBackup(legacyFile({
    [WIDGET]: JSON.stringify({ on: "0", enabled: ["cpu", "clock", "not-a-widget"], sizes: { cpu: "l", mem: "huge" }, positions: { cpu: { x: 1, y: 2 } } }),
  }));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.accepted, [WIDGET]);
  assert.deepEqual(JSON.parse(parsed.blob.keys[WIDGET]!), { on: false, enabled: ["cpu", "clock"], sizes: { cpu: "l" } });

  let reloads = 0;
  const flow = createBrowserBackupFlow({ storage: () => storage, reload: () => { reloads += 1; }, appVersion: "x" });
  assert.equal(flow.openFile("v1.json", legacyFile({ [WIDGET]: JSON.stringify({ on: "1", enabled: ["clock"] }) })).ok, true);
  assert.equal(storage.writes(), 0, "preview writes nothing");
  assert.equal(flow.confirm().ok, true);
  assert.equal(reloads, 1);

  const row = JSON.parse(storage.dump()[WIDGET]!);
  assert.equal(row.on, true);
  assert.deepEqual(row.enabled, ["clock"]);
  assert.deepEqual(row.positions, { mem: { x: 4, y: 8 } }, "stored coordinates are kept");
  assert.equal(storage.dump()["mso.shell.accent"], "#111111", "unrelated key untouched");
  assert.equal(storage.dump()[SHELL_STORAGE_KEY], undefined, "no shell row is invented");
});

test("a record with no known configuration is skipped, not written", () => {
  for (const raw of ["{not json", "[]", "{}", JSON.stringify({ enabled: ["nope"] }), JSON.stringify({ sizes: { cpu: "xl" } })]) {
    const parsed = parseBrowserBackup(legacyFile({ [WIDGET]: raw }));
    assert.equal(parsed.ok, true, raw);
    if (!parsed.ok) continue;
    assert.deepEqual(parsed.skipped, [{ key: WIDGET, reason: "invalid" }], raw);
    assert.deepEqual(parsed.blob.keys, {}, raw);
  }
  const storage = memoryStorage({ [WIDGET]: JSON.stringify({ on: true, enabled: ["cpu"] }) });
  const before = storage.dump()[WIDGET];
  const flow = createBrowserBackupFlow({ storage: () => storage, reload: () => {}, appVersion: "x" });
  assert.equal(flow.openFile("v1.json", legacyFile({ [WIDGET]: "{}" })).ok, false);
  assert.equal(storage.dump()[WIDGET], before);
  assert.equal(storage.writes(), 0);
});

test("an explicitly empty desktop stays empty and the export allowlist is unchanged", () => {
  const parsed = parseBrowserBackup(legacyFile({ [WIDGET]: JSON.stringify({ on: true, enabled: [] }) }));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(JSON.parse(parsed.blob.keys[WIDGET]!), { on: true, enabled: [], sizes: {} });

  assert.equal(isKnownKey(WIDGET), false, "widget state is import-only, never exported");
  const storage = memoryStorage({ [WIDGET]: JSON.stringify({ on: true, enabled: ["cpu"] }), "mso.shell.accent": "#123456" });
  assert.deepEqual(Object.keys(collectBrowserPrefs(storage, "x", new Date("2026-12-07T00:00:00.000Z")).blob.keys), ["mso.shell.accent"]);
});

test("a refused widget write rolls storage back", () => {
  const seeded = { [WIDGET]: JSON.stringify({ on: true, enabled: ["cpu"], sizes: {}, positions: { cpu: { x: 2, y: 3 } } }) };
  const data = new Map(Object.entries(seeded));
  const storage: StorageLike = {
    getItem: (k) => data.get(k) ?? null,
    setItem: () => { throw new Error("QuotaExceededError"); },
    removeItem: (k) => data.delete(k),
  };
  const parsed = parseBrowserBackup(legacyFile({ [WIDGET]: JSON.stringify({ on: false }) }));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const result = restoreBrowserPrefs(parsed.blob, storage);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(result.rolledBack, true);
  assert.equal(data.get(WIDGET), seeded[WIDGET], "previous widget row restored");
});
