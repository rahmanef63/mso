import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_LOCK_CHOICES,
  autoLockLabel,
  autoLockPatch,
  isAutoLockMinutes,
  parseAutoLockMinutes,
} from "../src/lib/settings/settings-autolock.ts";
import {
  SETTINGS_SECTIONS,
  filterSections,
  sectionById,
} from "../src/lib/settings/settings-sections.ts";
import {
  ApiError,
  createPrefsController,
  readPrefs,
  savePrefs,
  type PrefsState,
} from "../src/lib/settings/prefs-api.ts";

const signal = new AbortController().signal;

test("auto-lock choices are the only writable values", () => {
  assert.deepEqual([...AUTO_LOCK_CHOICES], [0, 1, 5, 15, 30, 60]);
  for (const value of AUTO_LOCK_CHOICES) assert.equal(isAutoLockMinutes(value), true, String(value));
  for (const value of [2, 3, 7, 45, -1, 1.5, "15", null, undefined, Number.NaN]) {
    assert.equal(isAutoLockMinutes(value), false, String(value));
  }
});

test("parseAutoLockMinutes defaults a hand-edited store to off", () => {
  assert.equal(parseAutoLockMinutes(15), 15);
  assert.equal(parseAutoLockMinutes(0), 0);
  for (const value of [undefined, null, "30", 7, {}, []]) assert.equal(parseAutoLockMinutes(value), 0, JSON.stringify(value));
});

test("autoLockLabel and autoLockPatch read and write the tweaks key", () => {
  assert.equal(autoLockLabel(0), "Off");
  assert.equal(autoLockLabel(1), "After 1 minute");
  assert.equal(autoLockLabel(30), "After 30 minutes");
  assert.deepEqual(autoLockPatch(5), { autoLockMinutes: 5 });
  // The patch key must match what prefs-api validates and what the panel reads.
  assert.deepEqual(Object.keys(autoLockPatch(0)), ["autoLockMinutes"]);
});

test("auto-lock persistence round-trips through /api/prefs and rejects a bad stored value", async () => {
  let posted: Record<string, unknown> | undefined;
  const fetcher: typeof fetch = async (_input, init) => {
    if (init?.method === "POST") {
      posted = JSON.parse(String(init.body));
      return Response.json({ ok: true });
    }
    return Response.json({ tweaks: { theme: "dark", autoLockMinutes: 15 } });
  };
  const prefs = await readPrefs(signal, fetcher);
  assert.equal(prefs.tweaks?.autoLockMinutes, 15);

  await savePrefs({ tweaks: { autoLockMinutes: 30 } }, signal, fetcher);
  assert.deepEqual(posted, { tweaks: { autoLockMinutes: 30 } });

  await assert.rejects(
    readPrefs(signal, async () => Response.json({ tweaks: { autoLockMinutes: "soon" } })),
    (e: unknown) => e instanceof ApiError && e.status === 502,
  );
  await assert.rejects(
    readPrefs(signal, async () => Response.json({ tweaks: { autoLockMinutes: 7 } })),
    (e: unknown) => e instanceof ApiError && e.status === 502,
  );
});

test("controller.setAutoLock merges the key and keeps sibling tweaks", async () => {
  const states: PrefsState[] = [];
  const sent: Array<Record<string, unknown>> = [];
  const fetcher: typeof fetch = async (_input, init) => {
    if (init?.method === "POST") {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ ok: true });
    }
    return Response.json({ tweaks: { theme: "dark", preset: "nord", autoLockMinutes: 0 } });
  };
  const controller = createPrefsController((next) => states.push(next), fetcher);
  await controller.refresh();
  assert.equal(await controller.setAutoLock(15), true);
  const ready = states.filter((s): s is Extract<PrefsState, { kind: "ready" }> => s.kind === "ready");
  const last = ready.at(-1)!;
  assert.equal(last.prefs.tweaks?.autoLockMinutes, 15);
  assert.equal(last.prefs.tweaks?.theme, "dark");
  assert.equal(last.prefs.tweaks?.preset, "nord");
  assert.deepEqual(sent, [{ tweaks: { theme: "dark", preset: "nord", autoLockMinutes: 15 } }]);
  assert.match(String(last.notice), /15 minutes/);

  assert.equal(await controller.setAutoLock(0), true);
  const readyAfter = states.filter((s): s is Extract<PrefsState, { kind: "ready" }> => s.kind === "ready");
  assert.match(String(readyAfter.at(-1)!.notice), /Auto-lock disabled/);
  assert.equal(readyAfter.at(-1)!.prefs.tweaks?.autoLockMinutes, 0);
  controller.dispose();
});

test("controller.setAutoLock reports a write failure without mutating state", async () => {
  const states: PrefsState[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    if (init?.method === "POST") return Response.json({ error: "Unauthorized" }, { status: 403 });
    return Response.json({ tweaks: { autoLockMinutes: 5 } });
  };
  const controller = createPrefsController((next) => states.push(next), fetcher);
  await controller.refresh();
  assert.equal(await controller.setAutoLock(30), false);
  const last = states.at(-1) as Extract<PrefsState, { kind: "ready" }>;
  assert.equal(last.prefs.tweaks?.autoLockMinutes, 5);
  assert.ok(last.actionError);
  controller.dispose();
});

test("every settings section keeps a unique id and a searchable label and subtitle", () => {
  const ids = SETTINGS_SECTIONS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes("a2a"), "A2A section present");
  assert.ok(ids.includes("account"));
  for (const section of SETTINGS_SECTIONS) {
    assert.ok(section.label.trim(), section.id);
    assert.ok(section.subtitle.trim(), section.id);
    assert.match(section.icon, /^g-[a-z-]+$/, section.id);
    assert.match(section.tint, /^#[0-9a-f]{6}$/i, section.id);
  }
});

test("filterSections matches label and subtitle and falls back to the full list", () => {
  assert.equal(filterSections("").length, SETTINGS_SECTIONS.length);
  assert.equal(filterSections("   ").length, SETTINGS_SECTIONS.length);
  assert.deepEqual(filterSections("agent-to-agent").map((s) => s.id), ["a2a"]);
  assert.deepEqual(filterSections("PEER AGENTS").map((s) => s.id), ["a2a"]);
  assert.deepEqual(filterSections("auto-lock").map((s) => s.id), ["account"]);
  assert.deepEqual(filterSections("zzz"), []);
});

test("sectionById never returns undefined for an unknown id", () => {
  assert.equal(sectionById("a2a").id, "a2a");
  assert.equal(sectionById(null).id, "appearance");
  assert.equal(sectionById(undefined).id, "appearance");
});
