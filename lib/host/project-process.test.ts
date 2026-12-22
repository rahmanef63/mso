import { promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runProjectFunction } from "./project-function-runner";
import { withProjectMcpServer } from "./project-mcp-transport";
import type { ProjectMcpServer } from "./project-mcp-config";

let project = "";
const uncaught: unknown[] = [];
const record = (error: unknown) => { uncaught.push(error); };
const inputSchema = { type: "object", properties: {} };
const payload = { data: "x".repeat(120_000) }; // larger than a pipe buffer
// A container without an init reaper keeps a killed orphan as a zombie, which still accepts signal 0.
const alive = (pid: number) => { try { return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
const pidFrom = async (name: string) => Number(await fs.readFile(path.join(project, name), "utf8"));
const server = (command: string, args: string[] = []): ProjectMcpServer =>
  ({ name: "fixture", transport: "stdio", command, args, cwd: project, env: {}, headers: {}, oauthConfigured: false });

beforeEach(async () => {
  project = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-project-process-")));
  vi.stubEnv("OS_FS_READ_ROOTS", project); vi.stubEnv("OS_FS_WRITE_ROOTS", project);
  await fs.mkdir(path.join(project, ".mso"));
  await fs.writeFile(path.join(project, ".mso", "functions.json"), JSON.stringify({ version: 1, functions: [
    { name: "ignores-input", description: "exits without reading", command: ["true"], inputSchema },
    { name: "stubborn", description: "traps SIGTERM and keeps a child", timeoutMs: 1000, inputSchema,
      command: ["bash", "-c", 'trap "" TERM; sleep 60 & echo -n $! > child.pid; while :; do sleep 0.1; done'] },
  ] }));
  uncaught.length = 0; process.prependListener("uncaughtException", record);
});
afterEach(async () => {
  process.off("uncaughtException", record); vi.unstubAllEnvs();
  await fs.rm(project, { recursive: true, force: true });
});

it("survives a function that exits before reading its input", async () => {
  expect(await runProjectFunction(project, "ignores-input", payload)).toMatchObject({ code: 0 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(uncaught).toEqual([]);
});
it("answers at the deadline and leaves no process behind when SIGTERM is ignored", async () => {
  const result = await runProjectFunction(project, "stubborn", {});
  expect(result).toMatchObject({ code: 1, stderr: expect.stringContaining("timed out after 1000ms") });
  const pid = await pidFrom("child.pid");
  await vi.waitFor(() => expect(alive(pid)).toBe(false));
}, 10_000);
it("survives an MCP server that exits before reading its input", async () => {
  await expect(withProjectMcpServer(server("true"), (rpc) => rpc("tools/list", payload))).rejects.toThrow(/exited/);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(uncaught).toEqual([]);
});
it("stops the processes a launcher started once the MCP session ends", async () => {
  const child = `process.stdin.on("data", (b) => { for (const l of String(b).split("\\n").filter(Boolean)) { const m = JSON.parse(l); if (m.id) console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [] } })); } }); setInterval(() => {}, 1000)`;
  await fs.writeFile(path.join(project, "server.cjs"), child);
  // Stands in for `npx`: a parent that does not forward signals to the real server.
  const launcher = 'node server.cjs <&0 & echo -n $! > server.pid; wait';
  await withProjectMcpServer(server("bash", ["-c", launcher]), (rpc) => rpc("tools/list"));
  const pid = await pidFrom("server.pid");
  await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 3_000 });
}, 10_000);
