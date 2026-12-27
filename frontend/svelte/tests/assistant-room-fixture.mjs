// Loopback test double for existing MSO services. The actual Rust binary serves the app and A2A bridge.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

const profiles = ["Review", "Release"].map((name, i) => ({
  id: "agent-" + i, revision: 1, enabled: true,
  config: { name, runtime: "mso-readonly", instructions: "Read only", model: { provider: "fixture", model: "alfa" }, tools: ["files_list"] },
}));
const peerId = "0123456789abcdef";

export async function roomFixture() {
  const records = new Map();
  const state = { profiles: [], sends: [], reads: 0, assistant: [], role: "owner" };
  const upstream = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Connection", "close");
    const json = data => res.end(JSON.stringify(data));
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = body ? JSON.parse(body) : {};
    if (pathname === "/api/auth/me") return json({ authenticated: true, role: state.role, deviceId: "demo", deviceLabel: "Synthetic" });
    if (pathname === "/api/config") return json({ provider: "fixture", model: "alfa", providers: [{ id: "fixture", hasKey: true, alfa: { status: "verified", revision: "a".repeat(64), expiresAt: Date.now() + 120_000, disabled: [], models: ["alfa"] } }] });
    if (pathname === "/api/models") return json({ models: [{ id: "alfa", provider: "fixture", name: "Test model" }] });
    if (pathname === "/api/threads") {
      if (req.method === "POST") {
        records.set(input.id, input);
        return json({ ok: true });
      }
      if (searchParams.has("id")) return json(records.get(searchParams.get("id")) || {});
      return json({ threads: [...records.values()].map(({ id, title, createdAt, updatedAt }) => ({ id, title, createdAt, updatedAt })) });
    }
    if (pathname === "/api/assistant") {
      state.assistant.push(input);
      res.setHeader("Content-Type", "text/event-stream");
      const reply = state.assistant.length % 2 ? "I found two sections to check. Which one should we review first?" : "I’ll keep the release notes in scope.";
      res.write('event: delta\ndata: ' + JSON.stringify(reply) + '\n\n');
      return res.end("event: done\ndata: {}\n\n");
    }
    if (pathname === "/api/v1/agent-profiles") return json({ store: { profiles } });
    if (pathname === "/api/v1/agent-tools") return json({ maxScope: "read", tools: [{ name: "files_list", description: "List files", scope: "read" }] });
    if (pathname === "/api/v1/alfa/cockpit") return json({ localAgents: [], projects: { total: 0 }, sessions: [] });
    if (pathname === "/api/v1/agent-sessions") return json({ sessions: [] });
    if (pathname === "/api/v1/agent-profiles/run") {
      state.profiles.push(input);
      const first = input.profileId === profiles[0].id;
      const steps = first ? ["review_sources", "check_links"] : ["read_changes", "check_tests", "review_notes"];
      return json({ runId: "demo-" + input.profileId, profileId: input.profileId, profileRevision: 1,
        status: "completed", rounds: 1, toolCalls: steps.map(name => ({ name, ok: true })),
        text: first ? "Sources and links checked." : "Both sections are ready for review." });
    }
    if (pathname === "/api/v1/a2a") {
      if (req.method === "POST") {
        state.sends.push(input);
        return json({ response: { task: { id: "task_1", status: { state: "TASK_STATE_SUBMITTED" } } } });
      }
      if (searchParams.get("action") === "list") return json({ agents: [
        { id: peerId, alias: "studio", updatedAt: "v1", credentialProfileId: "fixture", card: { name: "Studio", requiresAuthentication: true } },
        { id: "0123456789abcdee", alias: "unpaired", updatedAt: "v1", card: { name: "Unpaired", requiresAuthentication: false } },
      ] });
      if (searchParams.get("action") === "credentials") return json({ credentials: [{ id: "fixture", agentId: peerId, kind: "bearer" }] });
      if (searchParams.get("action") === "task" && searchParams.get("target") === peerId && searchParams.get("taskId") === "task_1") {
        state.reads++;
        return json({ id: "task_1", status: { state: "TASK_STATE_COMPLETED",
          message: { role: "ROLE_AGENT", parts: [{ text: "Studio acknowledged the request." }] } } });
      }
    }
    json({});
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const host = spawn(resolve("../../rust-shell/target/debug/mso-shell-host"),
    ["--assets", resolve("build"), "--api-origin", "http://127.0.0.1:" + upstream.address().port, "--port", "0"],
    { stdio: ["ignore", "pipe", "inherit"], env: {} });
  const lines = createInterface({ input: host.stdout });
  try {
    const [line] = await Promise.race([once(lines, "line"), once(host, "exit").then(() => { throw new Error("Rust host stopped"); })]);
    const base = /^MSO_RUST_SHELL_READY (http:\/\/127\.0\.0\.1:\d+)/.exec(line)?.[1];
    if (!base) throw new Error("Expected a loopback Rust host");
    return { state, base, records, close() { host.kill(); upstream.close(); } };
  } catch (e) { host.kill(); upstream.close(); throw e; }
}
