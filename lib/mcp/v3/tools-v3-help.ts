import { allows, type Scope } from "@/lib/capabilities/scope";
import type { CapabilityActionEntry, CapabilityRegistry } from "@/lib/capabilities/registry";
import { v3Ok, V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityTool } from "@/lib/capabilities/tool";

const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  htop: ["system", "snapshot"],
  ram: ["system", "snapshot"],
  memory: ["system", "snapshot"],
  memori: ["system", "snapshot"],
  swap: ["system", "snapshot"],
  cpu: ["system", "snapshot"],
  gpu: ["system", "snapshot"],
  wsl: ["system", "snapshot"],
  laptop: ["system", "snapshot"],
  laptopku: ["system", "snapshot"],
  storage: ["system", "snapshot", "disk"],
  disk: ["system", "snapshot"],
  proses: ["system", "snapshot", "processes"],
  berat: ["system", "snapshot", "processes"],
  baca: ["terminal", "read"],
  readme: ["terminal", "read"],
  file: ["terminal", "read", "list", "glob"],
  cari: ["terminal", "grep", "search", "glob"],
  konfigurasi: ["terminal", "glob", "search"],
  folder: ["terminal", "list", "mkdir"],
  deploy: ["infra", "dokploy", "apps"],
  deployment: ["infra", "dokploy", "apps"],
  dns: ["infra", "cloudflare", "hostinger"],
  sesi: ["session", "resume", "current", "list"],
  lanjutkan: ["session", "resume"],
  sebelumnya: ["session", "resume"],
  jalan: ["agent", "local", "apps", "list"],
  database: ["database", "query", "status"],
  skill: ["skill", "search", "read", "list"],
  artcraft: ["apps", "artcraft", "preview", "execute"],
  preview: ["apps", "artcraft", "preview"],
  photocraft: ["apps", "artcraft", "execute"],
  vectorcraft: ["apps", "artcraft", "execute"],
  pdfcraft: ["apps", "artcraft", "preview"],
};

const SNAPSHOT_INTENT = /\b(htop|ram|memori|memory|swap|cpu|gpu|wsl|laptop\w*|kondisi|health|snapshot|storage|disk|proses\s+.*berat)\b/i;
const READ_FILE_INTENT = /\b(baca|read)\b.*\b(readme|file|berkas|config|package\.json)\b/i;

function expandQuery(raw: string): string {
  const words = raw.toLowerCase().split(/[^a-z0-9._-]+/).filter(Boolean);
  const expanded = new Set<string>(words);
  for (const w of words) {
    const extra = SYNONYMS[w];
    if (extra) for (const token of extra) expanded.add(token);
  }
  return [...expanded].join(" ");
}

function summarizeAction(entry: CapabilityActionEntry) {
  const props = entry.spec.properties ?? {};
  const required = [...(entry.spec.required ?? [])];
  const optional = Object.keys(props).filter((k) => !required.includes(k));
  const example: Record<string, unknown> = entry.spec.examples?.[0]
    ?? { action: entry.actionName, ...Object.fromEntries(required.map((k) => [k, `<${k}>`])) };
  return {
    tool: entry.tool.name,
    action: entry.actionName,
    id: entry.spec.id,
    description: entry.spec.description,
    scope: entry.spec.scope,
    risk: entry.spec.risk,
    required_args: required,
    optional_args: optional,
    example,
    legacy_aliases: [...(entry.spec.legacyAliases ?? [])],
    common_errors: ["INVALID_ACTION", "MISSING_ARGUMENT", "PERMISSION_DENIED"],
  };
}

function rankMatches(query: string, matches: CapabilityActionEntry[]): CapabilityActionEntry[] {
  const wantSnapshot = SNAPSHOT_INTENT.test(query);
  const wantReadFile = READ_FILE_INTENT.test(query);
  if (!wantSnapshot && !wantReadFile) return matches;
  return [...matches].sort((a, b) => {
    const boost = (e: CapabilityActionEntry) => {
      if (wantSnapshot && e.spec.id === "system.snapshot") return 100;
      if (wantReadFile && e.spec.id === "terminal.read") return 100;
      return 0;
    };
    return boost(b) - boost(a);
  });
}

