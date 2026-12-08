import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSysStatsStore, type SysStatsSnapshot } from "../src/lib/sys-stats-store.ts";
import { createMenuBarStatsController, type MenuBarStatsState } from "../src/lib/shell/menubar-telemetry.ts";
import { createVisibilityPoller, isSurfacePollable } from "../src/lib/window-visibility.ts";

const SAMPLE = {
  cpu: { pct: 22, cores: 4 },
  mem: { used: 2_000, total: 8_000 },
  disk: { used: 10_000, total: 50_000 },
  net: { rx: 4_000, tx: 1_000 },
  uptime: 9_000,
};

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("shared SysStatsStore shares one /sys/stats poller across multiple subscribers and stops at zero refs", async () => {
  let calls = 0;
  let aborted = 0;
  let clock = 1_000;
  const fetcher = (async (_url: string | URL, init?: RequestInit) => {
    calls += 1;
    init?.signal?.addEventListener("abort", () => { aborted += 1; });
    return Response.json(SAMPLE);
  }) as typeof fetch;

  const store = createSysStatsStore({ fetcher, defaultPollMs: 4_000, isVisible: () => true, now: () => clock });
  const widgetSnaps: SysStatsSnapshot[] = [];
  const monitorSnaps: SysStatsSnapshot[] = [];
  const menubarStates: MenuBarStatsState[] = [];

  const subWidgets = store.subscribe((s) => widgetSnaps.push(s), { pollMs: 4_000 });
  const subMonitor = store.subscribe((s) => monitorSnaps.push(s), { pollMs: 10_000 });
  const menubar = createMenuBarStatsController((s) => menubarStates.push(s), { store, pollMs: 3_000 });
  menubar.start();

  await new Promise((r) => setTimeout(r, 25));
  assert.equal(store.getActiveCount(), 3);
  assert.equal(calls, 1, "three concurrent desktop consumers must trigger only one /sys/stats fetch");
  assert.equal(widgetSnaps.at(-1)?.stats?.cpu.pct, 22);
  assert.equal(monitorSnaps.at(-1)?.stats?.cpu.pct, 22);
  assert.equal(menubarStates.at(-1)?.kind, "ready");

  // Deactivating / unsubscribing drops active refs to 0 and clears timers.
  subWidgets.setActive(false);
  assert.equal(store.getActiveCount(), 2);
  subMonitor.unsubscribe();
  menubar.stop();
  subWidgets.unsubscribe();
  assert.equal(store.getActiveCount(), 0);
  assert.equal(aborted, 0);

  store.dispose();
  menubar.dispose();
});

test("SysStatsStore pauses polling when document is hidden and resumes on visibilitychange", async () => {
  let visible = false;
  let calls = 0;
  const visListeners = new Set<() => void>();
  let detached = false;

  const fetcher = (async () => {
    calls += 1;
    return Response.json({ ...SAMPLE, cpu: { pct: 10 + calls, cores: 4 } });
  }) as typeof fetch;

  const store = createSysStatsStore({
    fetcher,
    defaultPollMs: 60_000,
    isVisible: () => visible,
    addVisibilityListener: (fn) => {
      visListeners.add(fn);
      return () => { detached = true; visListeners.delete(fn); };
    },
  });

  const snaps: SysStatsSnapshot[] = [];
  const sub = store.subscribe((s) => snaps.push(s));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 0, "hidden tab must not poll /sys/stats");

  visible = true;
  for (const fn of visListeners) fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  assert.equal(snaps.at(-1)?.stats?.cpu.pct, 11);

  visible = false;
  for (const fn of visListeners) fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);

  sub.unsubscribe();
  assert.equal(detached, true, "visibility listener must detach at zero subscribers");
  store.dispose();
});

test("SysStatsStore publish seeds subscribers without extra fetch", () => {
  let calls = 0;
  const fetcher = (async () => { calls += 1; return Response.json(SAMPLE); }) as typeof fetch;
  const store = createSysStatsStore({ fetcher, defaultPollMs: 60_000, isVisible: () => true, now: () => 5_000 });
  store.publish(SAMPLE);
  const received: SysStatsSnapshot[] = [];
  const sub = store.subscribe((s) => received.push(s), { pollMs: 60_000 });
  assert.equal(calls, 0, "fresh published sample avoids immediate redundant fetch");
  assert.equal(received.at(-1)?.stats?.uptime, 9_000);
  sub.unsubscribe();
  store.dispose();
});

test("createVisibilityPoller stops timer when window is minimized or document hidden and resumes cleanly", async () => {
  assert.equal(isSurfacePollable(true, true), true);
  assert.equal(isSurfacePollable(false, true), false);
  assert.equal(isSurfacePollable(true, false), false);

  let windowVisible = true;
  let docVisible = true;
  const visListeners = new Set<() => void>();
  let ticks = 0;

  const poller = createVisibilityPoller({
    intervalMs: 60_000,
    onTick: () => { ticks += 1; },
    isWindowVisible: () => windowVisible,
    isDocVisible: () => docVisible,
    addVisibilityListener: (fn) => { visListeners.add(fn); return () => { visListeners.delete(fn); }; },
    tickOnResume: true,
  });

  poller.start();
  assert.equal(poller.isTimerActive(), true);
  assert.equal(ticks, 0);

  // Minimize window -> timer immediately cleared.
  windowVisible = false;
  poller.syncVisibility(true);
  assert.equal(poller.isTimerActive(), false);

  // Restore window -> timer restarts and fires resume tick.
  windowVisible = true;
  poller.syncVisibility(true);
  assert.equal(poller.isTimerActive(), true);
  assert.equal(ticks, 1);

  // Hide browser tab -> timer immediately cleared.
  docVisible = false;
  for (const fn of visListeners) fn();
  assert.equal(poller.isTimerActive(), false);

  // Show browser tab -> timer restarts and fires resume tick.
  docVisible = true;
  for (const fn of visListeners) fn();
  assert.equal(poller.isTimerActive(), true);
  assert.equal(ticks, 2);

  poller.stop();
  assert.equal(poller.isTimerActive(), false);
  assert.equal(visListeners.size, 0);
});

test("shell and window polling components wire sharedSysStatsStore and visibility gates", () => {
  assert.match(readRel("../src/lib/shell/DesktopWidgets.svelte"), /sharedSysStatsStore/);
  assert.match(readRel("../src/lib/shell/ControlCenter.svelte"), /sharedSysStatsStore/);
  assert.match(readRel("../src/lib/Monitor.svelte"), /sharedSysStatsStore/);
  assert.match(readRel("../src/lib/shell/WindowFrame.svelte"), /setWindowVisibilityContext/);
  assert.match(readRel("../src/lib/monitor/ProcessesList.svelte"), /createVisibilityPoller/);
  assert.match(readRel("../src/lib/agent-group/AgentGroupApp.svelte"), /createVisibilityPoller/);
  assert.match(readRel("../src/lib/workflows/TaskManagerApp.svelte"), /createVisibilityPoller/);
  assert.match(readRel("../src/lib/runtime-apps/BotDesktopsApp.svelte"), /createVisibilityPoller/);
});
