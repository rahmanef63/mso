// Rules that every GitHub workflow in this repository must keep, checked against the parsed files.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const ROOT = path.resolve(__dirname, "..");
const DIR = path.join(ROOT, ".github/workflows");
type Step = { name?: string; id?: string; uses?: string; run?: string };
type Job = { steps?: Step[]; "timeout-minutes"?: number; env?: Record<string, unknown> };
type Workflow = { on: Record<string, unknown>; permissions?: unknown; concurrency?: { group: string; "cancel-in-progress": unknown }; jobs: Record<string, Job> };
const workflows = fs.readdirSync(DIR).filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, value: parse(fs.readFileSync(path.join(DIR, name), "utf8")) as Workflow }));
const steps = workflows.flatMap(({ name, value }) => Object.entries(value.jobs)
  .flatMap(([job, { steps: list = [] }]) => list.map((step) => ({ at: `${name}/${job}/${step.name ?? step.uses ?? step.run}`, step }))));

describe("GitHub workflow safety", () => {
  it("pins every action to a full commit SHA", () => {
    const loose = steps.filter(({ step }) => step.uses && !/@[0-9a-f]{40}$/.test(step.uses)).map(({ at }) => at);
    expect(loose).toEqual([]);
  });

  it("declares read-only default authority and a timeout for every job", () => {
    for (const { name, value } of workflows) {
      expect([{ contents: "read" }, "read-all"], name).toContainEqual(value.permissions);
      for (const [job, spec] of Object.entries(value.jobs)) expect(spec["timeout-minutes"], `${name}/${job}`).toBeGreaterThan(0);
    }
  });

  it("never runs untrusted pull request code with secrets or expands its text in a shell", () => {
    for (const { name, value } of workflows) expect(Object.keys(value.on), name).not.toContain("pull_request_target");
    const untrusted = /\$\{\{[^}]*(github\.head_ref|github\.event\.[\w.]*(title|body|message|label|head\.ref|name|email))\b/;
    expect(steps.filter(({ step }) => untrusted.test(step.run ?? "")).map(({ at }) => at)).toEqual([]);
  });

  it("gives secrets only to the steps that use them", () => {
    for (const { name, value } of workflows) {
      for (const [job, { env = {} }] of Object.entries(value.jobs)) expect(JSON.stringify(env), `${name}/${job}`).not.toContain("secrets.");
    }
  });

  it("never cancels the verification of a commit that already reached main", () => {
    for (const { name, value } of workflows) {
      if (!JSON.stringify(value.on.push ?? "").includes("main") || !value.concurrency) continue;
      if (value.concurrency["cancel-in-progress"] === false) continue;
      expect(value.concurrency.group, name).toContain("github.event_name == 'pull_request' && github.ref || github.run_id");
    }
  });

  it("fails the native host scope instead of skipping the matrix when the diff cannot be read", () => {
    const run = steps.find(({ at }) => at.startsWith("ci.yml/native-host-scope/Decide"))!.step.run!;
    const output = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mso-scope-")), "output");
    const decide = (base: string, head: string) => {
      fs.writeFileSync(output, "");
      // `bash -e` without pipefail is what GitHub uses when a step names no shell.
      const { status } = spawnSync("bash", ["-e", "-c", run], {
        cwd: ROOT, env: { ...process.env, EVENT_NAME: "pull_request", BASE_SHA: base, HEAD_SHA: head, GITHUB_OUTPUT: output },
      });
      return { status, output: fs.readFileSync(output, "utf8").trim() };
    };
    try {
      expect(decide("HEAD", "HEAD")).toEqual({ status: 0, output: "run=false" });
      const unreadable = decide("0".repeat(40), "HEAD");
      expect(unreadable.status).not.toBe(0);
      expect(unreadable.output).toBe("");
    } finally { fs.rmSync(path.dirname(output), { recursive: true, force: true }); }
  });

  it("calls only scripts and package commands that exist", () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    for (const { at, step } of steps) {
      if (/cd frontend\/svelte/.test(step.run ?? "")) continue; // Uses that package's own scripts.
      for (const [, file] of (step.run ?? "").matchAll(/(?:^|[\s"/])(scripts\/[\w./-]+\.(?:mjs|js|ts|sh))/g)) expect(fs.existsSync(path.join(ROOT, file!)), `${at}: ${file}`).toBe(true);
      for (const [, command] of (step.run ?? "").matchAll(/bun run ([\w:-]+)/g)) expect(scripts, at).toHaveProperty([command!]);
    }
  });
});
