// Operator-owned local harness only. Never give the model browser, context, operator or raw Page.
// Each runner receives only its own run() closure. No networking server or persistent state.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { receiveDownload, resolveTarget } from "./agent-actions.mjs";
import { configureContext } from "./agent-network.mjs";
import { createObserver } from "./agent-observe.mjs";
import { LIMIT, anonymousState, fail, ok, policy, resourceUrl, safe, validate } from "./agent-policy.mjs";

export async function createAgentBrowserSession({ browser, origins, controls, storageState, timeoutMs = 5000 }) {
  if (!browser || typeof browser.newContext !== "function") throw safe("expected_browser");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 15000) throw safe("invalid_timeout");
  const { allowed, specs } = policy(origins, controls), kept = anonymousState(storageState, allowed);
  const tabs = new Map(), ids = new Map(), artifacts = new Map(), ownedPages = new Set(), expectingDownload = new Map();
  const receiptKey = randomBytes(32);
  // A short-lived keyed digest distinguishes a true retry without storing typed text or URLs.
  const intent = (c) => createHmac("sha256", receiptKey).update(JSON.stringify([
    c.op, c.tabId, c.target ?? "", c.url ?? "", c.text ?? "",
  ])).digest("hex");
  const recovery = (c) => {
    const row = ids.get(c.id);
    if (row?.artifact && row.intent === intent(c) && artifacts.has(row.artifact.id)) return { artifact: { ...row.artifact } };
    return {};
  };
  let mode = "starting", epoch = 0, context = null, active = false, waiting = 0;
  let tail = Promise.resolve(), closing = Promise.resolve();

  function eraseTabs() {
    for (const t of tabs.values()) t.refs.clear();
    tabs.clear(); ownedPages.clear(); expectingDownload.clear(); artifacts.clear(); ids.clear();
  }
  function retire(nextMode) {
    mode = nextMode; epoch++; eraseTabs();
    const old = context; context = null;
    const prior = closing;
    closing = Promise.all([prior, old?.close()]).then(() => {});
    // Observe rejection even when a timer invalidates the session without awaiting it.
    closing.catch(() => {});
    return closing;
  }
  async function start() {
    const generation = ++epoch;
    mode = "starting";
    await closing;
    if (epoch !== generation) throw safe("lease_ended");
    const fresh = await browser.newContext({
      storageState: kept, serviceWorkers: "block",
      acceptDownloads: true, permissions: [], ignoreHTTPSErrors: false,
    });
    try {
      await configureContext(fresh, allowed, (p) => ownedPages.has(p), (p, url) => expectingDownload.get(p) === resourceUrl(url));
      if (epoch !== generation) throw safe("lease_ended");
      context = fresh; mode = "agent";
    } catch (e) { await fresh.close(); throw e; }
  }
  await start();

  const { inspect, invalidate, observe } = createObserver({ allowed, specs, timeoutMs });

  async function command(c, lease, progress) {
    const assertLease = () => { if (epoch !== lease || mode !== "agent") throw safe("lease_ended"); };
    assertLease();
    if (c.op === "list") return ok({ tabs: [...tabs.keys()] });
    if (c.op === "open") {
      if (tabs.size >= LIMIT.tabs) return fail("tab_limit");
      const page = await context.newPage();
      assertLease();
      const t = { id: randomUUID(), page, refs: new Map(), revision: null, document: 0 };
      tabs.set(t.id, t); ownedPages.add(page);
      page.on("framenavigated", (f) => { if (f === page.mainFrame()) { t.document++; invalidate(t); } });
      page.on("close", () => { invalidate(t); tabs.delete(t.id); ownedPages.delete(page); });
      page.on("popup", (popup) => popup.close().catch(() => {}));
      page.on("download", (d) => {
        if (expectingDownload.has(page) && expectingDownload.get(page) === resourceUrl(d.url())) expectingDownload.delete(page);
        else d.cancel().catch(() => {}).finally(() => d.delete().catch(() => {}));
      });
      try {
        const response = await page.goto(c.url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
        if (!response || !response.ok()) throw safe("unavailable_page");
        return ok(await observe(t, assertLease));
      } catch (e) { if (e.publicCode !== "human_required") await page.close().catch(() => {}); throw e; }
    }
    if (c.id && ids.has(c.id)) {
      const previous = ids.get(c.id);
      if (previous.intent !== intent(c)) return fail("action_id_conflict");
      return { ...fail("duplicate_action", previous.outcome), ...recovery(c) };
    }
    const t = tabs.get(c.tabId);
    if (!t) return fail("unknown_tab");
    if (c.op === "snapshot") return ok(await observe(t, assertLease));
    if (!t.revision || t.revision !== c.revision) return fail("stale_revision");
    if (ids.size >= LIMIT.ids) return fail("action_limit");
    if (c.op === "download" && artifacts.size >= LIMIT.artifacts) return fail("artifact_limit");
    const spec = specs.get(c.target), ref = t.refs.get(c.target);
    if (c.target && (!ref || spec?.action !== c.op)) return fail("target_unavailable");
    await inspect(t, assertLease);
    let expectedDownload;
    if (ref) {
      const target = await resolveTarget({ page: t.page, command: c, spec, ref, allowed });
      if (!target.ok) return target;
      expectedDownload = target.expectedDownload;
    }
    assertLease();
    if (t.revision !== c.revision) return fail("stale_revision");
    // Invalidate immediately. Keep this particular ElementHandle alive until the action settles.
    if (ref) t.refs.delete(c.target);
    invalidate(t);
    const receipt = { intent: intent(c), outcome: "unknown" };
    progress.outcome = "unknown"; ids.set(c.id, receipt);
    let artifact;
    try {
      if (c.op === "close") {
        await t.page.close(); assertLease(); progress.outcome = receipt.outcome = "applied"; return ok({ closed: c.tabId });
      }
      if (c.op === "navigate") {
        const res = await t.page.goto(c.url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
        if (!res || !res.ok()) throw safe("unavailable_page");
      } else if (c.op === "click") await ref.click({ timeout: timeoutMs });
      else if (c.op === "type") await ref.fill(c.text, { timeout: timeoutMs });
      else {
        expectingDownload.set(t.page, expectedDownload);
        await receiveDownload({ page: t.page, ref, spec, expectedDownload, timeoutMs, assertLease, store(bytes, sha256) {
          const id = randomUUID();
          artifacts.set(id, bytes); artifact = { id, bytes: bytes.length, sha256 }; receipt.artifact = { ...artifact };
        } });
      }
      assertLease(); progress.outcome = receipt.outcome = "applied";
      return ok({ ...await observe(t, assertLease), ...(artifact && { artifact }) });
    } finally { expectingDownload.delete(t.page); await ref?.dispose().catch(() => {}); }
  }

  function run(input) {
    let c;
    try { c = { ...input }; validate(c, allowed); } catch (e) { return Promise.resolve(fail(e.publicCode ?? "invalid_arguments")); }
    if (mode !== "agent") return Promise.resolve(fail(mode === "human" ? "human_control" : "lease_ended"));
    if (waiting >= LIMIT.queue) return Promise.resolve(fail("queue_full"));
    const lease = epoch, deadline = Date.now() + timeoutMs;
    waiting++;
    const result = tail.then(async () => {
      waiting--;
      if (lease !== epoch || mode !== "agent") return fail("lease_ended");
      const ms = deadline - Date.now(); if (ms <= 0) return fail("queue_timeout");
      const progress = { outcome: "not_started" };
      active = true; let timer;
      try {
        return await Promise.race([
          command(c, lease, progress), new Promise((_, reject) => {
            timer = setTimeout(() => {
              const own = epoch === lease;
              if (own) retire("expired");
              reject(safe(own ? "timeout" : "lease_ended"));
            }, ms);
          }),
        ]);
      } catch (e) {
        if (e.publicCode === "human_required" && epoch === lease) {
          mode = "human"; epoch++; artifacts.clear(); ids.clear();
          for (const tab of tabs.values()) invalidate(tab);
        }
        return { ...fail(e.publicCode ?? "operation_failed", progress.outcome), ...(mode === "agent" && lease === epoch ? recovery(c) : {}) };
      } finally { clearTimeout(timer); active = false; }
    });
    tail = result.catch(() => {}); return result;
  }

  return Object.freeze({ run, operator: Object.freeze({
    // Idle pause retains these synthetic tabs for an operator-owned viewer. Never returns a viewer credential.
    async takeover() {
      if (mode !== "agent") return fail("lease_ended");
      if (active) await retire("human");
      else { epoch++; mode = "human"; for (const tab of tabs.values()) invalidate(tab); }
      return ok({ paused: true });
    },
    async resume() {
      if (mode !== "human" && mode !== "expired") return fail("not_paused");
      const next = epoch + 1;
      await retire("starting");
      if (epoch !== next || mode !== "starting") return fail("lease_ended");
      await start();
      return ok({ freshContext: true });
    },
    // Page storage of the approved origins for the same grant's next run. Cookies never leave the context.
    async exportState() {
      if (mode !== "agent" || active) throw safe("lease_ended");
      return anonymousState(await context.storageState(), allowed);
    },
    hasArtifact(id) { return mode === "agent" && artifacts.has(id); },
    readArtifact(id) {
      if (mode !== "agent" || !artifacts.has(id)) throw safe("artifact_unavailable");
      return Buffer.from(artifacts.get(id));
    },
    async close() { await retire("closed"); },
  }) });
}