export function createHelpTool(getRegistry: () => CapabilityRegistry): CapabilityTool {
  return {
    name: "mso_help",
    title: "MSO Help & Discovery",
    description:
      "Discover available MSO tools, exact action names, required arguments, examples, and permissions. Pass topic, tool with optional action, or a natural-language query for compact targeted help without loading full schemas.",
    category: "help",
    v3: true,
    scope: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Domain topic such as terminal, system, project, database, agent, infra." },
        tool: { type: "string", description: "Exact public tool name such as mso_terminal or mso_system." },
        action: { type: "string", description: "Specific action name on the target tool." },
        query: { type: "string", description: "Natural-language task query in English or Indonesian." },
        limit: { type: "integer", minimum: 1, maximum: 15, description: "Maximum results for query lookups (default 5)." },
      },
    },
    async run(args, context) {
      const startedAt = Date.now();
      const registry = getRegistry();
      const callerScope: Scope = context.scope;
      const visible = (e: CapabilityActionEntry) => !e.spec.hiddenInDefault && allows(callerScope, e.spec.scope);
      const toolName = typeof args.tool === "string" ? args.tool.trim() : "";
      const actionName = typeof args.action === "string" ? args.action.trim() : "";
      if (actionName && ["__proto__", "constructor", "prototype", "toString", "valueOf"].includes(actionName)) {
        throw new V3ActionError("INVALID_ACTION", `Invalid action name "${actionName}".`, { protocolError: true });
      }
      const topic = typeof args.topic === "string" ? args.topic.trim().toLowerCase() : "";
      const query = typeof args.query === "string" ? args.query.trim() : "";
      const limit = typeof args.limit === "number" ? Math.min(15, Math.max(1, Math.trunc(args.limit))) : 5;

      if (toolName && actionName) {
        const tool = registry.getTool(toolName);
        if (!tool || !tool.actions) throw new V3ActionError("NOT_FOUND", `Unknown tool "${toolName}".`);
        const spec = Object.prototype.hasOwnProperty.call(tool.actions, actionName) ? tool.actions[actionName] : undefined;
        if (!spec) throw new V3ActionError("NOT_FOUND", `Unknown action "${actionName}" on "${toolName}".`);
        const related = Object.values(tool.actions)
          .filter((a) => a.action !== actionName && !a.hiddenInDefault && allows(callerScope, a.scope))
          .slice(0, 6)
          .map((a) => a.action);
        return v3Ok("lookup", {
          ...summarizeAction({ tool, actionName, spec }),
          permitted_for_caller: allows(callerScope, spec.scope),
          related_actions: related,
        }, { duration_ms: Date.now() - startedAt, truncated: false });
      }

      if (toolName || topic) {
        const matches = registry.listTools().filter((t) =>
          toolName
            ? t.name === toolName
            : (t.category?.toLowerCase() === topic || t.name.toLowerCase().includes(topic)),
        );
        if (!matches.length) throw new V3ActionError("NOT_FOUND", `No tools matched "${toolName || topic}".`);
        const tools = matches.map((t) => ({
          tool: t.name,
          category: t.category ?? "general",
          description: t.description,
          actions: Object.values(t.actions ?? {})
            .filter((a) => !a.hiddenInDefault && allows(callerScope, a.scope))
            .map((a) => ({ action: a.action, scope: a.scope, required: a.required ?? [], description: a.description })),
        }));
        return v3Ok("lookup", { tools }, { duration_ms: Date.now() - startedAt, truncated: false });
      }

      if (query) {
        const rawMatches = registry.search(expandQuery(query)).filter(visible);
        const ranked = rankMatches(query, rawMatches);
        const sliced = ranked.slice(0, limit).map(summarizeAction);
        return v3Ok("lookup", {
          query,
          matches: sliced,
          total_matches: ranked.length,
        }, { duration_ms: Date.now() - startedAt, truncated: ranked.length > sliced.length });
      }

      const catalog = registry.listTools().map((t) => {
        const actions = Object.values(t.actions ?? {}).filter((a) => !a.hiddenInDefault && allows(callerScope, a.scope));
        return { tool: t.name, category: t.category ?? "general", action_count: actions.length, summary: t.title ?? t.name };
      });
      return v3Ok("lookup", { scope: callerScope, tools: catalog }, { duration_ms: Date.now() - startedAt, truncated: false });
    },
  };
}
