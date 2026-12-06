import { test } from "node:test";
import assert from "node:assert/strict";
import { finishedSoftwareUpdate, sameCommit } from "../src/lib/settings/update-outcome.ts";

// The checkout SHA is git --short; the running build SHA can be the full commit
// (or an older short one). Both directions must count as the same commit so a
// valid update is not graded as failure, while mismatch/empty/short are refused.

const FULL = "19c0a461c9d3038c4e3a8178cde7ad64aed367a1";
const SHORT = "19c0a461";

test("equal, full-vs-short and short-vs-full are the same commit", () => {
  assert.equal(sameCommit(FULL, FULL), true);
  assert.equal(sameCommit(FULL, SHORT), true);
  assert.equal(sameCommit(SHORT, FULL), true);
  assert.equal(sameCommit(SHORT.toUpperCase(), FULL), true, "case-insensitive");
});

test("mismatch, empty, non-hex and ambiguous short values are refused", () => {
  assert.equal(sameCommit(FULL, "deadbeefcafe"), false);
  assert.equal(sameCommit("", SHORT), false);
  assert.equal(sameCommit(SHORT, ""), false);
  assert.equal(sameCommit("unknown", "unknown"), false);
  assert.equal(sameCommit("abc123", "abc123"), false, "under 7 chars is ambiguous");
  assert.equal(sameCommit(undefined, SHORT), false);
});

const base = {
  current: SHORT,
  buildSha: FULL,
  pendingBuild: false,
  running: false,
  log: "new attempt\nUPDATE OK",
};

test("a valid abbreviated match still grades a finished update as success", () => {
  assert.equal(finishedSoftwareUpdate(base, "previous\nUPDATE OK"), true);
  assert.equal(finishedSoftwareUpdate({ ...base, buildSha: SHORT }, "previous\nUPDATE OK"), true);
});

test("SHA mismatch or missing readback is not success even with an OK marker", () => {
  assert.equal(finishedSoftwareUpdate({ ...base, buildSha: "deadbeefcafe" }, "previous\nUPDATE OK"), false);
  assert.equal(finishedSoftwareUpdate({ ...base, buildSha: "" }, "previous\nUPDATE OK"), false);
  assert.equal(finishedSoftwareUpdate({ ...base, buildSha: "abc123" }, "previous\nUPDATE OK"), false);
});
