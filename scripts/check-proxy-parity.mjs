#!/usr/bin/env node
// Parity guard for the two cockpit proxy allowlists.
//
// They must describe the same surface: the dev/preview proxy in
// frontend/svelte/tooling/backend-proxy.mjs and the Rust host policy table in
// rust-shell/crates/mso-shell-core/src/proxy.rs. They drifted once already, and the
// symptom was silent: a UI panel rendered but its data request 404'd, because both
// tables match exact paths and one table simply did not list the child route.
//
// The invariant is deliberately not "the two tables are identical". The Rust host is
// also the entry point for external protocol clients, so it additionally carries
// /mcp, /oauth/*, /a2a/v1 and /.well-known/* with forward_authorization, and the
// browser dev proxy has no reason to expose those. The cockpit surface is /api/* plus
// the /oauth/authorize consent page, and THAT must agree exactly on both sides.
//
// Path families (dynamic segments) are written the same way in both tables: a key
// that ends in "/" in the dev allowlist, and `prefix: true` in the Rust policy.
// /api/oauth/ is the one family that exists on both sides for a static child
// (/api/oauth/[provider]); its /oauth/ sibling stays Rust-only.
//
// Checks, all of which must hold:
//   1. every /api/* path in either table exists in the other (both directions);
//   2. the method set matches for each shared path;
//   3. a path is a family on both sides or on neither;
//   4. every exact (non-family) table path corresponds to a real app/**/route.ts
//      handler, so a stale entry cannot outlive its endpoint;
//   5. every family has at least one real app handler beneath it.
//   6. every handler is classified, including deliberate exclusions from both tables.
//
// A claimed method that the route handler does not export is reported, and fails
// unless the path is in METHOD_WIDENINGS below.
//
// Non-/api protocol paths present only in the Rust table are reported, not failed.
//
// Usage: node scripts/check-proxy-parity.mjs [--verbose]
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** Both tables carry these methods and rust-shell server.rs asserts them, while the
 *  route handler currently exports fewer. Tightening one side alone breaks the other,
 *  so the widening is recorded here with its reason until the route grows the
 *  handler or proxy.rs + server.rs are narrowed together. */
const METHOD_WIDENINGS = new Map([
  ["/api/v1/camoufox/session", "rust server.rs asserts POST/DELETE CSRF guards"],
  ["/api/v1/desktop/containers", "rust server.rs asserts the POST 405 Allow header"],
  ["/api/sw", "the router maps HEAD onto the GET service-worker handler"],
  ["/integrations", "the router maps HEAD onto the GET integration document"],
  ["/integrations/embed", "the router maps HEAD onto the GET integration document"],
  ["/integrations/manager", "the router maps HEAD onto the GET integration document"],
]);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEV_ALLOWLIST = join(ROOT, "frontend/svelte/tooling/backend-proxy.mjs");
const RUST_POLICIES = join(ROOT, "rust-shell/crates/mso-shell-core/src/proxy.rs");
const VERBOSE = process.argv.includes("--verbose");
const HANDLER_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/** App Router directory walk: every route.ts contributes its URL path and exported
 *  methods. No "next" dependency, so this runs from a clean checkout. */
function appRoutes(dir = join(ROOT, "app"), base = "") {
  const found = new Map();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      // Route groups like (marketing) do not contribute a URL segment.
      const segment = /^\(.*\)$/.test(entry.name) ? "" : `/${entry.name}`;
      for (const [path, methods] of appRoutes(full, base + segment)) found.set(path, methods);
    } else if (entry.name === "route.ts") {
      const source = readFileSync(full, "utf8");
      const methods = HANDLER_METHODS.filter((method) =>
        new RegExp(`export\\s+(?:async\\s+)?(?:const|function)\\s+${method}\\b`).test(source));
      found.set(base === "" ? "/" : base, methods);
    }
  }
  return found;
}

/** Cockpit entries are /api/* plus the browser-facing OAuth consent path, which is the
 *  one non-/api route both proxies must forward. Machine protocol paths stay Rust-only. */
function parseDevAllowlist(source) {
  const table = new Map();
  const entry = /^\s*"(\/api[^"]*|\/oauth\/authorize)"\s*:\s*\[([^\]]*)\]/gm;
  for (const match of source.matchAll(entry)) {
    const methods = [...match[2].matchAll(/"([A-Z]+)"/g)].map((m) => m[1]).sort();
    table.set(match[1], { methods, prefix: match[1].endsWith("/") });
  }
  return table;
}

function parseRustPolicies(source) {
  const table = new Map();
  const entry = /RoutePolicy\s*\{\s*path:\s*"([^"]+)"[^}]*?prefix:\s*(true|false)[^}]*?methods:\s*&\[([^\]]*)\]/g;
  for (const match of source.matchAll(entry)) {
    const methods = [...match[3].matchAll(/"([A-Z]+)"/g)].map((m) => m[1]).sort();
    table.set(match[1], { methods, prefix: match[2] === "true" });
  }
  return table;
}

