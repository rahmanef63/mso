import { readFileSync, statSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve as pathResolve } from "node:path";

// `.svelte` is a first-class source kind: the Svelte 5 shell is the only UI runtime now, so a
// cycle that runs through a component's `<script>` block is just as real as one through a `.ts`
// module. Svelte also allows `import()` inside markup expressions, which is why the whole file
// is scanned even though plain `import` statements only ever appear in `<script>`.
export const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mjs", ".js", ".svelte"];
const IMPORT_RE = /(?:^|[\s;])(?:(import\s+type\s+[^"']*?from\s+["']([^"']+)["'])|(export\s+type\s+[^"']*?from\s+["']([^"']+)["'])|(export\s*\*\s*from\s+["']([^"']+)["'])|(export\s*\{[^}]*\}\s*from\s+["']([^"']+)["'])|(import\s+[^"']*?from\s+["']([^"']+)["'])|(import\s*["']([^"']+)["']))/g;
// Consume a script or style as one block. HTML comment markers inside its
// strings are data, while a commented-out script never reaches the scanner.
const SVELTE_BLOCK = new RegExp("<!--.*?-->|<(script|style)\\b[^>]*>(.*?)</\\1\\s*>", "gis");

export function walkSource(root, dirs = ["frontend", "lib"], extensions = [".ts", ".tsx"]) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "build" || entry.name === ".svelte-kit") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (extensions.some((ext) => full.endsWith(ext))) out.push(full);
    }
  };
  for (const dir of dirs) walk(join(root, dir));
  return out;
}

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile();
function tryResolve(base, extensions) {
  if (isFile(base)) return base;
  for (const ext of extensions) if (isFile(base + ext)) return base + ext;
  for (const ext of extensions) if (isFile(join(base, "index" + ext))) return join(base, "index" + ext);
  return null;
}

// `$lib/` is SvelteKit's alias for `frontend/svelte/src/lib`. Resolving it is what lets a
// component's imports join the same graph as the `.ts` modules it depends on.
export function resolveImport(root, from, spec, extensions = SOURCE_EXTENSIONS) {
  if (spec.startsWith("$lib/")) return tryResolve(join(root, "frontend/svelte/src/lib", spec.slice(5)), extensions);
  if (spec.startsWith("@/features/")) return tryResolve(join(root, "frontend/slices", spec.slice(11)), extensions);
  if (spec.startsWith("@/")) {
    const svelteKit = tryResolve(join(root, "frontend/svelte/src", spec.slice(2)), extensions);
    return svelteKit ?? tryResolve(join(root, spec.slice(2)), extensions);
  }
  if (spec.startsWith(".")) return tryResolve(pathResolve(dirname(from), spec), extensions);
  return null;
}

export function svelteParts(source) {
  const scripts = [];
  const markup = source.replace(SVELTE_BLOCK, (_, tag, body) => {
    if (tag?.toLowerCase() === "script") scripts.push(body);
    return "\n";
  });
  return { script: scripts.join("\n"), markup };
}

export function scriptBlocks(source) {
  return svelteParts(source).script;
}

export function importsFromSource(source, file = "") {
  // A component's executable imports live in its script block. Scanning the markup too keeps
  // dynamic `import()` calls in expressions visible, at the cost of a few extra edges.
  const parts = file.endsWith(".svelte") ? svelteParts(source) : null;
  const body = parts?.script ?? source;
  const rows = [];
  for (const match of body.matchAll(IMPORT_RE)) {
    const spec = match[2] ?? match[4] ?? match[6] ?? match[8] ?? match[10] ?? match[12];
    if (!spec) continue;
    const kind = match[1] || match[3] || match[5] || match[7] ? "type" : "value";
    rows.push({ spec, kind });
  }
  if (parts) {
    const expressions = body + "\n" + parts.markup;
    for (const match of expressions.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) {
      if (!rows.some((row) => row.spec === match[1])) rows.push({ spec: match[1], kind: "value" });
    }
  }
  return rows;
}

export function isPureBarrel(source) {
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\n)\s*\/\/[^\n]*/g, "");
  if (/(^|\n)\s*import\s+(?!type\b)(?![\s]*["'])/.test(clean)) return false;
  return !/(^|\n)\s*(?:const|let|var|function|class|if|for|while|switch|return|throw|await|async\s+function)\b/.test(clean);
}

export function buildImportGraph(root, options = {}) {
  const dirs = options.dirs ?? ["frontend", "lib"];
  const extensions = options.extensions ?? [".ts", ".tsx", ".svelte"];
  const files = walkSource(root, dirs, extensions);
  const graph = new Map(), barrel = new Map(), imports = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    // A component always renders markup, so it can never be a pure re-export barrel: a cycle
    // through it is a real value cycle even when its script block only imports.
    barrel.set(file, file.endsWith(".svelte") ? false : isPureBarrel(source));
    const edges = new Map();
    for (const row of importsFromSource(source, file)) {
      const target = resolveImport(root, file, row.spec, extensions);
      imports.push({ from: file, to: target, spec: row.spec, kind: row.kind });
      if (!target || target === file) continue;
      if (edges.get(target) !== "value") edges.set(target, row.kind);
    }
    graph.set(file, edges);
  }
  return { files, graph, barrel, imports };
}

export function findCycles(graph, barrel) {
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map(), stack = [], cycles = [], seen = new Set();
  const canonical = (ring) => {
    const body = ring.slice(0, -1);
    const variants = body.map((_, i) => [...body.slice(i), ...body.slice(0, i)].join("|"));
    return variants.sort()[0] ?? "";
  };
  const dfs = (node) => {
    color.set(node, GRAY); stack.push(node);
    for (const [next] of graph.get(node) ?? []) {
      const state = color.get(next) ?? WHITE;
      if (state === GRAY) {
        const index = stack.indexOf(next);
        if (index < 0) continue;
        const ring = stack.slice(index).concat(next), key = canonical(ring);
        if (seen.has(key)) continue;
        seen.add(key);
        let anyType = false;
        for (let k = index; k < stack.length; k += 1)
          if (graph.get(stack[k])?.get(stack[k + 1] ?? next) === "type") anyType = true;
        cycles.push({ ring, kind: anyType || barrel.get(next) ? "type" : "value" });
      } else if (state === WHITE) dfs(next);
    }
    stack.pop(); color.set(node, BLACK);
  };
  for (const file of graph.keys()) if ((color.get(file) ?? WHITE) === WHITE) dfs(file);
  return cycles;
}

export const rel = (root, file) => relative(root, file).replaceAll("\\", "/");
