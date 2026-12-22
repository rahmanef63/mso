import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((done) => probe.close(done));
  return port;
}

/** Serves tests/settings-sections-fixture and runs each case on a fresh page. A case
 *  receives `open(component, routes, props)`; routes map "METHOD /path" to a handler
 *  returning { status?, body } and anything unlisted answers 404. */
export async function runSectionCases(cases) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [
    "node_modules/vite/bin/vite.js", "--config", "tests/settings-sections-fixture/vite.config.mjs",
    "--host", "127.0.0.1", "--port", String(port), "--strictPort", "--logLevel", "warn",
  ], { cwd: process.cwd(), stdio: "ignore" });
  let browser;
  let failed = 0;
  try {
    for (let i = 0; i < 120; i++) {
      if (await fetch(base).then((res) => res.ok, () => false)) break;
      await delay(250);
    }
    browser = await launchChromium();
    const only = process.argv[2];
    for (const [name, run] of Object.entries(cases)) {
      if (only && !name.includes(only)) continue;
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(String(error)));
      const open = async (component, routes, props = {}) => {
        await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
          const request = route.request();
          const { pathname } = new URL(request.url());
          const reply = await routes[`${request.method()} ${pathname}`]?.(request)
            ?? { status: 404, body: { error: "not stubbed" } };
          await route.fulfill({ status: reply.status ?? 200, json: reply.body }).catch(() => {});
        });
        const query = new URLSearchParams({ c: component, props: JSON.stringify(props) });
        await page.goto(`${base}/index.html?${query}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
        return page;
      };
      try {
        await run(open);
        if (pageErrors.length) throw new Error(`page errors: ${pageErrors.join("; ")}`);
        console.log(`PASS ${name}`);
      } catch (error) {
        failed++;
        console.log(`FAIL ${name}\n  ${String(error.message).split("\n").slice(0, 8).join("\n  ")}`);
      }
      await context.close();
    }
  } finally {
    await browser?.close().catch(() => {});
    server.kill("SIGTERM");
  }
  if (failed) process.exitCode = 1;
}
