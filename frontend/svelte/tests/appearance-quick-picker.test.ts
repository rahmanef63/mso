import test from "node:test";
import assert from "node:assert/strict";
import { normalizeLiveWallpaper } from "../src/lib/settings/live-wallpaper-prefs.ts";
import { createPrefsController, subscribeSavedTweaks, type PrefsState, type PrefTweaks } from "../src/lib/settings/prefs-api.ts";
import { saveThemePreset } from "../src/lib/settings/theme-presets.ts";

test("live wallpapers accept only bundled IDs on persisted component records", () => {
  assert.equal(normalizeLiveWallpaper({ kind: "component", id: "drift", interactive: true }), "drift");
  assert.equal(normalizeLiveWallpaper({ kind: "component", id: "starfield" }), "starfield");
  for (const value of [undefined, null, "drift", [], { kind: "html", html: "<script>1</script>" },
    { kind: "component", id: "custom" }, { id: "drift" }, { kind: "component", id: "__proto__" }]) {
    assert.equal(normalizeLiveWallpaper(value), null);
  }
});

test("picker and Settings share saved tweaks, preserving legacy shell and wallpaper data", async (t) => {
  const legacyLiveWallpaper = { kind: "html", html: "<p>A saved wallpaper</p>" };
  let prefs: PrefTweaks = {
    preset: "windows", wallpaper: "aurora", liveWallpaper: legacyLiveWallpaper, futureKey: "preserved",
  };
  let releaseWrite: () => void;
  const responseReady = new Promise<void>((resolve) => { releaseWrite = resolve; });
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init: RequestInit | undefined) => {
    if (init?.method !== "POST") return Response.json({ tweaks: prefs });
    writes++;
    prefs = JSON.parse(String(init.body)).tweaks;
    await responseReady;
    return Response.json({ ok: true });
  });

  const pickerStates: PrefsState[] = [];
  const settingsStates: PrefsState[] = [];
  const saved: PrefTweaks[] = [];
  const picker = createPrefsController((state) => pickerStates.push(state));
  const settings = createPrefsController((state) => settingsStates.push(state));
  const unsubscribe = subscribeSavedTweaks((tweaks) => saved.push(tweaks));
  t.after(() => { picker.dispose(); settings.dispose(); unsubscribe(); });
  await Promise.all([picker.refresh(), settings.refresh()]);

  await saveThemePreset(picker, prefs, "not-in-the-gallery");
  assert.equal(writes, 0);
  const picking = saveThemePreset(picker, prefs, "modern-minimal");
  assert.equal(await settings.saveTweaks({ theme: "light" }), false);
  assert.equal(saved.length, 0);
  releaseWrite!();
  await picking;

  assert.equal(writes, 1);
  assert.equal(prefs.preset, "modern-minimal");
  assert.equal(prefs.shell?.desktop, "windows");
  assert.equal(prefs.wallpaper, "aurora");
  assert.equal(prefs.futureKey, "preserved");
  assert.deepEqual(prefs.liveWallpaper, legacyLiveWallpaper);
  assert.deepEqual(saved, [prefs]);
  assert.equal(pickerStates.at(-1)?.kind, "ready");

  const settingsView = settingsStates.at(-1);
  assert.equal(settingsView?.kind, "ready");
  assert.equal(settingsView.prefs.tweaks?.preset, "modern-minimal");
  assert.equal(await settings.saveTweaks({ liveWallpaper: { kind: "component", id: "drift" } }), true);
  assert.equal(prefs.preset, "modern-minimal");
  assert.equal(normalizeLiveWallpaper(prefs.liveWallpaper), "drift");
});
