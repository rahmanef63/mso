// Child of lib/host/agent-browser-process.ts. Reads one JSON command per line and answers each once.
// It holds the browser, so ending this process group ends everything the agent could reach.
import { createInterface } from "node:readline";
import { launchFixtureBrowser } from "../claude-skills/mso-camoufox/scripts/agent-launch.mjs";
import { createAgentBrowserSession } from "../claude-skills/mso-camoufox/scripts/agent-session.mjs";

let launched, session;
const answer = (n, reply) => process.stdout.write(JSON.stringify({ n, reply }) + "\n");

async function start({ origins, controls, storageState, executable }) {
  let driver;
  try { driver = (await import("@playwright/test"))[executable.engine]; } catch { return { ok: false, error: "browser_driver_missing" }; }
  try { launched = await launchFixtureBrowser(driver, { executablePath: executable.path }); }
  catch { return { ok: false, error: "browser_start_failed" }; }
  session = await createAgentBrowserSession({ browser: launched.browser, origins, controls, storageState, timeoutMs: 10000 });
  return { ok: true };
}

async function handle(message) {
  if (message.start) return session ? { ok: false, error: "already_started" } : start(message.start);
  if (!session) return { ok: false, error: "not_started" };
  if (message.exportState) return { ok: true, state: await session.operator.exportState() };
  return session.run(message.command);
}

async function shutdown() {
  await launched?.close().catch(() => {});
  process.exit(0);
}
process.on("SIGTERM", shutdown);
createInterface({ input: process.stdin }).on("close", shutdown).on("line", async (line) => {
  let message = {};
  try {
    message = JSON.parse(line);
    answer(message.n, await handle(message));
  } catch (error) { answer(message.n, { ok: false, error: error.publicCode ?? "operation_failed", outcome: "unknown" }); }
});