const dev = parseDevAllowlist(readFileSync(DEV_ALLOWLIST, "utf8"));
const rust = parseRustPolicies(readFileSync(RUST_POLICIES, "utf8"));
const app = appRoutes();
// Feed the compiled ownership table without counting implicit HEAD or proxy widenings.
if (process.argv.includes("--explicit-pairs")) {
  for (const [path, methods] of app) {
    for (const method of methods) console.log(method + " " + path);
  }
  process.exit(0);
}

const isCockpitPath = (path) => path.startsWith("/api/") || path === "/oauth/authorize";
const problems = [];
const rustOnlyProtocol = [];

for (const [path, policy] of dev) {
  const other = rust.get(path);
  if (!other) {
    problems.push(`missing from Rust policy table: ${path} (${policy.methods.join(",")})`);
    continue;
  }
  if (policy.prefix !== other.prefix) {
    problems.push(`family mismatch for ${path}: dev prefix=${policy.prefix} rust prefix=${other.prefix}`);
  }
  if (policy.methods.join(",") !== other.methods.join(",")) {
    problems.push(`method mismatch for ${path}: dev=[${policy.methods}] rust=[${other.methods}]`);
  }
}

for (const [path, policy] of rust) {
  if (dev.has(path)) continue;
  // Protocol surfaces reached only by external clients are Rust-only by design.
  if (!isCockpitPath(path)) { rustOnlyProtocol.push(path); continue; }
  problems.push(`missing from dev allowlist: ${path} (${policy.methods.join(",")})`);
}

for (const [path, policy] of rust) {
  if (policy.prefix) {
    const beneath = [...app.entries()].filter(([route]) => route.startsWith(path));
    if (beneath.length === 0) {
      problems.push(`no app route handler exists beneath allowlisted family: ${path}`);
      continue;
    }
    // A family must not claim a method that no child route exports: the dev proxy
    // would forward it and every child would 405.
    const exported = new Set(beneath.flatMap(([, methods]) => methods));
    const missing = policy.methods.filter((method) => !exported.has(method));
    if (missing.length > 0) {
      problems.push(`family ${path} claims methods no child route exports: ${missing.join(",")}`);
    }
    continue;
  }
  const methods = app.get(path);
  if (!methods) {
    problems.push(`no app route handler exists for allowlisted path: ${path}`);
    continue;
  }
  const missing = policy.methods.filter((method) => !methods.includes(method));
  if (missing.length > 0 && !METHOD_WIDENINGS.has(path)) {
    problems.push(`allowlisted methods not exported by ${path}/route.ts: ${missing.join(",")}`);
  } else if (missing.length === 0 && METHOD_WIDENINGS.has(path)) {
    problems.push(`stale method widening for ${path}: the route handler now exports ${policy.methods.join(",")}`);
  }
}

// A route missing from both tables would otherwise look like a successful match.
// Deliberately keep internal, execution, installation and agent-only operations off the UI proxy.
const bunOnly = new Set([
  "/api/internal/socket-policy", "/api/v1/exec/run", "/api/v1/editor/exec",
  "/api/v1/artcraft", "/api/v1/artcraft/capabilities", "/api/v1/artcraft/install", "/api/v1/artcraft/jobs",
]);
for (const path of app.keys()) {
  const covered = rust.has(path) || [...rust].some(([prefix, p]) => p.prefix && path.startsWith(prefix));
  if (!covered && !bunOnly.has(path)) problems.push(`unclassified handler absent from both proxies: ${path}`);
  if (covered && bunOnly.has(path)) problems.push(`Bun-only handler covered by Rust policy: ${path}`);
}
for (const path of bunOnly) {
  if (!app.has(path)) problems.push(`stale Bun-only route: ${path}`);
}

const shared = [...dev.keys()].filter((p) => rust.has(p));
const families = [...dev.values()].filter((policy) => policy.prefix).length;
console.log("proxy allowlist parity");
console.log(`  dev allowlist paths      ${String(dev.size).padStart(4)}`);
console.log(`  rust policy paths        ${String(rust.size).padStart(4)}`);
console.log(`  shared with matching set ${String(shared.length).padStart(4)}`);
console.log(`  path families            ${String(families).padStart(4)}`);
console.log(`  rust-only protocol paths ${String(rustOnlyProtocol.length).padStart(4)}`);
console.log(`  app route handlers       ${String(app.size).padStart(4)}`);

if (VERBOSE) {
  const onlyDev = [...dev.keys()].filter((p) => !rust.has(p));
  if (onlyDev.length) console.log(`  only in dev:  ${onlyDev.join(", ")}`);
  if (rustOnlyProtocol.length) console.log(`  rust-only:    ${rustOnlyProtocol.join(", ")}`);
}

if (problems.length > 0) {
  console.error("");
  for (const problem of problems) console.error(`  FAIL ${problem}`);
  console.error("");
  console.error("proxy-parity: the two cockpit allowlists describe different surfaces.");
  console.error("Add or remove the entry in BOTH tables; never widen one alone.");
  process.exit(1);
}

console.log("proxy-parity: both allowlists describe the same surface.");
