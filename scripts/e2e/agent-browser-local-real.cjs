// Standalone real-engine QA. Uses two process-owned synthetic loopback HTTP servers only.
// Run: node scripts/e2e/agent-browser-local-real.cjs (Playwright and its installed browser required).
// Optional: MSO_QA_ENGINE=firefox and MSO_QA_BROWSER_EXECUTABLE=/path/to/playwright-compatible-engine.
// Use MSO_QA_ACTION_TIMEOUT_MS (100..15000) to diagnose constrained CI; default 3000.
// No sign-ins, existing profiles, remote debugging endpoints, or sandbox-off mode.
"use strict";

let playwright;
try {
  playwright = require("@playwright/test");
} catch (err) {
  if (err.code !== "MODULE_NOT_FOUND") throw err;
  playwright = require("playwright");
}
const http = require("node:http"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  {
    createHash
  } = require("node:crypto"),
  {
    pathToFileURL
  } = require("node:url");
const engine = process.env.MSO_QA_ENGINE || "chromium";
if (!["chromium", "firefox"].includes(engine)) throw Error("MSO_QA_ENGINE must be chromium or firefox");
const file = process.argv[2] || path.resolve(__dirname, "../../claude-skills/mso-camoufox/scripts/agent-session.mjs"),
  exe = process.env.MSO_QA_BROWSER_EXECUTABLE;
const bytes = Buffer.from("MSO browser QA fixture v1\n");
const status = Object.create(null),
  downloadHits = Object.create(null);
let fixtureCookieSent = false,
  unexpectedHits = 0;
const listen = s => new Promise((yes, no) => {
  s.once("error", no);
  s.listen(0, "127.0.0.1", yes);
});
const close = s => new Promise(r => s.close(r));
const row = [];
const actionPhases = [];
const actionTimeoutMs = Number(process.env.MSO_QA_ACTION_TIMEOUT_MS || 3000);
if (!Number.isInteger(actionTimeoutMs) || actionTimeoutMs < 100 || actionTimeoutMs > 15000) {
  throw new Error("MSO_QA_ACTION_TIMEOUT_MS must be an integer between 100 and 15000");
}
const run = async (name, f) => {
  const started = Date.now();
  try {
    await f();
    row.push({
      name,
      elapsedMs: Date.now() - started,
      result: "PASS"
    });
  } catch (e) {
    row.push({
      name,
      elapsedMs: Date.now() - started,
      result: row.some(r => r.result === "FAIL") && (e.message.includes("lease_ended") || e.message.includes("reading 'tabId'")) ? "BLOCKED" : "FAIL",
      reason: String(e.message).split("\n").slice(0, 4).join(" ").slice(0, 270)
    });
  }
};
const sleep = n => new Promise(r => setTimeout(r, n));
const code = o => o?.error?.code || o?.error || o?.code || "unspecified";
// Capture refusal rather than trying to repeat an action outside the contract.
function ok(o) {
  assert.equal(o?.ok, true, "expected ok:true; " + JSON.stringify([code(o),o?.outcome]).slice(0, 120));
  return o;
}
function denied(o) {
  assert.equal(o?.ok, false, "expected ok:false; got " + JSON.stringify(o).slice(0, 95));
}
async function main() {
  const {
    createAgentBrowserSession
  } = await import(pathToFileURL(path.resolve(file)));
  const alt = http.createServer((q, r) => {
    unexpectedHits++;
    r.end("second fixture origin");
  });
  await listen(alt);
  const other = "http://127.0.0.1:" + alt.address().port;
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, "http://unused.invalid");
    r.setHeader("Cache-Control", "no-store");
    const who = u.searchParams.get("who") || "A";
    if (u.pathname === "/count") {
      status[who] = (status[who] || 0) + 1;
      return r.end("OK");
    }
    if (u.pathname === "/payload") {
      downloadHits[who] = (downloadHits[who] || 0) + 1;
      r.setHeader("Content-Type", "application/octet-stream");
      r.setHeader("Content-Disposition", 'attachment; filename="fixture.bin"');
      return r.end(bytes);
    }
    if (u.pathname === "/marker") {
      r.setHeader("Set-Cookie", "mso_test_marker=synthetic_session; SameSite=Strict; HttpOnly; Path=/");
    }
    if (u.pathname === "/other") {
      r.writeHead(302, {
        location: other + "/only-for-neg-test"
      });
      return r.end();
    }
    if (q.headers.cookie) fixtureCookieSent = true;
    if (u.pathname !== "/" && u.pathname !== "/marker" && u.pathname !== "/view-cookie") {
      r.statusCode = 404;
      return r.end();
    }
    const marker = false; /* initialized in DOM; remote calls are anonymous */
    const variant = who === "A" ? "A" : "B";
    r.setHeader("Content-Type", "text/html; charset=utf-8");
    r.end(`<!doctype html><title>Fixture ${variant}</title><main><h1>MSO QA ${variant}</h1>
 <p>fixturePrivateCopyOutsideObservedArea</p><p data-mso-agent-observe role=status id=out>Ready ${variant} ${marker ? "SYNTHETIC_PRESENT" : "SYNTHETIC_ABSENT"}</p>
 <label for=field>Query</label><input id=field type=text>
 <button id=next type=button>Next</button><button id=slow type=button disabled>Delayed</button>
 <a download="fixture.bin" href="/payload?who=${variant}">Download</a>
 <script>let value=0;async function record(){await fetch("/count?who=${variant}");document.querySelector('#out').textContent="Saved ${variant} "+(++value);}
  document.querySelector('#next').onclick=record;document.querySelector('#slow').onclick=record;
  if(location.pathname==="/marker")document.cookie="mso_test_marker=synthetic_session; SameSite=Strict; Path=/";
  document.querySelector("#out").textContent="Ready ${variant} "+(document.cookie.includes("mso_test_marker=synthetic_session")?"SYNTHETIC_PRESENT":"SYNTHETIC_ABSENT");
  window.addEventListener('keydown',e=>{if(e.key==='F16')document.querySelector('#slow').disabled=false;});
 </script></main>`);
  });
  await listen(srv);
  const origin = "http://127.0.0.1:" + srv.address().port;
  let browser, A, B;
  let a, b;
  let ids = 0;
  const reqId = () => "qa-action-" + ++ids;
  const sn = (s, t) => s.run({
    op: "snapshot",
    tabId: t.tabId
  });
  try {
    const chromiumOpts = engine === "chromium" ? {
      chromiumSandbox: true,
      args: ["--disable-background-networking", "--disable-sync", "--no-first-run"]
    } : {};
    browser = await playwright[engine].launch({
      headless: true,
      ...chromiumOpts,
      ...(exe ? {
        executablePath: exe
      } : {}),
      timeout: 30000
    });
    const opts = {
      browser,
      origins: [origin],
      controls: {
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
          action: "download"
        },
        slow: {
          role: "button",
          name: "Delayed",
          action: "click"
        }
      },
      timeoutMs: actionTimeoutMs
    };
    A = await createAgentBrowserSession(opts);
    B = await createAgentBrowserSession(opts);
    async function op(s, t, kind, target, extra = {}) {
      let started = Date.now();
      const latest = await sn(s, t);
      actionPhases.push({ phase: "observe-before-" + kind, elapsedMs: Date.now() - started, ok: latest.ok, error: latest.error, outcome: latest.outcome });
      const current = ok(latest);
      started = Date.now();
      const result = await s.run({
        op: kind,
        tabId: t.tabId,
        revision: current.revision,
        id: reqId(),
        target,
        ...extra
      });
      actionPhases.push({ phase: kind, elapsedMs: Date.now() - started, ok: result.ok, error: result.error, outcome: result.outcome });
      return result;
    }
    await run("safe observe: explicit region only, never whole page or input", async () => {
      a = ok(await A.run({
        op: "open",
        url: origin + "/?who=A"
      }));
      assert.match(JSON.stringify(a), /Ready A/);
      assert.ok(!JSON.stringify(a).includes("fixturePrivateCopyOutsideObservedArea"));
      assert.ok(a.tabId);
      assert.notEqual(a.revision, null);
    });
    await run("cross-session tab cannot be snapshotted before a tab is opened", async () => denied(await B.run({
      op: "snapshot",
      tabId: a.tabId
    })));
    await run("type mutates the real input without echoing it", async () => {
      const result = ok(await op(A, a, "type", "query", {
        text: "fixturePrivateInputValue"
      }));
      assert.ok(!JSON.stringify(result).includes("fixturePrivateInputValue"));
      const pg = browser.contexts().flatMap(c => c.pages()).find(p => p.url().includes("who=A"));
      assert.ok(pg, "fixture page was not created in real browser");
      assert.equal(await pg.getByRole("textbox", {
        name: "Query"
      }).inputValue(), "fixturePrivateInputValue");
    });
    await run("same action ID cannot duplicate the click; old revision cannot click", async () => {
      const rev = ok(await sn(A, a)).revision;
      const request = {
        op: "click",
        id: reqId(),
        tabId: a.tabId,
        revision: rev,
        target: "next"
      };
      ok(await A.run(request));
      await A.run(request);
      const stale = {
        ...request,
        id: reqId()
      };
      denied(await A.run(stale));
      await sleep(150);
      assert.equal(status.A, 1);
      const current = ok(await sn(A, a));
      assert.match(JSON.stringify(current), /Saved A 1/);
    });
    await run("download produces receipt for the exact synthetic contents", async () => {
      const result = ok(await op(A, a, "download", "get"));
      assert.equal(downloadHits.A, 1);
      assert.equal(result.artifact.bytes, bytes.length);
      const raw = A.operator.readArtifact(result.artifact.id);
      assert.deepEqual(raw, bytes);
      assert.throws(() => B.operator.readArtifact(result.artifact.id));
      assert.equal(createHash("sha256").update(raw).digest("hex"), createHash("sha256").update(bytes).digest("hex"));
    });
    await run("new tabs in same fixture session survive new actions without page swap", async () => {
      const a2 = ok(await A.run({
        op: "open",
        url: origin + "/?who=B"
      }));
      assert.notEqual(a.tabId, a2.tabId);
      assert.match(JSON.stringify(ok(await sn(A, a2))), /Ready B/);
      assert.match(JSON.stringify(ok(await sn(A, a))), /Saved A 1/);
    });
    await run("cookie isolated between two independently created synthetic sessions", async () => {
      const rev = ok(await sn(A, a)).revision;
      ok(await A.run({
        op: "navigate",
        tabId: a.tabId,
        revision: rev,
        id: reqId(),
        url: origin + "/marker?who=A"
      }));
      const curr = ok(await sn(A, a));
      ok(await A.run({
        op: "navigate",
        tabId: a.tabId,
        revision: curr.revision,
        id: reqId(),
        url: origin + "/view-cookie?who=A"
      }));
      assert.match(JSON.stringify(ok(await sn(A, a))), /SYNTHETIC_PRESENT/);
      b = ok(await B.run({
        op: "open",
        url: origin + "/view-cookie?who=B"
      }));
      assert.match(JSON.stringify(b), /SYNTHETIC_ABSENT/);
      assert.equal(fixtureCookieSent, false);
    });
    await run("unknown control rejected; no unauthorized origin requests", async () => {
      denied(await op(A, a, "click", "not-granted"));
      const curr = ok(await sn(A, a));
      denied(await A.run({
        op: "navigate",
        tabId: a.tabId,
        revision: curr.revision,
        id: reqId(),
        url: other + "/unlisted"
      }));
      assert.equal(unexpectedHits, 0);
    });
    await run("takeover blocks read/write; pre-takeover revision invalid after explicit resume", async () => {
      const rev = ok(await sn(A, a)).revision;
      await A.operator.takeover();
      try {
        denied(await sn(A, a));
        denied(await A.run({
          op: "click",
          target: "next",
          tabId: a.tabId,
          revision: rev,
          id: reqId()
        }));
      } finally {
        await A.operator.resume();
      }
      denied(await A.run({
        op: "click",
        target: "next",
        tabId: a.tabId,
        revision: rev,
        id: reqId()
      }));
      denied(await sn(A, a));
      assert.deepEqual(ok(await A.run({
        op: "list"
      })).tabs, []);
      a = ok(await A.run({
        op: "open",
        url: origin + "/view-cookie?who=A"
      }));
      assert.match(JSON.stringify(a), /SYNTHETIC_ABSENT/);
    });
    await run("disabled control timeout never executes or replays after fixture enables it", async () => {
      const before = status.A || 0;
      const result = await op(A, a, "click", "slow");
      denied(result);
      const pg = browser.contexts().flatMap(c => c.pages()).find(p => p.url().includes("/view-cookie?who=A"));
      if (pg && !pg.isClosed()) await pg.keyboard.press("F16");
      await sleep(500);
      assert.equal(status.A || 0, before);
    });
    await run("closing an owned session fails closed; other session remains usable", async () => {
      await A.operator.close();
      denied(await sn(A, a));
      const resp = ok(await sn(B, b));
      assert.match(JSON.stringify(resp), /Ready B/);
    });
    console.log(JSON.stringify({
      suite: "Native adapter on a real browser engine; controlled loopback only, not the live host",
      engine: engine + " " + browser.version(),
      actionTimeoutMs,
      actionPhases,
      expectedBytes: bytes.length,
      expectedHash: createHash("sha256").update(bytes).digest("hex"),
      passed: row.filter(r => r.result === "PASS").length,
      total: row.length,
      rows: row
    }, null, 2));
    if (row.some(i => i.result !== "PASS")) process.exitCode = 1;
  } finally {
    await A?.operator?.close?.().catch(() => {});
    await B?.operator?.close?.().catch(() => {});
    await browser?.close().catch(() => {});
    await Promise.all([close(alt), close(srv)]);
  }
}
main().catch(e => {
  console.error(e.stack || e);
  process.exitCode = 2;
});
