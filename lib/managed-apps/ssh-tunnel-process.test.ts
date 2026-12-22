// The process half of the tunnel store, driven by a fake `ssh` on PATH.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./runner", () => ({ commandExists: vi.fn(async () => true) }));
import { deleteSshTunnel, listSshTunnels, saveSshTunnel, startSshTunnel, stopSshTunnel } from "./ssh-tunnel";

let dir: string;
const PATH = process.env.PATH;
const input = { id: "vps", appId: "n8n", title: "VPS", sshUser: "me", sshHost: "10.0.0.5", remotePort: 5678, localPort: 15678 };
const starts = async () => (await fs.readFile(path.join(dir, "pids"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(Number);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-tunnel-proc-"));
  process.env.MSO_REMOTE_TUNNELS_FILE = path.join(dir, "tunnels.json");
  await fs.writeFile(path.join(dir, "ssh"), `#!/bin/sh\necho $$ >>"${dir}/pids"\nexec sleep 60\n`, { mode: 0o755 });
  process.env.PATH = `${dir}:${PATH}`;
});
afterEach(async () => {
  await deleteSshTunnel("vps").catch(() => undefined);
  for (const pid of await starts()) if (alive(pid)) process.kill(pid, "SIGKILL");
  process.env.PATH = PATH;
  delete process.env.MSO_REMOTE_TUNNELS_FILE;
  await fs.rm(dir, { recursive: true, force: true });
});

it("reports a failed spawn instead of raising an uncaught error", async () => {
  await saveSshTunnel(input);
  process.env.PATH = path.join(dir, "empty");
  await startSshTunnel("vps");
  await vi.waitFor(async () => expect((await listSshTunnels()).tunnels[0]).toMatchObject({ active: false, error: expect.stringContaining("ENOENT") }));
});

it("leaves no orphan ssh behind overlapping starts", async () => {
  await saveSshTunnel(input);
  await Promise.all([startSshTunnel("vps"), startSshTunnel("vps")]);
  await vi.waitFor(async () => expect((await starts()).filter(alive).length).toBeGreaterThan(0));
  await stopSshTunnel("vps");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect((await starts()).filter(alive)).toEqual([]);
});

it("stops claiming a tunnel is active once ssh was killed by a signal", async () => {
  await saveSshTunnel(input);
  const { pid } = await startSshTunnel("vps");
  process.kill(pid!, "SIGKILL");
  await vi.waitFor(async () => expect((await listSshTunnels()).tunnels[0]!.active).toBe(false));
});

it("stops the old forward when the saved connection changes", async () => {
  await saveSshTunnel(input);
  await startSshTunnel("vps");
  expect((await saveSshTunnel({ ...input, title: "Renamed" })).active).toBe(true);
  expect((await saveSshTunnel({ ...input, localPort: 15999 })).active).toBe(false);
});

it("refuses to overwrite a damaged store and keeps overlapping saves", async () => {
  await Promise.all([saveSshTunnel(input), saveSshTunnel({ ...input, id: "other", localPort: 15679 })]);
  expect((await listSshTunnels()).tunnels).toHaveLength(2);
  await fs.writeFile(process.env.MSO_REMOTE_TUNNELS_FILE!, "[{ truncated");
  await expect(saveSshTunnel(input)).rejects.toThrow(/damaged/);
  expect(await fs.readFile(process.env.MSO_REMOTE_TUNNELS_FILE!, "utf8")).toBe("[{ truncated");
});
