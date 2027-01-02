#!/usr/bin/env bun
// Explicit development entry point. Only the package read is exposed on the two
// loopback ports. Never start the application scheduler, workers or installers.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { childEnv } from "../lib/host/child-env.ts";
import { dispatchMsoRequest } from "../lib/http/router.ts";
import { createMsoHttpServer } from "./server.mjs";
import { packages, registerReader, serveAdmission } from "./lib/rust-port-admission.mjs";

const binary = fileURLToPath(new URL("../rust-shell/target/debug/mso-server", import.meta.url));
export async function pair(bunPort, rustPort, decide) {
  if (process.platform !== "linux" || !process.versions.bun || bunPort === rustPort
    || ![bunPort, rustPort].every(n => Number.isInteger(n) && n > 0 && n <= 65535)) {
    throw new Error("use two distinct development ports on Linux with Bun");
  }
  registerReader();
  const server = createMsoHttpServer({ port: bunPort, dispatch(req) {
    const path = new URL(req.url).pathname;
    return [packages, packages + "/"].includes(path)
      ? dispatchMsoRequest(req) : new Response(null, { status: 404 });
  } });
  server.listen(bunPort, "127.0.0.1");
  await once(server, "listening");
  // Anonymous Linux socket pairs with a fixed child executable. No named
  // socket or network listener for the quota protocol. No signing key in Rust.
  const child = spawn(binary, ["--dev-shared-quota"], {
    env: { ...childEnv(), MSO_SERVER_PORT: String(rustPort) }, stdio: ["pipe", "pipe", "inherit"],
  });
  const stop = () => {
    server.close();
    if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
  };
  child.once("exit", () => server.close());
  child.once("error", stop);
  child.stdin.on("error", stop);
  serveAdmission(child.stdout, child.stdin, decide).catch(stop);
  return { child, stop };
}

if (import.meta.main) {
  const { stop } = await pair(Number(process.argv[2]), Number(process.argv[3]));
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
