#!/usr/bin/env node
// Exact review groups for the standalone backlog. A group identifies the
// first dependency to investigate, never an authorization or dispatch rule.
// Input: route_ledger --paired --paired-preflight. See docs/RUST-PORT.md.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const groups = new Map();
function group(dependency, reason, methods, paths) {
  for (const path of paths.split(" ")) {
    const full = path.startsWith("/") ? path : "/api/v1/" + path;
    for (const method of methods.split(" ")) {
      const key = method + " " + full;
      assert.ok(!groups.has(key), "duplicate classification " + key);
      groups.set(key, { dependency, reason });
    }
  }
}

// Bounded response candidates. None is counted as verified standalone.
group("candidate", "405, protocol host and slash policy", "GET", "/a2a/v1");
group("candidate", "405 or hidden, MCP switch and proxy policy", "DELETE", "/mcp");
group("candidate", "owner role and exact headless tool catalog", "GET", "editor/exec");

// State includes process-local snapshots, authority and representation contracts.
group("state", "session consent, tokens and catalog", "GET", "/oauth/authorize /api/mcp/tokens /mcp");
group("state", "consent and scoped token lifecycle", "POST", "/oauth/authorize /api/mcp/tokens");
group("state", "token revocation", "DELETE", "/api/mcp/tokens");
group("state", "profile icon bytes and fallback", "GET", "/api/auth/account/icon");
group("state", "masked config and revision", "GET POST DELETE", "/api/config");
group("state", "device preferences", "POST", "/api/prefs");
group("state", "setup documents and origin policy", "GET", "/integrations /integrations/embed /integrations/manager /api/integrations/setup");
group("state", "setup, transfer and provider selection", "GET", "integrations integrations/composio/session integrations/transfer");
group("state", "internal socket authorization", "POST", "/api/internal/socket-policy");
group("state", "session visibility and agent discovery", "GET", "/.well-known/agent-card.json agent-groups agent-profiles agent-profiles/browser");
group("state", "actor, approvals and live catalog", "GET", "agent-tools channels local-agents organization");
group("state", "profile and session stores", "POST", "agent-profiles agent-sessions");
group("state", "thread and memory stores", "GET POST DELETE", "/api/memory /api/threads");
group("state", "thread edits", "PATCH", "/api/threads");
group("state", "catalogs, search and graph views", "GET", "/api/models/providers /api/skills memory-graph skill-market");
group("state", "project, routing and workflow snapshots", "GET", "alfa/cockpit flows jev workflow-embeds workflows");
group("state", "job state, catalog and artifact policy", "GET", "artcraft artcraft/jobs artcraft/jobs/[id] artcraft/preview/artifact");
group("state", "live worker, event ring or session issuer", "GET", "federation/status sys/slice-resources camoufox/session shell-apps/[id]/session");
group("state", "cleanup preview and backup history", "GET", "sys/cleanup sys/memory-backup");
group("state", "share inspection without spending a download", "HEAD", "temp-share/[id]");
group("state", "managed registry, jobs and shell sessions", "GET", "managed-apps managed-apps/[id] managed-apps/[id]/backups managed-apps/[id]/jobs managed-apps/[id]/jobs/[jobId] managed-apps/[id]/session managed-apps/tunnels shell-apps");

// Includes both conditional pairs. Neither private authority is standalone.
group("quota-audit", "paired Bun package quota", "GET", "sys/packages");
group("quota-audit", "paired MCP origin and error hook", "OPTIONS", "/mcp");
group("quota-audit", "provider inventory and agent resource view limits", "GET", "infra/providers agent-sessions");
group("quota-audit", "privileged host budgets and index refresh", "GET", "projects/candidates sys/services sys/services/logs managed-apps/discover");
group("quota-audit", "viewer, desktop, vault or domain budgets", "GET", "camoufox/service desktop/containers desktop/screenshot agent-vault shell-apps/[id]/domain");
group("quota-audit", "archive admission and streaming audit", "GET", "fs/zip");
group("quota-audit", "download budget and consumption", "GET", "temp-share/[id]");
group("quota-audit", "session mutation, login and device audit", "POST", "/api/auth/account /api/auth/account/icon /api/auth/devices /api/auth/login /api/auth/logout /api/auth/password");
group("quota-audit", "registration and token limits", "POST", "/oauth/register /oauth/token");
group("quota-audit", "setup and integration audit", "POST", "/api/integrations/setup infra/providers infra/setup integrations integrations/transfer integrations/composio/session");
group("quota-audit", "provider removal audit", "DELETE", "infra/providers");
group("quota-audit", "actor budgets, approvals and audit", "POST", "agent-profiles/browser agent-vault local-agents organization workflow-embeds shell-apps");
group("quota-audit", "automation policy audit", "POST", "sys/update/automation");

