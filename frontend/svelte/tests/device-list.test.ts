import assert from "node:assert/strict";
import test from "node:test";
import { accessGroups, deviceGlyph } from "../src/lib/device-list.ts";
import { demoDevices } from "../src/lib/demo/demo-devices.ts";

test("requests precede approved devices, the active session stays first, search covers identifiers and roles", () => {
  const { inventory } = demoDevices(Date.UTC(2026, 11, 15));
  const groups = (query = "") => accessGroups(inventory, "demo-mobile", query);
  assert.equal(groups()[0].name, "Requests");
  assert.equal(groups()[1].rows[0].id, "demo-mobile");
  assert.equal(groups("192.0.2.7")[0].rows[0].id, "demo-android");
  assert.equal(groups("  OPERATOR  ")[0].rows.length, 2);
  assert.equal(groups("demo-cli")[0].rows.length, 1);
  assert.deepEqual(groups("unknown"), []);
  assert.equal(deviceGlyph("MSO CLI"), "terminal");
  assert.equal(deviceGlyph("Safari · iPhone"), "phone");
});

test("demo access changes persist only in the active offline inventory", () => {
  const { inventory, update } = demoDevices(100);
  const deviceId = "demo-android";
  assert.equal(update({ deviceId, action: "approve", role: "viewer" }), 200);
  assert.deepEqual(inventory.pending, {});
  assert.equal(update({ deviceId, action: "set_role", role: "operator" }), 200);
  assert.equal(inventory.approved[deviceId].role, "operator");
  assert.equal(update({ deviceId: "demo-visitor", action: "revoke" }), 409);
  assert.equal(update({ deviceId, action: "revoke" }), 200);
  assert.ok(!Object.hasOwn(inventory.approved, deviceId));
  assert.ok(Object.hasOwn(demoDevices(100).inventory.pending, deviceId));
});
