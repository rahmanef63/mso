import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SHELL_PREFS,
  buildShellTweaksPatch,
  extractShellPrefsFromTweaks,
  readLocalShellPrefs,
  writeLocalShellPrefs,
  type StorageLike,
} from "../src/lib/shell/shell-prefs-store.ts";

// Integration of the Settings/Tweaks wiring against a simulated localStorage:
// initial legacy selection -> persist -> reload -> reset -> reload. This is the
// store contract WorkspaceRoot.bootstrapRemotePrefs and SettingsApp.updateShell
// rely on; it is not a browser render.

function memoryStorage(seed: Record<string, string> = {}): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    dump: () => Object.fromEntries(data),
  };
}

test("an initial legacy preset becomes the local selection and survives a reload", () => {
  const storage = memoryStorage();
  const boot = readLocalShellPrefs(storage);
  assert.equal(boot.hadStored, false);

  const migrated = extractShellPrefsFromTweaks({ preset: "windows", theme: "dark" }, boot.prefs);
  assert.equal(migrated.migratedFromLegacyPreset, true);
  assert.equal(migrated.prefs.desktop, "windows");
  assert.equal(migrated.prefs.override, "windows");

  assert.equal(writeLocalShellPrefs(migrated.prefs, storage), true);
  const reload = readLocalShellPrefs(storage);
  assert.equal(reload.hadStored, true);
  assert.equal(reload.prefs.desktop, "windows");
  assert.equal(reload.prefs.override, "windows");
});

test("the fc1ab837 guard still migrates when tweaks.shell is empty or invalid", () => {
  for (const shell of [{}, { desktop: "linux" }, { mobile: "beos" }] as const) {
    const storage = memoryStorage();
    const extracted = extractShellPrefsFromTweaks(
      { shell: shell as never, preset: "android" },
      readLocalShellPrefs(storage).prefs,
    );
    assert.equal(extracted.migratedFromLegacyPreset, true, JSON.stringify(shell));
    assert.equal(extracted.prefs.mobile, "android");
    assert.equal(writeLocalShellPrefs(extracted.prefs, storage), true);
    assert.equal(readLocalShellPrefs(storage).prefs.mobile, "android");
  }
});

test("a Settings save writes the modern shell shape and clears the legacy preset", () => {
  const next = { ...DEFAULT_SHELL_PREFS, desktop: "dashboard" as const };
  const patch = buildShellTweaksPatch(next, { preset: "windows", theme: "dark" });
  assert.equal(patch.preset, null);

  const extracted = extractShellPrefsFromTweaks(patch, DEFAULT_SHELL_PREFS);
  assert.equal(extracted.migratedFromLegacyPreset, false);
  assert.equal(extracted.prefs.desktop, "dashboard");

  const storage = memoryStorage();
  writeLocalShellPrefs(extracted.prefs, storage);
  assert.equal(readLocalShellPrefs(storage).prefs.desktop, "dashboard");
});

test("reset to defaults survives a reload and marks the local choice as explicit", () => {
  const storage = memoryStorage();
  writeLocalShellPrefs({ ...DEFAULT_SHELL_PREFS, desktop: "windows" }, storage);
  assert.equal(readLocalShellPrefs(storage).prefs.desktop, "windows");

  writeLocalShellPrefs(DEFAULT_SHELL_PREFS, storage);
  const afterReset = readLocalShellPrefs(storage);
  assert.equal(afterReset.hadStored, true, "a reset is still an explicit local choice");
  assert.deepEqual(afterReset.prefs, DEFAULT_SHELL_PREFS);

  const reload = readLocalShellPrefs(storage);
  assert.deepEqual(reload.prefs, DEFAULT_SHELL_PREFS);
  // WorkspaceRoot only applies server tweaks when hadStored is false, so the
  // reset must keep winning over a legacy preset on the next bootstrap.
  const extracted = extractShellPrefsFromTweaks({ preset: "windows" }, reload.prefs);
  assert.equal(extracted.prefs.desktop, "windows");
  assert.equal(reload.hadStored, true);
});
