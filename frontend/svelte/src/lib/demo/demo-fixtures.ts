export const HOME = "/home/demo", TS = "2026-11-24T00:00:00.000Z", EPOCH = 1_795_478_400_000;

export function buildStaticGetMap(): Record<string, unknown> {
  const wf = { id: "wf-health", name: "Host Health Check", description: "Checks host metrics.", status: "active", version: 2,
    nodes: [{ id: "n1" }, { id: "n2" }], edges: [{ id: "e1", source: "n1", target: "n2" }],
    metadata: { tags: ["ops", "demo"], folder: "ops", project: "mso" }, createdAt: TS, updatedAt: TS, revision: "1" };
  const conn = (id: string, label: string, provider: string, authMethod: string) => ({
    user: "demo", id, label, provider, source: "direct", authMethod, scope: "default", isDefault: true, missing: [],
    state: "connected", verifiedAt: EPOCH, lastCheck: { result: "ok", detail: "Synthetic demo connection" },
  });
  const orgUnit = { id: "u-core", key: "core", name: "Platform Ops", kind: "team", status: "active", sortOrder: 1, createdAt: TS, updatedAt: TS };
  const orgSeat = { id: "s-lead", unitId: "u-core", name: "Alfa", title: "Ops Assistant", role: "operator", state: "active",
    seatMode: "permanent", responsibilities: ["Monitor host"], target: { kind: "local-agent", ref: "alfa" }, sortOrder: 1, createdAt: TS, updatedAt: TS };
  const chan = { id: "ch-demo", name: "Ops Alerts", provider: "telegram", credential: { user: "demo", connection: "tg-demo" },
    enabled: true, defaultTarget: "@demo", createdAt: TS, updatedAt: TS, lastCheck: { at: TS, ok: true, detail: "Synthetic check" }, connection: { state: "connected" } };
  const vaultSnap = { id: "snap-1", capturedAt: TS, notes: [{ path: "welcome.md", title: "Welcome", kind: "overview", source: "demo" }], warnings: [], truncated: false };
  const memNodes = [{ id: "n-home", title: "Workspace Overview", kind: "note", group: "docs", degree: 1, path: `${HOME}/README.md` },
    { id: "n-status", title: "MSO Status", kind: "memory", group: "projects", degree: 1, path: `${HOME}/projects/mso-status.md` }];
  return {
    "/api/mcp/tokens": { enabled: false, maxScope: "read", origin: "", tokens: [], toolset: { toolCount: 0 } },
    "/api/memory": { memories: [] },
    "/api/auth/me": { authenticated: true, deviceId: "demo-visitor", deviceLabel: "MSO Interactive Demo", role: "owner" },
    "/api/v1/sys/stats": { cpu: { pct: 18, cores: 4 }, mem: { used: 2_450_000_000, total: 8_589_934_592 }, disk: { used: 28_400_000_000, total: 85_899_345_920 }, net: { rx: 42_000, tx: 18_500 }, uptime: 412_380 },
    "/api/v1/sys/ai-usage": {
      enabled: true,
      checkedAt: TS,
      cacheTtlMs: 300_000,
      cached: false,
      providers: [
        { id: "claude", label: "Claude Code", status: "ok", plan: "Pro (Demo)", checkedAt: TS, windows: [{ label: "5h", usedPct: 34, remainingPct: 66, resetsAt: TS }] },
        { id: "codex", label: "Codex", status: "ok", plan: "Plus (Demo)", checkedAt: TS, windows: [], note: "Synthetic demo session." },
        { id: "gemini", label: "Gemini CLI", status: "sign-in", plan: null, checkedAt: TS, windows: [] },
        { id: "opencode", label: "OpenCode", status: "sign-in", plan: null, checkedAt: TS, windows: [] },
        { id: "zai", label: "Z.ai GLM", status: "sign-in", plan: null, checkedAt: TS, windows: [] },
      ],
    },
    "/api/v1/sys/processes": [{ pid: 101, name: "mso-shell-host", status: "running", cpu: 1.2, mem: 0.4 }, { pid: 204, name: "node", status: "running", cpu: 2.8, mem: 3.1 }],
    "/api/v1/sys/packages": { manager: "apt", available: true, updates: [{ name: "openssl", current: "3.0.13", candidate: "3.0.15", architecture: "amd64" }], truncated: false, checkedAt: TS, source: "local-cache" },
    "/api/v1/sys/audit": { entries: [{ ts: TS, action: "auth.session", actor: "demo-visitor", ip: "127.0.0.1", target: "cockpit", ok: true, detail: "Offline demo session" }] },
    "/api/v1/sys/update": { supported: true, reason: null, current: "demo", currentSubject: "MSO offline demo", latest: "demo", installedAt: "2026-01-02T03:04:00.000Z", currentDate: "2026-01-01T03:04:00.000Z", latestDate: "2026-01-01T03:04:00.000Z", buildSha: "demo", pendingBuild: false, ahead: 0, behind: 0, commits: [], dirty: false, running: false, remoteChecked: true, log: "", channel: "stable" },
    "/api/v1/workflows": { graphs: [wf] },
    "/api/v1/managed-apps/discover": { checkedAt: TS, dockerAvailable: false, apps: [] },
    "/api/v1/managed-apps/tunnels": { sshAvailable: false, tunnels: [] },
    "/api/v1/managed-apps": { apps: [{ id: "n8n", name: "n8n", description: "Workflow runtime", installed: true, installationType: "docker", state: "running", healthy: true, version: "1.82.0", dashboardAvailable: false, publicDashboardUrl: null, supportedActions: [], diagnostic: "Offline demo mode." }] },
    "/api/v1/integrations": { version: 2, user: "demo", resolution: "default", users: [{ id: "demo", label: "Demo Profile", isDefault: true, connectionCount: 2 }], connections: [conn("gh-demo", "GitHub Demo", "github", "oauth"), conn("cx-demo", "Convex Demo", "convex", "token")] },
    "/api/v1/channels": { version: 1, revision: 1, providers: [{ id: "telegram", title: "Telegram", inbound: "webhook", sendText: true, inboundEvents: true }], channels: [chan] },
    "/api/v1/infra/providers": { providers: [{ id: "dokploy", label: "Dokploy", configured: true, fields: ["endpoint"], missing: [] }, { id: "cloudflare", label: "Cloudflare", configured: true, fields: ["zone"], missing: [] }, { id: "convex", label: "Convex", configured: true, fields: ["project"], missing: [] }] },
    "/api/v1/organization": { chart: { version: 1, name: "MSO Demo Org", revision: "1", updatedAt: TS, units: [orgUnit], seats: [orgSeat] }, runtime: [{ seatId: "s-lead", targetKind: "local-agent", status: "ready", label: "Alfa (Demo)", detail: "Offline synthetic agent" }] },
    "/api/v1/memory-graph": { nodes: memNodes, edges: [{ source: "n-home", target: "n-status", kind: "wikilink", resolved: true }], truncated: false, warnings: [], root: HOME, counts: { notes: 1, memories: 1, ghosts: 0 } },
    "/api/v1/app-catalog": {
      status: "remote",
      entries: ["n8n", "t3", "hermes", "openclaw", "9router", "orca"].map(id => ({ kind: "managed", id })),
    },
    "/api/v1/agent-vault": { state: { schemaVersion: 1, project: { id: "mso-demo", name: "MSO Demo", path: `${HOME}/projects` }, root: `${HOME}/notes`, current: "snap-1", snapshots: [vaultSnap], refreshedAt: TS }, note: { path: "welcome.md", content: "# Demo Agent Vault\nOffline synthetic snapshot." } },
    "/api/v1/agent-groups": { groups: [{ id: "grp-ops", name: "Ops Review", members: [{ id: "m1", name: "Alfa", profile: "ops" }], maxRounds: 2, enabled: true, createdAt: TS, updatedAt: TS, runs: [] }], revision: 1 },
    "/api/v1/shell-apps": { schemaVersion: 1, revision: "1", configurable: false, apps: [] },
    "/api/v1/features": { schemaVersion: 1, features: [{ id: "demo-pack", title: "Offline Demo Pack", version: "1.0.0", description: "Synthetic modular feature." }] },
    "/api/skills": { skills: [{ id: "host-health", name: "Host Health", description: "Inspect host metrics.", source: "builtin", trust: "verified" }], recipes: [{ id: "rec-1", intent: "Check host health", summary: "Reads stats and services.", successes: 3 }] },
    "/api/models": { models: [{ id: "alfa", ref: "demo/alfa", provider: "demo", name: "Alfa Offline Demo", free: true, agentReady: true }] },
    "/api/v1/camoufox/service": { running: false, enabled: false, installed: false, viewerReady: false, activeState: "inactive", detail: "Offline demo mode." },
    "/api/v1/camoufox/session": { password: null, viewerOrigin: null, viewerPathPrefix: null },
    "/api/v1/desktop/containers": { containers: [] },
    "/api/v1/stock/search": { results: [] },
    "/api/changelog": { generated: true, markdown: "## Demo Build\n- Offline synthetic workspace active.\n- Demo data stays in memory during this session." },
    "/api/health": { ok: true, mode: "demo", status: "healthy" },
    "/api/status": { ok: true, mode: "demo", status: "healthy" },
  };
}
