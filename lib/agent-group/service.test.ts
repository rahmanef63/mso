import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runHermesTurn } from "./hermes-runner";
import { getAgentGroup, settledRun, startAgentGroupRun } from "./service";
import { createAgentGroup } from "./store";

let dir = "";
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-agent-group-run-"));
  vi.stubEnv("OS_AGENT_GROUP_STORE", path.join(dir, "private", "groups.json"));
  vi.stubEnv("HOME", dir);
  vi.stubEnv("PATH", `${dir}${path.delimiter}${process.env.PATH ?? ""}`);
});
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(dir, { recursive: true, force: true }); });
const hermes = (script: string) => fs.writeFile(path.join(dir, "hermes"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });

describe("agent group runs", () => {
  it("keeps later rounds working when the discussion grows past 4000 characters", async () => {
    await hermes(`printf '%03000d\\n' 7`);
    const { result: group } = await createAgentGroup({ name: "Council", members: [{ name: "A", profile: "a" }, { name: "B", profile: "b" }], maxRounds: 2 });
    const run = await startAgentGroupRun(group.id, "topic");
    await vi.waitFor(async () => expect((await getAgentGroup(group.id)).runs.find((row) => row.id === run.id)?.state).toBe("completed"), { timeout: 10_000 });
    const turns = (await getAgentGroup(group.id)).runs[0]!.turns;
    expect(turns).toHaveLength(4);
    expect(turns.map((turn) => turn.error)).toEqual([undefined, undefined, undefined, undefined]);
  }, 15_000);

  it("stops the helpers a turn started, not only the direct process", async () => {
    const pidFile = path.join(dir, "helper.pid");
    await hermes(`sleep 60 &\necho $! > ${pidFile}.tmp; mv ${pidFile}.tmp ${pidFile}\nwait`);
    const stop = new AbortController();
    const turn = runHermesTurn({ profile: "a", prompt: "x", signal: stop.signal });
    const outcome = expect(turn).rejects.toMatchObject({ code: "agent_group_stopped" });
    const pid = await vi.waitFor(async () => Number(await fs.readFile(pidFile, "utf8")), { timeout: 5_000 });
    stop.abort();
    await outcome;
    // An orphan that is dead but not yet reaped still answers kill(pid, 0).
    await vi.waitFor(async () => {
      const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8").catch(() => "gone) Z");
      expect(stat.split(") ")[1]?.[0]).toBe("Z");
    }, { timeout: 3_000 });
  }, 10_000);

  it("does not start a turn for a run that was already stopped", async () => {
    await hermes(`touch ${path.join(dir, "started")}`);
    await expect(runHermesTurn({ profile: "a", prompt: "x", signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "agent_group_stopped" });
    await expect(fs.access(path.join(dir, "started"))).rejects.toThrow();
  });

  it("shows a run left over from a restart as failed", () => {
    const run = { id: "r", groupId: "g", prompt: "x", turns: [], state: "running" as const, startedAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
    expect(settledRun(run, Date.parse(run.updatedAt) + 1_000).state).toBe("running");
    expect(settledRun(run, Date.parse(run.updatedAt) + 600_000)).toMatchObject({ state: "failed", error: "agent_group_interrupted" });
  });
});
