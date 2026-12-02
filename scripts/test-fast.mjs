#!/usr/bin/env node
// Opt-in fast lane: run only "pure" test files with vitest `isolate: false`.
//
// Purity comes from a read-only static scan of each included test file and every
// local module it imports, transitively. A file is pure when nothing it loads
// leaks across test files sharing one worker: no vi.mock/doMock, no vi.stubEnv,
// no process.env write/delete, no fake timers, no process.chdir, no globalThis
// writes, no listening sockets or outbound requests, no subprocesses, and no
// module-level binding that is reassigned or mutated after declaration.
//
// Opt-in only: `bun run test` and `bun run pr:local` keep default isolation.
// Measurements: docs/progress/2026-12-02-test-fast-lane.md
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const IMPURE_RULES = [
  [/\bvi\.(?:mock|doMock|unmock|doUnmock|hoisted)\s*\(/, "vi.mock"],
  [/\bvi\.stubEnv\s*\(/, "vi.stubEnv"],
  [/\bvi\.(?:useFakeTimers|setSystemTime)\s*\(/, "fake-timers"],
  [/\bprocess\.env(?:\.[\w$]+|\[[^\]]+\])\s*=(?!=)/, "process.env-write"],
  [/\bdelete\s+process\.env/, "process.env-delete"],
  [/\bprocess\.chdir\s*\(/, "process.chdir"],
  [/\b(?:globalThis|global)\.[\w$]+\s*=(?!=)/, "global-write"],
  [/\b(?:createServer|net\.connect|net\.createServer)\s*\(/, "network"],
  [/\b(?:http|https)\.request\s*\(|dgram\.createSocket\s*\(/, "network"],
  [/\bnew\s+(?:WebSocket|Server)\s*\(|\.listen\s*\(\s*[0-9]/, "port-listen"],
  // A spawned CLI inherits the filesystem and may bind ports, take locks and
  // write state directories, so the spawning file never shares a worker.
  [
    /\b(?:spawn|spawnSync|execFile|execFileSync|execSync|fork)\s*\(/,
    "subprocess",
  ],
];

const RE_IMPORT =
  /(?:^|\n)\s*(?:import\s[^;]*?from\s*|import\s*|export\s[^;]*?from\s*)["']([^"']+)["']|require\(\s*["']([^"']+)["']\s*\)|import\(\s*["']([^"']+)["']\s*\)/g;
const RE_MODULE_LET = /^(?:export\s+)?let\s+([\w$]+)/;
const RE_MODULE_CONTAINER =
  /^(?:export\s+)?const\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:new\s+(?:Map|Set|WeakMap|WeakSet)\s*(?:<[^>]*>)?\s*\(|\{|\[)/;
const SUFFIXES = [
  "",
  ".ts",
  ".mts",
  ".mjs",
  ".js",
  ".tsx",
  "/index.ts",
  "/index.mjs",
];
const CONTAINER_MUTATORS =
  "push|pop|shift|unshift|splice|sort|reverse|set|add|delete|clear|fill|copyWithin";

const escapeName = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isComment = (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line);

function resolveLocal(spec, fromFile) {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const base = spec.startsWith("@/")
    ? path.join(root, spec.slice(2))
    : path.resolve(root, path.dirname(fromFile), spec);
  for (const suffix of SUFFIXES) {
    const candidate = base + suffix;
    try {
      readFileSync(candidate);
      return path.relative(root, candidate);
    } catch {
      // try the next extension
    }
  }
  return null;
}

// Per-module findings, memoized: ~900 test files share a few hundred modules and
// a transitive scan without this cache re-reads them thousands of times.
const moduleCache = new Map();

function localReasons(file) {
  const cached = moduleCache.get(file);
  if (cached) return cached;
  const reasons = new Set();
  moduleCache.set(file, reasons); // provisional entry also breaks import cycles

  let text;
  try {
    text = readFileSync(path.join(root, file), "utf8");
  } catch {
    reasons.add("unreadable");
    return reasons;
  }

  for (const [re, label] of IMPURE_RULES) if (re.test(text)) reasons.add(label);
  scanModuleBindings(text.split("\n"), reasons);
  for (const match of text.matchAll(RE_IMPORT)) {
    const spec = match[1] ?? match[2] ?? match[3];
    const resolved = spec && resolveLocal(spec, file);
    if (resolved)
      for (const reason of localReasons(resolved)) reasons.add(reason);
  }
  return reasons;
}

function scanModuleBindings(lines, reasons) {
  const mutatedElsewhere = (name, index, build) => {
    const re = build(escapeName(name));
    return lines.some(
      (line, at) => at !== index && !isComment(line) && re.test(line),
    );
  };

  for (const [index, line] of lines.entries()) {
    const asLet = RE_MODULE_LET.exec(line);
    if (
      asLet &&
      mutatedElsewhere(
        asLet[1],
        index,
        (n) => new RegExp(`(?:^|[^.\\w$])${n}\\s*=(?!=)`),
      )
    ) {
      reasons.add("module-mutable-let");
      return;
    }
  }
  for (const [index, line] of lines.entries()) {
    const asContainer = RE_MODULE_CONTAINER.exec(line);
    if (!asContainer) continue;
    const reassigned = mutatedElsewhere(
      asContainer[1],
      index,
      (n) =>
        new RegExp(
          `(?:^|[^.\\w$])${n}\\s*(?:\\[[^\\]]*\\]\\s*=|\\.\\w+\\s*=(?!=))` +
            `|(?:^|[^.\\w$])${n}\\.(?:${CONTAINER_MUTATORS})\\s*\\(`,
        ),
    );
    if (reassigned) {
      reasons.add("module-mutable-const");
      return;
    }
  }
}

export function classify(file) {
  return [...localReasons(file)];
}

export function listIncludedFiles() {
  const vitestCli = path.join(root, "node_modules", "vitest", "vitest.mjs");
  const out = execFileSync(
    process.execPath,
    [vitestCli, "list", "--filesOnly"],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function partition(files) {
  const pure = [];
  const impure = [];
  for (const file of files) {
    const reasons = classify(file);
    if (reasons.length === 0) pure.push(file);
    else impure.push({ file, reasons });
  }
  return { pure, impure };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = process.argv.slice(2);
  const { pure, impure } = partition(listIncludedFiles());

  if (args.includes("--list")) {
    const payload = args.includes("--json")
      ? JSON.stringify({ pure, impure }, null, 2)
      : pure.join("\n");
    process.stdout.write(`${payload}\n`);
    console.error(
      `test:fast: ${pure.length} pure / ${pure.length + impure.length} included files`,
    );
    process.exit(0);
  }

  if (pure.length === 0) {
    console.error("test:fast: no pure files found");
    process.exit(1);
  }

  const started = process.hrtime.bigint();
  const vitestCli = path.join(root, "node_modules", "vitest", "vitest.mjs");
  const run = spawnSync(
    process.execPath,
    [vitestCli, "run", "--isolate=false", "--reporter=dot", ...pure],
    { cwd: root, stdio: "inherit", env: process.env },
  );
  const elapsed = Number(process.hrtime.bigint() - started) / 1e9;
  console.error(
    `test:fast: ${pure.length} pure files, isolate=false, ${elapsed.toFixed(1)}s, exit ${run.status}`,
  );
  process.exit(run.status ?? 1);
}