// Calls outside a single local state snapshot, including process and stream lifetimes.
group("effects", "OAuth exchanges, callbacks and credential writes", "GET", "/api/integrations/google/callback /api/integrations/mcp/callback");
group("effects", "OAuth handshakes", "POST", "/api/integrations/google/start /api/integrations/mcp/start /api/oauth/[provider]");
group("effects", "provider refresh, remote inventory and probes", "GET", "/api/models sys/ai-usage infra/cloudflare/zones infra/dokploy/projects a2a");
group("effects", "remote providers and model execution", "POST", "/api/models/discover /api/models/test /api/assistant infra/providers/doctor jev");
group("effects", "agent, MCP or channel dispatch", "POST", "/a2a/v1 /mcp a2a agent-groups agent-profiles/run agent-tools channels channels/discord/[id] channels/telegram/[id] project-mcp");
group("effects", "workflow execution and external actions", "POST", "flows workflows");
group("effects", "authenticated webhook dispatch", "GET POST PATCH PUT DELETE", "workflows/webhook/[...hook]");
group("effects", "private upstream proxy and streaming", "GET HEAD POST PATCH PUT DELETE", "managed-apps/[id]/proxy/[[...path]]");
group("effects", "service, terminal or command lifecycle", "POST", "camoufox/service desktop/lifecycle exec/run term/close term/input term/open term/resize sys/services");
group("effects", "live terminal stream", "GET", "term/stream");
group("effects", "host discovery, update and log probes", "GET", "sys/update managed-apps/[id]/logs managed-apps/[id]/preflight managed-apps/[id]/update");
group("effects", "managed jobs, deployment, domains and tunnels", "POST", "managed-apps/[id] managed-apps/[id]/install managed-apps/[id]/update managed-apps/probe managed-apps/tunnels shell-apps/[id]/domain");
group("effects", "job cancellation", "DELETE", "managed-apps/[id]/jobs/[jobId] artcraft/jobs/[id]");
group("effects", "render probes and preview generation", "GET", "artcraft/capabilities artcraft/preview");
group("effects", "install, jobs or host maintenance", "POST", "artcraft/install artcraft/jobs skill-market sys/cleanup sys/memory-backup sys/update");
group("effects", "filesystem mutations, metadata and audit", "POST", "fs/copy fs/move fs/upload editor/exec");
group("effects", "filesystem removal", "DELETE", "fs/delete");
group("decision", "stable IDs and indeterminate write outcomes", "POST", "fs/mkdir fs/write");

const [header, ...lines] = readFileSync(0, "utf8").trimEnd().split("\n");
assert.equal(header, "method\tpath\tdev_owner\tlinux_cockpit\tdefault_install\tpaired_package_reader\tpaired_mcp_preflight");
assert.equal(lines.length, 210, "review the denominator");
const seen = new Set(), counts = new Map(), output = [];
for (const line of lines) {
  const fields = line.split("\t");
  assert.equal(fields.length, 7);
  const [method, path, owner, , installed, pkg, mcp] = fields;
  const key = method + " " + path;
  assert.ok(!seen.has(key), "duplicate ledger pair " + key);
  seen.add(key);
  assert.equal(installed, "Bun", key);
  assert.equal(pkg, key === "GET /api/v1/sys/packages" ? "Rust+BunAdmission" : "-", key);
  assert.equal(mcp, key === "OPTIONS /mcp" ? "Rust+BunOriginAudit" : "-", key);
  if (owner === "Rust") continue;
  assert.equal(owner, "Bun", key);
  const item = groups.get(key);
  assert.ok(item, "unclassified " + key);
  groups.delete(key);
  counts.set(item.dependency, (counts.get(item.dependency) ?? 0) + 1);
  output.push([method, path, item.dependency, pkg !== "-" ? pkg : mcp, item.reason].join("\t"));
}
assert.deepEqual([...groups.keys()], [], "stale or migrated classifications");
assert.equal(output.length, 178, "review standalone ownership");
console.log(["method\tpath\tdependency\tpaired\treview", ...output].join("\n"));
console.error(Object.fromEntries(counts));
