import { test } from "node:test";
import assert from "node:assert/strict";
import { createMonitor, type MonitorState } from "../src/lib/monitor-controller.ts";
import { createSysStatsStore } from "../src/lib/sys-stats-store.ts";
import { installDemoFetch, uninstallDemoFetch } from "../src/lib/demo/demo-adapter.ts";

const ready = { authenticated: true, deviceId: "fixture", deviceLabel: "Fixture", role: "owner" };
const signedOut = { authenticated: false, deviceId: null, deviceLabel: null, role: null };
const stats = { cpu: { pct: 10, cores: 2 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 };

test("signed-out probe never reads host metrics", async () => {
  const calls: string[] = [], states: MonitorState[] = [];
  const monitor = createMonitor((s) => states.push(s), async (path) => {
    calls.push(String(path)); return Response.json(signedOut);
  });
  await monitor.refresh();
  assert.deepEqual(calls, ["/api/auth/me"]);
  assert.deepEqual(states, [{ kind: "loading" }, { kind: "signed-out" }]);
  monitor.dispose();
});

test("authenticated probe reads stats once with no background polling", async () => {
  const calls: string[] = [], states: MonitorState[] = [];
  const monitor = createMonitor((s) => states.push(s), async (path) => {
    calls.push(String(path)); return Response.json(path === "/api/auth/me" ? ready : stats);
  });
  await monitor.refresh();
  assert.deepEqual(calls, ["/api/auth/me", "/api/v1/sys/stats"]);
  assert.equal(states.at(-1)?.kind, "ready");
  monitor.dispose();
});

test("new refresh aborts old request and ignores its late authenticated result", async () => {
  const states: MonitorState[] = [];
  let resolveFirst!: (value: Response) => void;
  let firstSignal: AbortSignal | null | undefined;
  let calls = 0;
  const monitor = createMonitor((s) => states.push(s), async (_path, init) => {
    calls++;
    if (calls === 1) {
      firstSignal = init?.signal;
      return new Promise<Response>((resolve) => { resolveFirst = resolve; });
    }
    return Response.json(signedOut);
  });
  const old = monitor.refresh();
  await monitor.refresh();
  resolveFirst(Response.json(ready));
  await old;
  assert.equal(firstSignal?.aborted, true);
  assert.equal(calls, 2);
  assert.deepEqual(states.at(-1), { kind: "signed-out" });
  monitor.dispose();
});

test("dispose prevents late data and all subsequent requests", async () => {
  const states: MonitorState[] = [];
  let resolve!: (value: Response) => void;
  let calls = 0;
  const monitor = createMonitor((s) => states.push(s), async () => {
    calls++; return new Promise<Response>((done) => { resolve = done; });
  });
  const pending = monitor.refresh();
  monitor.dispose();
  resolve(Response.json(ready));
  await pending;
  await monitor.refresh();
  assert.equal(calls, 1);
  assert.deepEqual(states, [{ kind: "loading" }]);
});

test("a metrics outage keeps the session and retry recovers", async () => {
  const states: MonitorState[] = [];
  let refuse = true;
  const monitor = createMonitor((s) => states.push(s), async (path) => {
    if (path === "/api/auth/me") return Response.json(ready);
    return refuse ? Response.json({}, { status: 401 }) : Response.json(stats);
  });
  await monitor.refresh();
  const degraded = states.at(-1);
  assert.equal(degraded?.kind, "degraded");
  if (degraded?.kind === "degraded") {
    assert.equal(degraded.session.authenticated, true, "the valid session must not be dropped by a stats outage");
  }
  refuse = false;
  await monitor.refresh();
  assert.equal(states.at(-1)?.kind, "ready");
  monitor.dispose();
});

test("the authenticated shell and monitor share a pending first sample and pause independently", async () => {
  const states: MonitorState[] = [];
  let samples = 0;
  let finish!: (response: Response) => void;
  const fetcher: typeof fetch = async (path) => {
    if (path === "/api/auth/me") return Response.json(ready);
    samples++;
    return new Promise<Response>((resolve) => { finish = resolve; });
  };
  const store = createSysStatsStore({ fetcher });
  const monitor = createMonitor((state) => states.push(state), fetcher, store);
  monitor.setPollMs(10_000);
  try {
    const pending = monitor.refresh();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(states.at(-1), { kind: "authenticated", session: ready });
    const widget = store.subscribe(() => {}, { pollMs: 3_000 });
    assert.equal(samples, 1);
    finish(Response.json(stats));
    await pending;
    assert.equal(states.filter((state) => state.kind === "ready").length, 1);
    assert.equal(store.getActiveCount(), 2);
    monitor.setPollMs(0);
    assert.equal(store.getActiveCount(), 1);
    widget.unsubscribe();
    assert.equal(store.getActiveCount(), 0);
    monitor.setPollMs(10_000);
    assert.equal(samples, 1, "resuming with fresh telemetry requires no new request");
    assert.equal(states.filter((state) => state.kind === "ready").length, 1);
  } finally {
    monitor.dispose();
    store.dispose();
  }
});

test("disposing a monitor during telemetry aborts its sole request and ignores a late sample", async () => {
  let signal: AbortSignal | null | undefined;
  let finish!: (response: Response) => void;
  const states: MonitorState[] = [];
  const monitor = createMonitor((state) => states.push(state), async (path, init) => {
    if (path === "/api/auth/me") return Response.json(ready);
    signal = init?.signal;
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  const pending = monitor.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  monitor.dispose();
  assert.equal(signal?.aborted, true);
  finish(Response.json(stats));
  await pending;
  assert.equal(states.at(-1)?.kind, "authenticated");
});

test("a stats store created before the demo adapter uses the active transport for every refresh", async () => {
  const original = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = async () => { networkCalls++; return Response.json(stats); };
  const store = createSysStatsStore();
  try {
    installDemoFetch();
    const sample = await store.refresh();
    assert.ok(sample);
    assert.equal(networkCalls, 0);
    uninstallDemoFetch();
    await store.refresh();
    assert.equal(networkCalls, 1);
  } finally {
    store.dispose();
    uninstallDemoFetch();
    globalThis.fetch = original;
  }
});

test("a polling 401 rechecks the session without immediately retrying telemetry", async () => {
  let samples = 0;
  let probes = 0;
  const states: MonitorState[] = [];
  const fetcher: typeof fetch = async (path) => {
    if (path === "/api/auth/me") {
      probes++;
      return Response.json(probes === 3 ? signedOut : ready);
    }
    samples++;
    return samples === 1 ? Response.json(stats) : Response.json({}, { status: 401 });
  };
  const store = createSysStatsStore({ fetcher });
  const monitor = createMonitor((state) => states.push(state), fetcher, store);
  monitor.setPollMs(10_000);
  try {
    await monitor.refresh();
    await store.refresh(false);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(samples, 2);
    assert.equal(probes, 2);
    assert.equal(states.at(-1)?.kind, "degraded");
    await store.refresh(false);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(states.at(-1)?.kind, "signed-out");
    assert.equal(store.getActiveCount(), 0);
  } finally {
    monitor.dispose();
    store.dispose();
  }
});

test("a rejected session probe retires the old workspace and stops polling", async () => {
  for (const status of [401, 403]) {
    const states: MonitorState[] = [];
    let denied = false;
    const fetcher = async (path: RequestInfo | URL) => {
      if (path !== "/api/auth/me") return Response.json(stats);
      return denied ? Response.json({}, { status }) : Response.json(ready);
    };
    const store = createSysStatsStore({ fetcher });
    const monitor = createMonitor((state) => states.push(state), fetcher, store);
    try {
      monitor.setPollMs(10_000);
      await monitor.refresh();
      assert.equal(states.at(-1)?.kind, "ready");
      denied = true;
      await monitor.refresh();
      assert.equal(states.at(-1)?.kind, "signed-out");
      assert.equal(store.getActiveCount(), 0);
    } finally {
      monitor.dispose();
      store.dispose();
    }
  }
});
