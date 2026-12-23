import assert from "node:assert/strict";
import test from "node:test";
import { browserAccess, browserGrantBody, browserGrantStatus, type BrowserGrantRow } from "../src/lib/assistant/assistant-browser-api.ts";

const draft = { project: " site ", startUrl: " https://staging.example.com/ ", controls: [], navigate: false, keepState: false, minutes: 60 };
const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
const bridge = { apiBaseOrigin: "" } as Parameters<typeof browserAccess>[3];

test("a grant asks only for the actions its controls need", () => {
  assert.deepEqual(browserGrantBody({ id: "p", revision: 3 }, draft), {
    action: "grant", profileId: "p", profileRevision: 3, project: "site", startUrl: "https://staging.example.com/", actions: [], controls: {}, keepState: false, minutes: 60,
  });
  const body = browserGrantBody({ id: "p", revision: 3 }, { ...draft, navigate: true, controls: [
    { role: "button", name: "Save" }, { role: "link", name: "Save!" }, { role: "textbox", name: "検索" }, { role: "button", name: " " },
  ] });
  assert.deepEqual(body.actions, ["click", "type", "navigate"]);
  assert.deepEqual(body.controls, {
    save: { role: "button", name: "Save", action: "click" }, "save-2": { role: "link", name: "Save!", action: "click" }, textbox: { role: "textbox", name: "検索", action: "type" },
  });
});

test("refusals are explained, and a demo reply is never shown as access", async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(await browserAccess(signal, { action: "grant" }, reply(422, { error: "browser_project_not_found" }), bridge), { ok: false, note: "No project matches that ID. Check the ID in Projects." });
  assert.equal((await browserAccess(signal, undefined, reply(200, { ok: true, demo: true }), bridge)).ok, false);
  assert.deepEqual(await browserAccess(signal, undefined, reply(200, { available: true, grants: [] }), bridge), { ok: true, available: true, grants: [] });
});

test("status names why access is not usable", () => {
  const grant = { state: "active", expired: false, live: false, profileRevision: 1 } as BrowserGrantRow;
  assert.equal(browserGrantStatus(grant, 1), "Allowed");
  assert.equal(browserGrantStatus({ ...grant, live: true }, 1), "In use now");
  assert.equal(browserGrantStatus(grant, 2), "Ended by a profile edit");
  assert.equal(browserGrantStatus({ ...grant, expired: true }, 1), "Expired");
  assert.equal(browserGrantStatus({ ...grant, state: "paused", pausedReason: "human_required" }, 1), "Paused: the page needs a person");
  assert.equal(browserGrantStatus({ ...grant, state: "revoked" }, 1), "Revoked");
});
