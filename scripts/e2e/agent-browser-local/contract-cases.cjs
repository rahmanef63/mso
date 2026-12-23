// Contract cases 01-11: isolation, observation, actions and downloads.
"use strict";

const assert = require("node:assert/strict");
const { origin, different, bytes, config, mk, ok, no, row, action, snap } = require("./contract-harness.cjs");

module.exports = async function contractCases({ A, B, observed }) {
  const originalCtx = observed.contexts[0];
  let a, b, pg, lastDownloadId;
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
  return { a, b, pg, lastDownloadId };
};
