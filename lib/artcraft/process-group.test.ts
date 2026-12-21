import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { processGroupRuns } from "./process-group";

describe("processGroupRuns", () => {
  it("does not count an unreaped zombie as a running worker", async () => {
    // `exec sleep` replaces the only parent that could reap the finished group leader.
    const holder = spawn("sh", ["-c", "setsid sh -c 'exit 0' & echo $!; exec sleep 30"], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      const pid = Number(String((await once(holder.stdout, "data"))[0]).trim());
      await expect.poll(() => fs.readFileSync(`/proc/${pid}/stat`, "utf8")).toMatch(/\) Z /);
      expect(() => process.kill(-pid, 0)).not.toThrow(); // The signal probe alone still says "alive".
      expect(await processGroupRuns(pid)).toBe(false);
    } finally { holder.kill("SIGKILL"); }
  });

  it("reports a running group and refuses invalid ids", async () => {
    const worker = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
    try { expect(await processGroupRuns(worker.pid!)).toBe(true); } finally { worker.kill("SIGKILL"); }
    await once(worker, "close");
    expect(await processGroupRuns(worker.pid!)).toBe(false);
    for (const invalid of [0, -1, 1.5]) expect(await processGroupRuns(invalid)).toBe(false);
  });
});
