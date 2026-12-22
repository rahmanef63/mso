// The isolation flags are the security boundary of Forge. The real container run in forge.test.ts
// needs Docker; this contract is checked on every machine by recording the docker argv.
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const child = vi.hoisted(() => ({ spawn: vi.fn(), spawnSync: vi.fn() }));
vi.mock("node:child_process", () => child);
import { runForgeFixture } from "./sandbox";

const IMAGE_ID = `sha256:${"a".repeat(64)}`;
let project = "";
const received: string[] = [];

beforeEach(async () => {
  project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-forge-argv-")));
  await fs.writeFile(path.join(project, "tool.mjs"), "");
  received.length = 0;
  child.spawnSync.mockReset().mockReturnValue({ status: 0, stdout: `${IMAGE_ID}|1|node\n` });
  child.spawn.mockReset().mockImplementation(() => {
    const proc = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    proc.stdin.on("data", (chunk: Buffer) => received.push(chunk.toString()));
    proc.stdin.on("end", () => proc.emit("close", 0));
    return proc;
  });
});
afterEach(async () => { await fs.rm(project, { recursive: true, force: true }); });

const run = () => runForgeFixture(project, { command: ["node", "tool.mjs", "--fixed"], timeoutMs: 1_000 } as never, { name: "one", input: { value: 1 } });

describe("Forge fixture container", () => {
  it("runs the reviewed image without network, writes, capabilities or a host account", async () => {
    await expect(run()).resolves.toMatchObject({ code: 0, sandboxImageId: IMAGE_ID });
    const [binary, argv, options] = child.spawn.mock.calls[0] as [string, string[], { env: Record<string, string> }];
    expect(path.isAbsolute(binary)).toBe(true);
    expect(options.env).toEqual({ PATH: "/usr/bin:/bin" });
    const line = argv.join(" ");
    for (const flag of ["--network none", "--read-only", "--cap-drop ALL", "--security-opt no-new-privileges", "--pids-limit 64", "--memory 256m"]) {
      expect(line).toContain(flag);
    }
    expect(argv.filter((arg) => arg.startsWith("type=bind"))).toEqual([`type=bind,src=${project},dst=/workspace,readonly`]);
    expect(argv.slice(argv.indexOf("--entrypoint"))).toEqual(["--entrypoint", "/usr/bin/node", IMAGE_ID, "/workspace/tool.mjs", "--fixed"]);
    expect(received.join("")).toBe('{"value":1}');
  });

  it("refuses an image that is missing or was not built by the provisioning script", async () => {
    child.spawnSync.mockReturnValue({ status: 1, stdout: "" });
    await expect(run()).rejects.toThrow(/not cached locally/);
    child.spawnSync.mockReturnValue({ status: 0, stdout: `${IMAGE_ID}|<no value>|<no value>` });
    await expect(run()).rejects.toThrow(/provenance labels/);
    expect(child.spawn).not.toHaveBeenCalled();
  });
});
