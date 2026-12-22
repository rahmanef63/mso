// Operator-owned local harness only. Never give the model browser, context, operator or raw Page.
// Each runner receives only its own run() closure. No networking server or persistent state.
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { classifyChallenge } from "./page-signals.mjs";

const LIMIT = { tabs: 4, queue: 16, ids: 512, controls: 32, text: 512, artifact: 8 * 1024 * 1024, artifacts: 4 };
const SENSITIVE = "input[type=password],input[autocomplete*=password i],input[autocomplete=one-time-code i],input[autocomplete^=cc- i]";
const KEY = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const ok = (value = {}) => ({ ok: true, ...value });
const fail = (error, outcome = "not_started") => ({ ok: false, error, outcome });
const safe = (code) => Object.assign(new Error(code), { publicCode: code });
const resourceUrl = (value) => { try { const u = new URL(value); u.hash = ""; return u.href; } catch { return null; } };

function policy(origins, controls) {
  if (!Array.isArray(origins) || !origins.length || origins.length > 16) throw safe("invalid_origins");
  const allow = new Set(origins.map((origin) => {
    const url = new URL(origin);
    const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
    if (url.origin !== origin || !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) {
      throw safe("invalid_origin");
    }
    return url.origin;
  }));
  const allowed = (value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && allow.has(url.origin)
        && (url.protocol === "https:" || url.protocol === "http:");
    } catch { return false; }
  };
  const list = Object.entries(controls ?? {});
  if (list.length > LIMIT.controls) throw safe("too_many_controls");
  const specs = new Map(list.map(([key, spec]) => {
    const roles = { click: ["button", "link"], type: ["textbox"], download: ["link", "button"] };
    if (!KEY.test(key) || !spec || !roles[spec.action]?.includes(spec.role) ||
      typeof spec.name !== "string" || !spec.name.trim() || spec.name.length > 128) throw safe("invalid_control");
    const { downloadUrl, expectedSha256 } = spec;
    if ((downloadUrl !== undefined && (spec.action !== "download" || !allowed(downloadUrl))) ||
        (expectedSha256 !== undefined && (spec.action !== "download" || !/^[a-f0-9]{64}$/.test(expectedSha256)))) throw safe("invalid_download_control");
    return [key, Object.freeze({ role: spec.role, name: spec.name, action: spec.action, downloadUrl, expectedSha256 })];
  }));
  return { allowed, specs };
}

// The fixture adapter fetches anonymous GET/HEAD only. Manual redirects, a response
// budget and a context-wide byte budget apply before materializing any response body.
async function configureContext(context, allowed, ownsPage, activeDownload) {
  if (typeof context.routeWebSocket !== "function") throw safe("runtime_unsupported");
  let total = 0, loading = 0;
  const pending = new Set();
  context.once("close", () => { for (const controller of pending) controller.abort(); });
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const controller = new AbortController();
    let reader, timer, admitted = false;
    try {
      const request = route.request(), frame = request.frame(), page = frame.page();
      if (!ownsPage(page) || frame !== page.mainFrame() || !allowed(request.url()) ||
        !["GET", "HEAD"].includes(request.method()) || loading >= 8 || total >= 32 * 1024 * 1024) return await route.abort();
      ++loading; admitted = true; pending.add(controller);
      timer = setTimeout(() => controller.abort(), 8000);
      const response = await fetch(request.url(), {
        method: request.method(), redirect: "manual", credentials: "omit", signal: controller.signal,
      });
      const attachment = /^(?:attachment)(?:;|$)/i.test(response.headers.get("content-disposition") ?? "");
      if ((response.status >= 300 && response.status < 400) || (attachment && !activeDownload(page, request.url())) ||
          Number(response.headers.get("content-length")) > LIMIT.artifact) return await route.abort();
      const chunks = []; let size = 0;
      reader = response.body?.getReader();
      if (reader) for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        size += value.byteLength; total += value.byteLength;
        if (size > LIMIT.artifact || total > 32 * 1024 * 1024) throw safe("network_byte_limit");
        chunks.push(value);
      }
      const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
      for (const name of ["content-type", "content-disposition", "content-security-policy", "permissions-policy",
        "cross-origin-opener-policy", "cross-origin-embedder-policy", "cross-origin-resource-policy"]) {
        const value = response.headers.get(name); if (value) headers[name] = value;
      }
      await route.fulfill({ status: response.status, headers, body: Buffer.concat(chunks, size) });
    } catch { await route.abort().catch(() => {}); }
    finally {
      clearTimeout(timer); controller.abort(); pending.delete(controller); if (admitted) --loading;
      await reader?.cancel().catch(() => {});
    }
  });
}

