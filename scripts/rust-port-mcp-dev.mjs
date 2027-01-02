#!/usr/bin/env bun
// Dedicated development pair. No Bun HTTP server, credentials or package reader.
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { serveFrames } from "./lib/rust-port-channel.mjs";
import { preflightAuthority } from "./lib/rust-port-preflight.mjs";

const port = Number(process.argv[2]);
if (process.platform !== "linux" || !process.versions.bun || !Number.isInteger(port)
  || port < 1 || port > 65535 || !isAbsolute(process.env.OS_AUDIT_LOG ?? "")) {
  throw new Error("use Linux Bun, a development port and an explicit absolute OS_AUDIT_LOG");
}

const binary = fileURLToPath(new URL("../rust-shell/target/debug/mso-server", import.meta.url));
const child = spawn(binary, ["--dev-mcp-preflight"], {
  env: { MSO_SERVER_PORT: String(port) }, stdio: ["pipe", "pipe", "inherit"],
});
function stop() {
  if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
}
child.once("error", () => { process.exitCode = 1; });
child.once("exit", code => { if (code) process.exitCode = code; });
child.stdin.on("error", stop);
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
serveFrames(child.stdout, child.stdin, preflightAuthority(port)).catch(() => {
  process.exitCode = 1;
  stop();
});
