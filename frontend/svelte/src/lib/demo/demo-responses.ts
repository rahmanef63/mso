import { DEFAULT_FONT_SCALE } from "../shell/desktop-font-scale.ts";
import { buildStaticGetMap, HOME, TS, EPOCH } from "./demo-fixtures.ts";
import { demoAssistantGet } from "./demo-assistant.ts";
import { demoInfraGet } from "./demo-infra.ts";
import { demoDevices } from "./demo-devices.ts";
import { createVirtualFs, json } from "./demo-fs.ts";

function demoResources(params: URLSearchParams): Response {
  const text = JSON.stringify({
    project: "MSO Demo", workflow: "Host Health Check", status: "completed",
    checkedAt: TS, cpuPercent: 18, cores: 4,
  }, null, 2);
  const report = {
    id: "demo-health", filename: "host-health.json", kind: "report", project: "MSO Demo",
    feature: "Host Health Check", createdAt: TS, bytes: new TextEncoder().encode(text).length,
    sessionId: "demo-ops", sessionName: "ops", sessionTitle: "Platform Ops", source: "workflow",
  };
  if (params.has("artifact")) {
    if (params.get("artifact") !== report.id || params.get("session") !== report.sessionId) {
      return json({ error: "Resource unavailable" }, 404);
    }
    if (params.get("mode") === "preview") return json({ text, truncated: false });
    return new Response(text, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  const kind = params.get("kind");
  const query = params.get("q")?.trim().toLowerCase() ?? "";
  const match = [report.feature, report.filename, report.project, report.sessionTitle, report.sessionName]
    .some(value => value.toLowerCase().includes(query));
  const include = match && (!kind || kind === report.kind) && !params.has("before");
  return json({ resources: include ? [report] : [], unavailableSources: 0, nextBefore: null });
}

const CHANNEL_CHECK = "Simulated check. The demo sent nothing.";

async function parseBody(input: RequestInfo | URL, init?: RequestInit): Promise<Record<string, unknown>> {
  const raw = typeof init?.body === "string" ? init.body : input instanceof Request ? await input.clone().text() : "";
  try { const p = raw ? JSON.parse(raw) : null; return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {}; } catch { return {}; }
}
export function createDemoResponder(baseFetch?: typeof fetch): typeof fetch {
  const fs = createVirtualFs(), staticGet = buildStaticGetMap();
  const devices = demoDevices(EPOCH);
  let disabledAlfaModels: string[] = [];
  let prefs: Record<string, unknown> = {
    tweaks: { theme: "system", reducedMotion: false, reduceGlass: false, highContrast: false, fontScale: DEFAULT_FONT_SCALE, shell: { desktop: "macos", mobile: "ios" }, wallpaper: "auto" },
    quicklinks: [{ id: "ql-docs", title: "MSO Docs", url: "https://example.com/mso-docs" }], updates: { auto: false, channel: "stable" }, updatedAt: EPOCH,
  };
  let account: Record<string, unknown> = { name: "Demo Operator", icon: { type: "preset", id: "spark" } };
  const services = [{ unit: "mso.service", scope: "system", load: "loaded", active: "active", sub: "running", description: "MSO Cockpit Runtime", controllable: true }];
  return async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, "http://demo.local");
    if (!url.pathname.startsWith("/api/")) return baseFetch ? baseFetch(input, init) : new Response("Not Found", { status: 404 });
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase(), p = url.pathname;
    if (method === "GET" && p === "/api/v1/agent-sessions" && url.searchParams.get("view") === "resources") {
      return demoResources(url.searchParams);
    }
    if (method === "POST" && p === "/api/config") {
      const b = await parseBody(input, init);
      const visibility = b.alfaModel as { ref?: unknown; enabled?: unknown; revision?: unknown } | undefined;
      if (Object.keys(b).length !== 1 || visibility?.ref !== "demo/alfa" || typeof visibility.enabled !== "boolean"
        || visibility.revision !== "offline" || Object.keys(visibility).length !== 3) return json({ error: "Unsupported offline setting" }, 501);
      disabledAlfaModels = visibility.enabled ? [] : ["demo/alfa"];
      return json({ ok: true });
    }
    if (p === "/api/assistant" && disabledAlfaModels.length) return json({ error: "model_disabled" }, 403);
    if (method === "GET") {
      const fixture = demoAssistantGet(url, disabledAlfaModels) ?? demoInfraGet(url);
      if (fixture) return fixture;
    }
    if (method === "GET" && p === "/api/v1/a2a" && url.search === "?action=state") {
      return json({ inbound: { enabled: false, reason: "Peer delivery is unavailable in the offline demo." },
        agents: [], credentials: [], inboundTokens: [], tasks: [], activity: [] });
    }
    if (method === "GET" && p === "/api/v1/sys/memory-backup") {
      return json(url.searchParams.get("view") === "history"
        ? { items: [], nextOffset: null }
        : { files: 0, bytes: 0, missing: 0, rejected: 0, excluded: 0, truncated: false });
    }
    if (method === "POST" && p === "/api/v1/project-mcp") {
      const body = await parseBody(input, init);
      if (body.action !== "inspect" || Object.keys(body).length !== 2) {
        return json({ error: "MCP changes are unavailable in the offline demo." }, 501);
      }
      if (body.project !== "@host" && body.project !== "demo-project") return json({ error: "Unknown demo scope." }, 403);
      const host = body.project === "@host";
      return json({ project: body.project, installationScope: host ? "host" : "project",
        revision: host ? "demo-host-1" : "demo-project-1", servers: [] });
    }
    if (method === "GET" && p.startsWith("/api/v1/managed-apps/")) {
      const parts = p.split("/");
      if (parts.length === 6) {
        const [, , , , id, operation] = parts;
        const names = new Map([["n8n", "n8n"], ["t3", "T3 Code"], ["hermes", "Hermes Agent"],
          ["openclaw", "OpenClaw"], ["9router", "9Router"], ["orca", "Orca"]]);
        const appName = names.get(id ?? "");
        if (!appName) return json({ error: "Unknown demo app." }, 404);
        const installed = id === "n8n";
        const reason = "Offline demo. Installation, updates and private dashboards are unavailable.";
        if (operation === "preflight") return json({ appId: id, appName, installed, ready: false,
          backend: installed ? "docker" : null, checkedAt: TS, summary: reason,
          checks: [{ id: "offline", label: "Host access", status: "fail", detail: reason }] });
        if (operation === "update") return json({ currentVersion: installed ? "1.82.0" : null,
          latestVersion: null, updateAvailable: null, detail: reason, installKind: installed ? "docker" : null,
          checkedAt: null, error: null, capabilities: { check: false, apply: false, uninstall: false },
          channel: { value: null, kind: null, available: [], switchable: false, reason } });
        if (operation === "jobs") return json({ jobs: [] });
        if (operation === "backups") return json({ backups: [] });
        if (operation === "logs") return json({ entries: [], available: false });
        if (operation === "session") return json({ error: reason }, 503);
        return json({ error: reason }, 404);
      }
    }
    if (p === "/api/auth/devices") {
      const status = method === "POST" ? devices.update(await parseBody(input, init)) : 200;
      return status === 200 ? json(devices.inventory) : json({ error: "Unavailable device action." }, status);
    }
    if (p === "/api/prefs") {
      if (method !== "POST") return json(prefs);
      const b = await parseBody(input, init), cur = (prefs.tweaks as Record<string, unknown>) ?? {};
      prefs = { ...prefs, ...(b.tweaks && typeof b.tweaks === "object" ? { tweaks: { ...cur, ...(b.tweaks as Record<string, unknown>) } } : {}), ...(Array.isArray(b.quicklinks) ? { quicklinks: b.quicklinks } : {}), updatedAt: Date.now() };
      return json({ ok: true });
    }
    if (p === "/api/auth/account") { if (method === "POST") account = { ...account, ...(await parseBody(input, init)) }; return json(account); }
    if (p === "/api/auth/login") return json({ success: true });
    if (p === "/api/v1/fs/list") return fs.list(url.searchParams.get("path"));
    if (p === "/api/v1/fs/read") return fs.read(url.searchParams.get("path"));
    if (p === "/api/v1/fs/raw") return fs.raw(url.searchParams.get("path"));
    if (p === "/api/v1/fs/upload") return init?.body instanceof FormData ? fs.upload(init.body) : json({ error: "bad_request" }, 400);
    if (p === "/api/v1/fs/search") return fs.search(url.searchParams.get("q") ?? "", url.searchParams.get("root"));
    if (p === "/api/v1/fs/usage") return fs.usage(url.searchParams.get("path"));
    if (p === "/api/v1/fs/write" || p === "/api/v1/fs/mkdir" || p === "/api/v1/fs/delete" || p === "/api/v1/fs/copy" || p === "/api/v1/fs/move") {
      const b = await parseBody(input, init);
      if (p === "/api/v1/fs/write") return fs.write(String(b.path ?? ""), String(b.content ?? ""));
      if (p === "/api/v1/fs/mkdir") return fs.mkdir(String(b.path ?? ""));
      if (p === "/api/v1/fs/delete") return fs.remove(String(b.path ?? ""));
      return fs.transfer(String(b.from ?? ""), String(b.to ?? ""), p === "/api/v1/fs/move");
    }
    if (p === "/api/v1/sys/services/logs" && method === "GET") {
      const unit = url.searchParams.get("unit"), scope = url.searchParams.get("scope");
      if (!services.some(s => s.controllable && s.scope === scope && s.unit === unit)) {
        return json({ error: "Unknown demo service." }, 400);
      }
      return json({ unit, scope, entries: [], available: false, diagnostic: "The offline demo has no system journal." });
    }
    if (p === "/api/v1/sys/services") {
      if (method !== "POST") return json({ services, diagnostics: [], truncated: false, controlAllowlistConfigured: true, generatedAt: TS });
      const b = await parseBody(input, init);
      const target = services.find(s => s.controllable && s.scope === b.scope && s.unit === b.unit);
      if (!target || (b.action !== "start" && b.action !== "stop" && b.action !== "restart")) {
        return json({ error: "Invalid demo service action." }, 400);
      }
      target.active = b.action === "stop" ? "inactive" : "active"; target.sub = b.action === "stop" ? "dead" : "running"; return json(target);
    }
    if (method === "GET" && p === "/api/v1/workflows") {
      const q = url.searchParams;
      const run = { id: "run-demo-1", graphId: "wf-health", graphRevision: "1", graphName: "Host Health Check",
        state: "completed", startedAt: TS, updatedAt: TS, finishedAt: TS, failedNodeId: null, failedNodeName: null,
        trigger: { type: "manual" } };
      if (q.has("run_id")) {
        if (q.getAll("run_id").length !== 1 || !q.get("run_id")?.trim()) return json({ error: "run_id_required" }, 400);
        if (q.get("run_id") !== run.id) return json({ error: "run_not_found" }, 404);
        const step = { state: "completed", startedAt: TS, finishedAt: TS, logs: [] };
        return json({ ...run, error: null, nodes: [
          { ...step, id: "n-0", name: "Trigger", type: "manual" },
          { ...step, id: "n-1", name: "Output", type: "output", output: { cpuPercent: 18, cores: 4, simulated: true } },
        ] });
      }
      if (q.get("runs") === "1") return json({ runs: [run], total: 1 });
    }
    if (method === "GET" && p === "/api/v1/local-agents") {
      const q = url.searchParams;
      const agent = { id: "demo-cli-alfa", label: "Alfa (Demo)", status: "offline", queuedCount: 1,
        consumerConnected: false, standbyArmed: false };
      if (q.has("stream")) return json({ error: "stream_unavailable" }, 404);
      if (q.has("inbox")) {
        if (q.get("inbox") !== "1" || q.getAll("session").length !== 1 || !q.get("session")?.trim()) {
          return json({ error: "session_required" }, 400);
        }
        if (q.get("session") !== agent.id) return json({ error: "session_not_found" }, 404);
        return json({ messages: [{ id: "demo-msg-1", senderLabel: "Platform Ops (Demo)", intent: "notify",
          text: "Sample Host Health Check report available. No action was sent.", state: "queued", createdAt: TS }] });
      }
      return json({ agents: q.get("includeOffline") === "1" ? [agent] : [] });
    }
    if (p === "/api/v1/channels" && method === "POST") return json({ ok: true, detail: CHANNEL_CHECK, channel: { lastCheck: { at: TS, ok: true, detail: CHANNEL_CHECK } } });
    if (p === "/api/v1/agent-vault" && method === "POST") return json({ ...(staticGet["/api/v1/agent-vault"] as Record<string, unknown>), changed: false });
    if (p === "/api/v1/agent-groups" && method === "POST") return json({ id: "run-demo", groupId: "grp-ops", prompt: "Demo run", turns: [], state: "completed", startedAt: TS, updatedAt: TS });
    if (p === "/api/assistant") return new Response('data: {"type":"delta","text":"Offline demo mode is active."}\n\ndata: {"type":"done","stopReason":"end_turn"}\n\n', { status: 200, headers: { "content-type": "text/event-stream" } });
    if (p.startsWith("/api/v1/term/")) return json({ id: "demo-term", ok: true });
    if (p === "/api/v1/integrations" && url.searchParams.get("view") === "catalog") {
      const source = { id: "direct", label: "Direct", methods: [{ id: "default", label: "Default", scope: "read", fields: [] }] };
      const row = (id: string, title: string, description: string) => ({ id, title, description, sources: [source] });
      return json({ catalog: [row("github", "GitHub", "Repositories, issues, and pull requests as you."), row("convex", "Convex", "One Convex provider, cloud or self-hosted."), row("stripe", "Stripe", "Payments this host can read as you.")] });
    }
    if (Object.prototype.hasOwnProperty.call(staticGet, p) && method === "GET") return json(staticGet[p]);
    // Reads get the offline stub their callers recognise. A write must not look like it worked.
    if (method === "GET" || p === "/api/auth/logout") return json({ ok: true, demo: true });
    return json({ error: "This action is not available in the offline demo.", demo: true }, 501);
  };
}