export async function createAgentBrowserSession({ browser, origins, controls, timeoutMs = 5000 }) {
  if (!browser || typeof browser.newContext !== "function") throw safe("expected_browser");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 15000) throw safe("invalid_timeout");
  const { allowed, specs } = policy(origins, controls);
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
      storageState: { cookies: [], origins: [] }, serviceWorkers: "block",
      acceptDownloads: true, permissions: [], ignoreHTTPSErrors: false,
    });
    try {
      await configureContext(fresh, allowed, (p) => ownedPages.has(p), (p, url) => expectingDownload.get(p) === resourceUrl(url));
      if (epoch !== generation) throw safe("lease_ended");
      context = fresh; mode = "agent";
    } catch (e) { await fresh.close(); throw e; }
  }
  await start();

  async function inspect(tab, assertLease) {
    if (!allowed(tab.page.url())) throw safe("outside_scope");
    const page = tab.page;
    // Never snapshot form contents, but stop entirely at a sign-in/OTP or challenge.
    let signals;
    if (typeof page.evaluate === "function") {
      // Inspect only public signals atomically in the renderer; never read body text on a credential form.
      signals = await page.evaluate((sensitive) => document.querySelector(sensitive)
        ? { human: true }
        : { title: document.title, text: (document.body?.innerText ?? "").slice(0, 4000) }, SENSITIVE);
    } else {
      // Minimal injected page adapters in offline contract tests need not expose arbitrary evaluate().
      if (await page.locator(SENSITIVE).count()) throw safe("human_required");
      const [title, text] = await Promise.all([page.title(), page.locator("body").evaluate((node) => (node.innerText ?? "").slice(0, 4000))]);
      signals = {title,text};
    }
    if (signals.human) throw safe("human_required");
    const state = classifyChallenge({...signals, frames: page.frames().map((f) => f.url())});
    if (state.state !== "clear") throw safe("human_required");
    assertLease();
  }
  function invalidate(t) {
    t.revision = null;
    for (const handle of t.refs.values()) handle.dispose().catch(() => {});
    t.refs.clear();
  }
  async function observe(tab, assertLease) {
    invalidate(tab);
    const serial = tab.document;
    await inspect(tab, assertLease);
    const refs = new Map();
    try {
      // Independent, read-only role lookups need not pay a separate driver round-trip for each other.
      const definitions = [...specs];
      for (let i = 0; i < definitions.length; i += 8) {
        const checks = await Promise.allSettled(definitions.slice(i, i + 8).map(async ([key,spec]) => {
          const loc = tab.page.getByRole(spec.role, { name: spec.name, exact: true });
          if (await loc.count() !== 1) return;
          const [visible, handle] = await Promise.allSettled([loc.isVisible(), loc.elementHandle({ timeout: timeoutMs })]);
          if (handle.status === "rejected") throw handle.reason;
          if (visible.status === "rejected") { await handle.value.dispose(); throw visible.reason; }
          if (visible.value) refs.set(key, handle.value); else await handle.value.dispose();
        }));
        const bad = checks.find(item => item.status === "rejected");
        if (bad) throw bad.reason;
      }
      // Opt-in display regions only. Keep input values, URLs, full AX dumps, HTML and screenshots out.
      const text = await tab.page.locator("[data-mso-agent-observe]").evaluateAll((elements, sensitive) =>
        document.querySelector(sensitive) ? null : elements.slice(0, 8).map((el) => {
          if (el.matches("input,textarea,select,[contenteditable]") ||
              el.querySelector("input,textarea,select,[contenteditable]")) return "";
          return (el.innerText ?? "").slice(0, 256);
        }).filter(Boolean).join("\n").slice(0, 1024), SENSITIVE);
      if (text === null) throw safe("human_required");
      assertLease();
      if (tab.document !== serial || !allowed(tab.page.url())) throw safe("stale_document");
      tab.refs = refs; tab.revision = randomUUID();
      return { tabId: tab.id, revision: tab.revision, text, targets: [...specs.keys()].filter((key) => refs.has(key)) };
    } catch (e) {
      await Promise.allSettled([...refs.values()].map((ref) => ref.dispose()));
      throw e;
    }
  }
  const fields = {
    open: ["url"], list: [], snapshot: ["tabId"],
    click: ["tabId","revision","target","id"], type: ["tabId","revision","target","id","text"],
    download: ["tabId","revision","target","id"], navigate: ["tabId","revision","url","id"],
    close: ["tabId","revision","id"],
  };
  function validate(c) {
    if (!c || typeof c !== "object" || typeof c.op !== "string" || !Object.hasOwn(fields, c.op)) throw safe("unknown_operation");
    const names = fields[c.op];
    if (Object.keys(c).some((k) => k !== "op" && !names.includes(k)) ||
        names.some((k) => typeof c[k] !== "string")) throw safe("invalid_arguments");
    if ("url" in c && (c.url.length > 2048 || !allowed(c.url))) throw safe("outside_scope");
    if ("id" in c && !KEY.test(c.id)) throw safe("invalid_action_id");
    if ("target" in c && !KEY.test(c.target)) throw safe("invalid_target");
    if ("text" in c && c.text.length > LIMIT.text) throw safe("text_too_long");
  }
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
      const loc = t.page.getByRole(spec.role, { name: spec.name, exact: true });
      if (await loc.count() !== 1) return fail("stale_target");
      const [visible, retained, link, writable] = await Promise.all([
        loc.isVisible(), loc.evaluate((el, captured) => el === captured && el.isConnected, ref),
        ref.evaluate((el) => el.closest("a[href]")?.href ?? null),
        c.op !== "type" || ref.evaluate((el) => el.matches('textarea,input[type=text],input[type=search],input:not([type])')
          && !el.matches("[readonly],[disabled]") && !/(pass|token|email|user(name)?|otp|cc-|tel)/i.test(
            [el.type,el.name,el.autocomplete,el.id,el.getAttribute("aria-label"),el.placeholder].filter(Boolean).join(" "))),
      ]);
      if (!visible || !retained) return fail("stale_target");
      if (!writable) return fail("sensitive_or_unsupported_input");
      if (link && !allowed(link)) return fail("outside_scope");
      if (c.op === "download") {
        if (spec.downloadUrl && link && resourceUrl(spec.downloadUrl) !== resourceUrl(link)) return fail("download_target_mismatch");
        expectedDownload = resourceUrl(spec.downloadUrl ?? link);
        if (!expectedDownload || !allowed(expectedDownload)) return fail("unbound_download");
      }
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
        const [download] = await Promise.all([
          t.page.waitForEvent("download", {
            timeout: timeoutMs, predicate: (d) => resourceUrl(d.url()) === expectedDownload,
          }), ref.click({ timeout: timeoutMs }),
        ]);
        try {
          if (resourceUrl(download.url()) !== expectedDownload) throw safe("download_target_mismatch");
          const stream = await download.createReadStream();
          if (!stream) throw safe("download_failed");
          const chunks = []; let size = 0;
          for await (const chunk of stream) {
            size += chunk.length;
            if (size > LIMIT.artifact) { stream.destroy(); throw safe("artifact_too_large"); }
            chunks.push(chunk);
          }
          assertLease();
          const bytes = Buffer.concat(chunks), sha256 = createHash("sha256").update(bytes).digest("hex");
          if (spec.expectedSha256 && spec.expectedSha256 !== sha256) throw safe("download_integrity_mismatch");
          const id = randomUUID();
          artifacts.set(id, bytes); artifact = { id, bytes: size, sha256 }; receipt.artifact = { ...artifact };
        } finally { await download.delete().catch(() => {}); }
      }
      assertLease(); progress.outcome = receipt.outcome = "applied";
      return ok({ ...await observe(t, assertLease), ...(artifact && { artifact }) });
    } finally { expectingDownload.delete(t.page); await ref?.dispose().catch(() => {}); }
  }

  function run(input) {
    let c;
    try { c = { ...input }; validate(c); } catch (e) { return Promise.resolve(fail(e.publicCode ?? "invalid_arguments")); }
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
    hasArtifact(id) { return mode === "agent" && artifacts.has(id); },
    readArtifact(id) {
      if (mode !== "agent" || !artifacts.has(id)) throw safe("artifact_unavailable");
      return Buffer.from(artifacts.get(id));
    },
    async close() { await retire("closed"); },
  }) });
}
