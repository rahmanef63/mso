// Shared constants, assertions and result rows for the offline contract program.
"use strict";

const assert = require("node:assert/strict");
const origin = "http://127.0.0.1:33001",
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
  mk = () => "qa-" + ++index;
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
module.exports = { origin, different, bytes, config, rows, mk, ok, no, row, action, snap };
