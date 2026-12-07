import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  return port;
}

export async function startMediaKeyboardFixture() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config", "tests/media-keyboard-fixture/vite.config.mjs",
      "--host", "127.0.0.1",
      "--port", String(port),
      "--strictPort",
      "--logLevel", "warn",
    ],
    { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] },
  );
  let serverLog = "";
  server.stdout.on("data", (b) => { serverLog += b; });
  server.stderr.on("data", (b) => { serverLog += b; });

  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(base, { redirect: "manual" });
      if (res.status < 500) {
        return {
          base,
          async stop() {
            server.kill("SIGTERM");
            await Promise.race([once(server, "exit"), delay(5000)]);
          },
        };
      }
    } catch { /* not up yet */ }
    await delay(500);
  }
  server.kill("SIGTERM");
  throw new Error(`fixture server did not start. log:\n${serverLog.slice(-2000)}`);
}
