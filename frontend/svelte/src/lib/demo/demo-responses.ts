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
    if (method === "GET") {
      const fixture = demoAssistantGet(url) ?? demoInfraGet(url);
      if (fixture) return fixture;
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
    if (p === "/api/v1/sys/services") {
      if (method !== "POST") return json({ services, diagnostics: [], truncated: false, controlAllowlistConfigured: true, generatedAt: TS });
      const b = await parseBody(input, init), target = services.find((s) => s.unit === b.unit) ?? services[0];
      target.active = b.action === "stop" ? "inactive" : "active"; target.sub = b.action === "stop" ? "dead" : "running"; return json(target);
    }
    if (p === "/api/v1/workflows" && url.searchParams.get("runs") === "1") return json({ runs: [{ id: "run-demo-1", graphId: "wf-health", graphRevision: "1", graphName: "Host Health Check", state: "completed", startedAt: TS, updatedAt: TS, finishedAt: TS, failedNodeId: null, failedNodeName: null, trigger: { type: "manual" } }], total: 1 });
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
