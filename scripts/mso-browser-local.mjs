// Trusted launcher for a single local, disposable agent. No HTTP listener and no remote/profile attach.
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtemp, open, writeFile } from "node:fs/promises";
import { launchFixtureBrowser } from "../claude-skills/mso-camoufox/scripts/agent-launch.mjs";
import { createAgentBrowserSession } from "../claude-skills/mso-camoufox/scripts/agent-session.mjs";

async function* requestLines(input) {
  let parts = [], bytes = 0, over = false;
  for await (const data of input) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    for (let start = 0; start < chunk.length;) {
      const end = chunk.indexOf(10, start);
      const slice = chunk.subarray(start, end === -1 ? chunk.length : end);
      bytes += slice.length;
      if (bytes > 8192) { over = true; parts = []; }
      else if (!over) parts.push(slice);
      if (end === -1) break;
      yield over ? null : Buffer.concat(parts).toString("utf8");
      parts = []; bytes = 0; over = false; start = end + 1;
    }
  }
  if (bytes) yield over ? null : Buffer.concat(parts).toString("utf8");
}

export async function serveAgentStream(session, input, output, persist) {
  const saved = new Set();
  for await (const line of requestLines(input)) {
    let result;
    try {
      if (line === null) throw new Error();
      result = await session.run(JSON.parse(line));
      if (result.artifact && persist) {
        const { id } = result.artifact;
        try {
          if (!saved.has(id)) {
            await persist(id, session.operator.readArtifact(id));
            saved.add(id);
          }
          result = session.operator.hasArtifact(id) ? { ...result, stored: true }
            : { ok: false, error: "lease_ended", outcome: "applied" };
        } catch {
          result = session.operator.hasArtifact(id)
            ? { ok: false, error: "artifact_storage_failed", outcome: "applied", stored: false, artifact: result.artifact }
            : { ok: false, error: "lease_ended", outcome: "applied" };
        }
      }
    } catch { result = { ok: false, error: "invalid_request", outcome: "not_started" }; }
    if (!output.write(JSON.stringify(result) + "\n")) await once(output, "drain");
  }
}

async function main() {
  const [file, ...options] = process.argv.slice(2);
  if (file === "--help") {
    process.stdout.write("Usage: node scripts/mso-browser-local.mjs OPERATOR-POLICY.json [--headed] [--operator-fd3]\nAnonymous, disposable test pages only; one JSON operation per stdin line. No human profile or MCP server.\n");
    return;
  }
  if (!file || options.some((v) => !["--headed", "--operator-fd3"].includes(v))) throw new Error("usage");
  const headed = options.includes("--headed");
  const handle = await open(file, "r");
  let policy;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > 16384) throw new Error("invalid_config");
    policy = JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
  const canDownload = Object.values(policy.controls ?? {}).some((item) => item.action === "download");
  // Parent directory is chosen by the operator at launcher startup, never by a browser command.
  const out = canDownload && typeof policy.artifactRoot === "string" ?
    await mkdtemp(join(resolve(policy.artifactRoot), "mso-browser-")) : null;
  if (canDownload && !out) throw new Error("missing_artifact_root");
  const { chromium } = await import("@playwright/test");
  const launched = await launchFixtureBrowser(chromium, { headed });
  const {browser} = launched;
  let session;
  try {
    session = await createAgentBrowserSession({
      browser, controls: policy.controls, origins: policy.origins, timeoutMs: policy.timeoutMs,
    });
    // fd 0 is for the agent; an OPTIONAL separately inherited fd 3 is under the supervisor's control.
    // A trusted supervisor must not give its operator fd to the agent process. Do not use POSIX signals for auth.
    let operator;
    if (options.includes("--operator-fd3")) {
      operator = createReadStream(null, { fd: 3, autoClose: true });
      void (async () => {
        for await (const word of requestLines(operator)) {
          const r = word === "pause" ? await session.operator.takeover()
            : word === "resume" ? await session.operator.resume() : { ok: false };
          process.stderr.write(r.ok ? "Operator command accepted.\n" : "Operator command not applied.\n");
        }
      })().catch(() => process.stderr.write("Operator channel unavailable.\n"));
    }
    try {
      await serveAgentStream(session, process.stdin, process.stdout, out && ((id, bytes) =>
        writeFile(join(out, id + ".bin"), bytes, { flag: "wx", mode: 0o600 })));
    } finally { operator?.destroy(); }
  } finally {
    try { await session?.operator.close(); } finally { await launched.close(); }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    // Do not dump external URLs, file paths, request body, permissions details, or browser launch env to stdout.
    process.stderr.write("Local agent browser unavailable. Check the operator policy file, Playwright browser installation and sandbox support.\n");
    process.exitCode = 1;
  });
}
