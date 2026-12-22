// Journeys for the real-engine program. Each case drives the adapter, then checks the fixture itself.
"use strict";

const assert = require("node:assert/strict"),
  { createHash } = require("node:crypto"),
  { bytes } = require("./fixture-server.cjs");
const row = [], actionPhases = [];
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
let ids = 0;
const reqId = () => "qa-action-" + ++ids;
const sn = (s, t) => s.run({
  op: "snapshot",
  tabId: t.tabId
});

async function realCases({ browser, A, B, origin, other, hits }) {
  let a, b;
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
    assert.equal(hits.clicks.A, 1);
    const current = ok(await sn(A, a));
    assert.match(JSON.stringify(current), /Saved A 1/);
  });
  await run("download produces receipt for the exact synthetic contents", async () => {
    const result = ok(await op(A, a, "download", "get"));
    assert.equal(hits.downloads.A, 1);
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
    assert.equal(hits.cookieSent, false);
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
    assert.equal(hits.unexpected, 0);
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
    const before = hits.clicks.A;
    const result = await op(A, a, "click", "slow");
    denied(result);
    const pg = browser.contexts().flatMap(c => c.pages()).find(p => p.url().includes("/view-cookie?who=A"));
    // The timeout retires the whole context, so the page may close while the key is on its way.
    await pg?.keyboard.press("F9").catch(e => {
      if (!pg.isClosed()) throw e;
    });
    await sleep(500);
    assert.ok(!pg || pg.isClosed(), "the timed-out page must be closed");
    assert.equal(hits.clicks.A, before);
  });
  await run("closing an owned session fails closed; other session remains usable", async () => {
    await A.operator.close();
    denied(await sn(A, a));
    const resp = ok(await sn(B, b));
    assert.match(JSON.stringify(resp), /Ready B/);
  });
}
module.exports = { actionPhases, realCases, row };
