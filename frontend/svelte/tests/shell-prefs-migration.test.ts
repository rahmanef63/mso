import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SHELL_PREFS,
  extractShellPrefsFromTweaks,
} from "../src/lib/shell/shell-prefs-store.ts";

// v1 migration range: the legacy writer stored the chosen shell id in
// `tweaks.preset`. A modern-ish but empty/invalid `tweaks.shell` object must not
// hide that preset; only a shell object with at least one usable field may win.

test("an empty tweaks.shell does not mask a legacy windows preset", () => {
  const migrated = extractShellPrefsFromTweaks({ shell: {}, preset: "windows" });
  assert.equal(migrated.prefs.desktop, "windows");
  assert.equal(migrated.prefs.override, "windows");
  assert.equal(migrated.migratedFromLegacyPreset, true);
  assert.equal(migrated.preservedPalettePreset, null);
});

test("an invalid desktop field does not mask a legacy android preset", () => {
  const migrated = extractShellPrefsFromTweaks({ shell: { desktop: "linux" }, preset: "android" });
  assert.equal(migrated.prefs.mobile, "android");
  assert.equal(migrated.prefs.override, "android");
  assert.equal(migrated.migratedFromLegacyPreset, true);
});

test("an invalid mobile field does not mask a legacy windows preset", () => {
  const migrated = extractShellPrefsFromTweaks({ shell: { mobile: "beos" }, preset: "windows" });
  assert.equal(migrated.prefs.desktop, "windows");
  assert.equal(migrated.prefs.override, "windows");
  assert.equal(migrated.migratedFromLegacyPreset, true);
});

test("a shell object with a valid field still wins over a legacy preset", () => {
  const modern = extractShellPrefsFromTweaks({ shell: { desktop: "dashboard" }, preset: "windows" });
  assert.equal(modern.prefs.desktop, "dashboard");
  assert.equal(modern.prefs.override, DEFAULT_SHELL_PREFS.override);
  assert.equal(modern.migratedFromLegacyPreset, false);
});

test("an explicit false dock field counts as a valid modern shell object", () => {
  const modern = extractShellPrefsFromTweaks({ shell: { dockGrouped: false }, preset: "windows" });
  assert.equal(modern.prefs.dockGrouped, false);
  assert.equal(modern.prefs.desktop, DEFAULT_SHELL_PREFS.desktop);
  assert.equal(modern.migratedFromLegacyPreset, false);
});

test("an array or palette preset keeps the previous fallback behaviour", () => {
  const arrayShell = extractShellPrefsFromTweaks({ shell: [] as never, preset: "modern-minimal" });
  assert.deepEqual(arrayShell.prefs, DEFAULT_SHELL_PREFS);
  assert.equal(arrayShell.migratedFromLegacyPreset, false);
  assert.equal(arrayShell.preservedPalettePreset, "modern-minimal");

  const palette = extractShellPrefsFromTweaks({ preset: "modern-minimal" });
  assert.deepEqual(palette.prefs, DEFAULT_SHELL_PREFS);
  assert.equal(palette.preservedPalettePreset, "modern-minimal");
});
