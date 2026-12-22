import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./manager", () => ({
  getManagedApp: async () => ({ state: "stopped", name: "Hermes" }),
  assertManagedAppStopped: vi.fn().mockResolvedValue(undefined),
}));
delete process.env.HERMES_HOME;
const { restoreManagedAppBackup } = await import("./restore");
const { createBackup, listBackups } = await import("./backups");
const { getManagedAppDefinition } = await import("./catalog");

let home: string;
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "mapp-retention-"));
  vi.spyOn(os, "homedir").mockReturnValue(home);
  await fs.mkdir(path.join(home, ".hermes"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(home, { recursive: true, force: true });
});

it("restores the oldest retained snapshot instead of pruning it while taking the undo", async () => {
  const config = path.join(home, ".hermes", "config.yaml");
  const definition = getManagedAppDefinition("hermes");
  const ids: string[] = [];
  for (const version of ["one", "two", "three"]) {
    await fs.writeFile(config, version);
    ids.push((await createBackup(definition, "pre-update", async () => {})).id);
    await new Promise((resolve) => setTimeout(resolve, 5)); // ids have ms resolution
  }
  await fs.writeFile(config, "current");
  const result = await restoreManagedAppBackup("hermes", ids[0]!, () => {});
  expect(await fs.readFile(config, "utf8")).toBe("one");
  const left = (await listBackups("hermes")).map((backup) => backup.id);
  expect(left).toEqual(expect.arrayContaining([ids[0], result.safetyBackupId]));
});
