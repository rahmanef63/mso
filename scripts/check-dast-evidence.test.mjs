import test from "node:test";
import assert from "node:assert/strict";
import { markerName, requireEvidence } from "./check-dast-evidence.mjs";

const repository = "example/mso";
const branch = "main";
const now = Date.UTC(2026, 11, 21);
const iso = (age) => new Date(now - age).toISOString();
const name = markerName("https://mso.example.com/");
const run = {
  id: 42, head_sha: "abc", status: "completed", conclusion: "success",
  event: "schedule", path: ".github/workflows/dast.yml", head_branch: branch,
  repository: { full_name: repository }, head_repository: { full_name: repository },
  run_started_at: iso(100000), updated_at: iso(2000),
};
const artifact = {
  name, expired: false, created_at: iso(3000),
  workflow_run: { id: 42, head_sha: "abc", head_branch: branch },
};
const check = (r = {}, a = {}) => requireEvidence({
  runs: [{ ...run, ...r }], artifacts: [{ ...artifact, ...a }], name, branch, repository, now,
});

test("a recent pass belongs to the target and the trusted DAST workflow", () => {
  assert.equal(check(), 42);
  assert.equal(check({ event: "workflow_dispatch" }), 42);
  assert.equal(name, markerName("https://mso.example.com"));
  assert.throws(() => check({}, { name: markerName("https://mso.example.com/other") }));
});

test("reject unrelated workflows, branches, forks and unsuccessful runs", () => {
  for (const change of [
    { id: 43 }, { path: ".github/workflows/ci.yml" }, { head_branch: "review" },
    { head_repository: { full_name: "another/mso" } }, { head_sha: "def" },
    { event: "pull_request" }, { conclusion: "failure" }, { status: "in_progress" },
  ]) assert.throws(() => check(change), /No trusted DAST/);
});

test("reject stale, expired, missing, malformed and previous-attempt markers", () => {
  const week = 7 * 86400000;
  for (const change of [{ expired: true }, { workflow_run: null }, { created_at: "invalid" },
    { created_at: iso(-1) }, { created_at: iso(100001) }]) {
    assert.throws(() => check({}, change), /No trusted DAST/);
  }
  const old = { run_started_at: iso(week + 1) };
  assert.throws(() => check(old, { created_at: iso(week) }));
  assert.equal(check(old, { created_at: iso(week - 1) }), 42);
  assert.throws(() => requireEvidence({ runs: [run], artifacts: [], name, branch, repository, now }));
});
