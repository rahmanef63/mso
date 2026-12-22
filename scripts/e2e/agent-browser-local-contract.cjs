// Offline contract tests using a synthetic Playwright boundary. No engine or network.
// Run from the repo: node scripts/e2e/agent-browser-local-contract.cjs
"use strict";

const {
    EventEmitter,
    once
  } = require("node:events"),
  {
    Readable
  } = require("node:stream"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  {
    pathToFileURL
  } = require("node:url");
const input = process.argv[2] || path.resolve(__dirname, "../../claude-skills/mso-camoufox/scripts/agent-session.mjs"),
  origin = "http://127.0.0.1:33001",
  different = "http://127.0.0.1:33002",
  bytes = Buffer.from("MSO browser QA fixture v1\n");
const config = {
  next: {
    role: "button",
    name: "Next",
    action: "click"
  },
  query: {
    role: "textbox",
    name: "Query",
    action: "type"
  },
  get: {
    role: "link",
    name: "Download",
    action: "download",
    downloadUrl: origin + "/payload"
  },
  slow: {
    role: "button",
    name: "Delayed",
    action: "click"
  }
};
let index = 0;
const rows = [],
  mk = () => "qa-" + ++index,
  pause = n => new Promise(r => setTimeout(r, n));
let A, B, a, b, pg;
function ok(o) {
  assert.equal(o.ok, true, "expected success: " + o.error);
  return o;
}
function no(o, code) {
  assert.equal(o.ok, false, "expected refusal");
  if (code) assert.equal(o.error, code);
  return o;
}
async function row(name, f) {
  try {
    await f();
    rows.push({
      name,
      result: "PASS"
    });
  } catch (e) {
    rows.push({
      name,
      result: "FAIL",
      reason: e.message.slice(0, 230)
    });
  }
}
class Pg extends EventEmitter {
  constructor(c) {
    super();
    this.context = c;
    this.f = {
      page: () => this,
      url: () => this.uri
    };
    this.uri = "about:blank";
    this.controls = new Map();
    this.sensitive = false;
    this.visits = 0;
    this.attempts = 0;
    this.saves = 0;
    this.safe = "";
    this.pageReadFails = false;
  }
  async goto(url) {
    this.uri = url;
    this.visits++;
    this.controls.clear();
    for (const [key, spec] of Object.entries(config)) this.replace(key, spec);
    this.emit("framenavigated", this.f);
    this.safe = "Ready " + new URL(url).pathname;
    return {
      ok: () => true
    };
  }
  replace(k, spec = config[k]) {
    const id = spec.name,
      old = this.controls.get(id);
    if (old) old.isConnected = false;
    const el = {
      id: k === "query" ? "field" : k,
      role: spec.role,
      name: "",
      type: spec.action === "type" ? "text" : "button",
      value: "",
      placeholder: "",
      isConnected: true,
      autocomplete: "",
      getAttribute() {
        return null;
      },
      closest() {
        return k === "get" ? {
          href: origin + "/payload"
        } : null;
      },
      matches(q) {
        return q.includes("textarea") && this.type === "text";
      }
    };
    this.controls.set(id, el);
  }
  url() {
    return this.uri;
  }
  frames() {
    return [this.f];
  }
  mainFrame() {
    return this.f;
  }
  async title() {
    return "Offline QA";
  }
  locator(s) {
    const p = this;
    return {
      count: async () => Number(p.sensitive),
      evaluate: async fn => {
        if (p.pageReadFails) throw Error("fixture intentionally unavailable");
        return fn({
          innerText: "Private fixture text"
        });
      },
      innerText: async () => {
        if (p.pageReadFails) throw Error("fixture intentionally unavailable");
        return "private fixture text";
      },
      evaluateAll: async () => p.safe
    };
  }
  getByRole(role, {
    name
  }) {
    const p = this,
      found = () => {
        const n = p.controls.get(name);
        return n && n.role === role ? n : undefined;
      };
    return {
      count: async () => found() ? 1 : 0,
      isVisible: async () => !!found(),
      evaluate: async (fn, handle) => fn(found(), handle.node),
      elementHandle: async () => {
        const elem = found();
        return {
          node: elem,
          dispose: async () => {},
          evaluate: async fn => fn(elem),
          fill: async v => {
            elem.value = v;
          },
          click: async () => {
            p.attempts++;
            if (name === "Download") {
              if (p.failAfterDownload) p.pageReadFails = true;
              p.emit("download", {
                url: () => origin + "/payload",
                createReadStream: async () => Readable.from([bytes]),
                cancel: async () => {},
                delete: async () => {}
              });
              return;
            }
            if (name === "Delayed") {
              await once(p, "close");
              throw Error("fixture closes on abort");
            }
            p.saves++;
            p.safe = "Saved " + p.saves;
          }
        };
      }
    };
  }
  async waitForEvent(e) {
    const [v] = await once(this, e);
    return v;
  }
  async close() {
    if (!this.closed) {
      this.closed = true;
      this.emit("close");
    }
  }
}
class Ctx extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.pages = [];
    this.closed = false;
  }
  async routeWebSocket(p, fn) {
    this.sock = fn;
  }
  async route(p, fn) {
    this.handler = fn;
  }
  async newPage() {
    const pg = new Pg(this);
    this.pages.push(pg);
    return pg;
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
    await Promise.all(this.pages.map(p => p.close()));
  }
}
class Browser {
  constructor() {
    this.contexts = [];
  }
  async newContext(o) {
    const c = new Ctx(o);
    this.contexts.push(c);
    return c;
  }
}
const observed = new Browser();
let originalCtx, lastDownloadId;
const action = (t, kind, revision, id, target, extra = {}) => ({
  op: kind,
  tabId: t.tabId,
  revision,
  id,
  ...(target ? {
    target
  } : {}),
  ...extra
});
const snap = (s, t) => s.run({
  op: "snapshot",
  tabId: t.tabId
});
async function main() {
  const {
    createAgentBrowserSession
  } = await import(pathToFileURL(path.resolve(input)));
  const opts = {
    browser: observed,
    origins: [origin],
    controls: config,
    timeoutMs: 500
  };
  try {
    A = await createAgentBrowserSession(opts);
    B = await createAgentBrowserSession(opts);
    originalCtx = observed.contexts[0];
    await row("01 owned context uses independent empty storage, service workers blocked", async () => {
      assert.equal(observed.contexts.length, 2);
      assert.notEqual(...observed.contexts);
      assert.deepEqual(originalCtx.opts.storageState, {
        cookies: [],
        origins: []
      });
      assert.equal(originalCtx.opts.serviceWorkers, "block");
      assert.equal(originalCtx.opts.ignoreHTTPSErrors, false);
    });
    await row("02 open pins tab and presents only declared region and labeled controls", async () => {
      a = ok(await A.run({
        op: "open",
        url: origin + "/A?private=query"
      }));
      pg = originalCtx.pages[0];
      assert.equal(a.text, "Ready /A");
      assert.deepEqual(new Set(a.targets), new Set(Object.keys(config)));
      const x = JSON.stringify(a);
      assert.ok(!x.includes("private fixture text") && !x.includes("private=query"));
    });
    await row("03 actual adapter rejects cross-runner tab/command and list exposure", async () => {
      b = ok(await B.run({
        op: "open",
        url: origin + "/B"
      }));
      no(await snap(B, a), "unknown_tab");
      no(await B.run(action(a, "click", a.revision, mk(), "next")), "unknown_tab");
      assert.deepEqual(ok(await B.run({
        op: "list"
      })).tabs, [b.tabId]);
      assert.equal(pg.attempts, 0);
    });
    await row("04 type -> changed input only; result never echoes synthetic field value", async () => {
      const result = ok(await A.run(action(a, "type", a.revision, mk(), "query", {
        text: "PRIVATE-FIXTURE-ONLY"
      })));
      assert.equal(pg.controls.get("Query").value, "PRIVATE-FIXTURE-ONLY");
      assert.ok(!JSON.stringify(result).includes("PRIVATE-FIXTURE-ONLY"));
      assert.notEqual(result.revision, a.revision);
    });
    await row("05 exactly one click; repeated ID and stale revision cannot replay", async () => {
      const rev = ok(await snap(A, a)).revision;
      const cmd = action(a, "click", rev, mk(), "next");
      const out = ok(await A.run(cmd));
      assert.equal(out.text, "Saved 1");
      assert.equal(pg.saves, 1);
      no(await A.run(cmd), "duplicate_action");
      no(await A.run({
        ...cmd,
        id: mk()
      }), "stale_revision");
      assert.equal(pg.saves, 1);
    });
    await row("06 replacing a like-named fixture element invalidates its captured ref", async () => {
      const rev = ok(await snap(A, a)).revision;
      pg.replace("next");
      no(await A.run(action(a, "click", rev, mk(), "next")), "stale_target");
      assert.equal(pg.saves, 1);
    });
    await row("07 navigation yields fresh snapshot + new doc revision and does not touch B", async () => {
      const rev = ok(await snap(A, a)).revision;
      const out = ok(await A.run(action(a, "navigate", rev, mk(), null, {
        url: origin + "/C"
      })));
      assert.equal(out.text, "Ready /C");
      assert.notEqual(out.revision, rev);
      assert.equal(ok(await snap(B, b)).text, "Ready /B");
    });
    await row("08 download bytes exact; artifact isolated and read-copy independent", async () => {
      const rev = ok(await snap(A, a)).revision;
      const out = ok(await A.run(action(a, "download", rev, mk(), "get")));
      assert.equal(out.artifact.bytes, bytes.length);
      lastDownloadId = out.artifact.id;
      const got = A.operator.readArtifact(lastDownloadId);
      assert.deepEqual(got, bytes);
      got.fill(0);
      assert.deepEqual(A.operator.readArtifact(lastDownloadId), bytes);
      assert.throws(() => B.operator.readArtifact(lastDownloadId));
    });
    await row("09 read failure reports error, never success with empty observation", async () => {
      pg.pageReadFails = true;
      try {
        no(await snap(A, a), "operation_failed");
      } finally {
        pg.pageReadFails = false;
      }
      assert.equal(ok(await snap(A, a)).text, "Ready /C");
    });
    await row("10 cross-origin nav denied and ungranted control never invokes actuator", async () => {
      const cur = ok(await snap(A, a));
      const n = pg.attempts;
      no(await A.run(action(a, "navigate", cur.revision, mk(), null, {
        url: different + "/only"
      })), "outside_scope");
      no(await A.run(action(a, "click", cur.revision, mk(), "absent")), "target_unavailable");
      assert.equal(pg.attempts, n);
      assert.equal(pg.visits, 2);
    });
    await row("11 contested snapshot also invalidates previous refs and untouched tabs stay distinct", async () => {
      const t2 = ok(await A.run({
        op: "open",
        url: origin + "/another"
      }));
      assert.notEqual(t2.tabId, a.tabId);
      const old = ok(await snap(A, a));
      const cur = ok(await snap(A, a));
      assert.notEqual(old.revision, cur.revision);
      no(await A.run(action(a, "click", old.revision, mk(), "next")), "stale_revision");
      assert.equal(ok(await snap(A, t2)).text, "Ready /another");
    });
    await row("12 manual takeover locks reads, writes, and artifact; explicit resume starts empty", async () => {
      const rev = ok(await snap(A, a)).revision;
      ok(await A.operator.takeover());
      no(await snap(A, a), "human_control");
      no(await A.run(action(a, "click", rev, mk(), "next")), "human_control");
      assert.throws(() => A.operator.readArtifact(lastDownloadId));
      const res = ok(await A.operator.resume());
      assert.equal(res.freshContext, true);
      assert.deepEqual(ok(await A.run({
        op: "list"
      })).tabs, []);
      no(await snap(A, a), "unknown_tab");
      assert.throws(() => A.operator.readArtifact(lastDownloadId));
      a = ok(await A.run({
        op: "open",
        url: origin + "/after-resume"
      }));
      pg = observed.contexts.at(-1).pages[0];
    });
    await row("13 in-flight timeout expires lease; same queued request cannot execute twice", async () => {
      const rev = ok(await snap(A, a)).revision;
      const cmd = action(a, "click", rev, mk(), "slow");
      const [first, second] = await Promise.all([A.run(cmd), A.run(cmd)]);
      no(first, "timeout");
      assert.equal(first.outcome, "unknown");
      no(second, "lease_ended");
      assert.equal(pg.attempts, 1);
      assert.equal(pg.saves, 0);
      no(await snap(A, a), "lease_ended");
      ok(await A.operator.resume());
      a = ok(await A.run({
        op: "open",
        url: origin + "/ready"
      }));
      pg = observed.contexts.at(-1).pages[0];
    });
    await row("14 synthetic sensitive form blocks whole session, no action or private text leaves", async () => {
      pg.sensitive = true;
      const r = no(await snap(A, a), "human_required");
      assert.equal(r.outcome, "not_started");
      assert.equal(pg.saves, 0);
      assert.deepEqual(Object.keys(r).sort(), ["error", "ok", "outcome"]);
      no(await snap(A, a), "human_control");
    });
    await row("15 shutdown clears ownership and artifacts while independent runner still works", async () => {
      await A.operator.close();
      no(await snap(A, a), "lease_ended");
      assert.throws(() => A.operator.readArtifact(lastDownloadId));
      assert.equal(ok(await snap(B, b)).text, "Ready /B");
    });
    await row("16 per-request policy rejects ungranted HTTP methods, origins and redirects", async () => {
      const c = observed.contexts[1],
        p = c.pages[0];
      async function routeCase({
        url = origin + "/",
        method = "GET",
        status = 200
      }) {
        const actions = [];
        const originalFetch = globalThis.fetch;
        try {
          // No network: this test provides a synthetic response to the real policy handler.
          globalThis.fetch = async (_url, init) => {
            actions.push([init.redirect, init.credentials].join("/"));
            return new Response(status === 302 ? null : "fixture", {
              status
            });
          };
          await c.handler({
            request: () => ({
              frame: () => p.mainFrame(),
              url: () => url,
              method: () => method
            }),
            fulfill: async () => {
              actions.push("fulfill");
            },
            abort: async () => {
              actions.push("abort");
            }
          });
          return actions;
        } finally {
          globalThis.fetch = originalFetch;
        }
      }
      assert.deepEqual(await routeCase({
        method: "POST"
      }), ["abort"]);
      assert.deepEqual(await routeCase({
        url: different + "/x"
      }), ["abort"]);
      assert.deepEqual(await routeCase({
        status: 302
      }), ["manual/omit", "abort"]);
      assert.deepEqual(await routeCase({
        status: 200
      }), ["manual/omit", "fulfill"]);
    });
    await row("17 after-download observe failure preserves a receipt without downloading again", async () => {
      const p = observed.contexts[1].pages[0],
        rev = ok(await snap(B, b)).revision,
        before = p.attempts;
      p.failAfterDownload = true;
      const cmd = action(b, "download", rev, mk(), "get");
      const first = await B.run(cmd);
      p.failAfterDownload = false;
      p.pageReadFails = false;
      no(first);
      assert.equal(first.outcome, "applied");
      const repeat = no(await B.run(cmd), "duplicate_action");
      assert.equal(repeat.outcome, "applied");
      assert.deepEqual(B.operator.readArtifact(repeat.artifact.id), bytes);
      assert.equal(p.attempts, before + 1);
      const elsewhere = await B.run({
        ...cmd,
        op: "click",
        target: "next"
      });
      no(elsewhere);
      assert.equal(elsewhere.artifact, undefined);
    });
    await row("18 blank target is rejected before effects and the id can be used for a valid request", async () => {
      const rev = ok(await snap(B, b)).revision,
        id = mk(),
        p = observed.contexts[1].pages[0],
        before = p.attempts;
      const blank = {
        op: "click",
        tabId: b.tabId,
        revision: rev,
        id,
        target: ""
      };
      const result = no(await B.run(blank));
      assert.equal(result.outcome, "not_started");
      assert.equal(p.attempts, before);
      ok(await B.run({
        ...blank,
        target: "next"
      }));
      assert.equal(p.attempts, before + 1);
    });
    await row("19 receipts and their metadata do not survive human takeover and a fresh context", async () => {
      const saved = action(b, "click", ok(await snap(B, b)).revision, mk(), "next");
      ok(await B.run(saved));
      ok(await B.operator.takeover());
      ok(await B.operator.resume());
      no(await B.run(saved), "unknown_tab");
      const fresh = ok(await B.run({
        op: "open",
        url: origin + "/fresh"
      }));
      ok(await B.run({
        ...saved,
        tabId: fresh.tabId,
        revision: fresh.revision
      }));
    });
  } finally {
    await A?.operator.close();
    await B?.operator.close();
  }
  const passed = rows.filter(x => x.result === "PASS").length;
  console.log(JSON.stringify({
    suite: "actual agent-session.mjs on independent synthetic Playwright adapter; no real engine/host",
    passed,
    total: rows.length,
    rows
  }, null, 2));
  if (passed !== rows.length) process.exitCode = 1;
}
main().catch(e => {
  console.error(String(e?.stack || e));
  process.exitCode = 2;
});
