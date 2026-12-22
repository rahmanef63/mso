// Contract cases 12-19: takeover, timeouts, shutdown, request policy and receipts.
"use strict";

const assert = require("node:assert/strict");
const { origin, different, bytes, mk, ok, no, row, action, snap } = require("./contract-harness.cjs");

module.exports = async function lifecycleCases({ A, B, observed, b, lastDownloadId, ...state }) {
  let { a, pg } = state;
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
};
