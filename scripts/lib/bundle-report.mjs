import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, brotliCompressSync, constants } from 'node:zlib';

// MSO ships one UI runtime: the Svelte 5 static build in `frontend/svelte/build`. There is no
// `.next` fallback branch any more — a stale Next build directory on an old checkout must not
// be able to satisfy the budget, so a missing Svelte build is an error, not a downgrade.

const sum = rows => ({ files: rows.length, bytes: rows.reduce((n, r) => n + r.bytes, 0),
  gzip: rows.reduce((n, r) => n + r.gzip, 0), brotli: rows.reduce((n, r) => n + r.brotli, 0) });

// Markers that mean an optional heavy engine got dragged into the eager shell graph. They are
// engine runtime strings, not package names, so a bundled-but-lazy engine does not trip them.
const HEAVY_SIGNATURES = {
  Konva: 'Konva error',
  Xterm: 'xterm-screen',
  ONNX: 'ort-wasm-simd-threaded',
  Monaco: 'monaco-editor',
};

function readAsset(baseDir, file) {
  const resolved = path.resolve(baseDir, file);
  if (!resolved.startsWith(baseDir + path.sep)) throw new Error('Bundle asset escaped static build root');
  return fs.readFileSync(resolved);
}

function measureFiles(baseDir, relPaths, sources) {
  return [...new Set(relPaths)].map(file => {
    const data = sources?.get(file) ?? readAsset(baseDir, file);
    sources?.set(file, data);
    return {
      path: file,
      bytes: data.length,
      gzip: gzipSync(data).length,
      brotli: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }).length,
    };
  });
}

const SVELTE_BUILD = 'frontend/svelte/build';
const IMMUTABLE = '_app/immutable/';

/** Assets the browser loads before the app shell can render, read from the emitted index.html. */
function entryRefs(html) {
  const attrs = [...html.matchAll(/(?:href|src)=["']\/?(_app\/immutable\/[^"']+)["']/g)].map(m => m[1]);
  const dynamic = [...html.matchAll(/import\(["']\/?(_app\/immutable\/[^"']+)["']\)/g)].map(m => m[1]);
  return [...new Set([...attrs, ...dynamic])];
}

/**
 * One hop of static imports from each eager entry chunk. SvelteKit preloads chunks but emits
 * their CSS as a relative sibling reference inside the chunk, so this is where the eager shell
 * stylesheet comes from; without it the CSS budget would silently measure nothing.
 */
function staticRefs(source, relPath) {
  const dir = path.posix.dirname(relPath);
  const rows = [];
  for (const match of source.matchAll(/["'](\.{1,2}\/[^"']+\.(?:js|css|woff2?))["']/g)) {
    const joined = path.posix.normalize(path.posix.join(dir, match[1]));
    if (joined.startsWith(IMMUTABLE)) rows.push(joined);
  }
  return rows;
}

export function readBundleReport(root = process.cwd()) {
  const build = path.resolve(root, SVELTE_BUILD);
  const indexPath = path.join(build, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Missing ${SVELTE_BUILD}/index.html; run \`bun run svelte:build\` before reading a bundle budget`);
  }
  const html = fs.readFileSync(indexPath, 'utf8');
  const refs = entryRefs(html);
  const jsRefs = refs.filter(p => p.endsWith('.js') || p.endsWith('.mjs'));
  if (!jsRefs.length) throw new Error(`Missing Svelte shell entry chunks in ${SVELTE_BUILD}/index.html`);

  const eagerJs = new Set(jsRefs);
  const eagerCss = new Set(refs.filter(p => p.endsWith('.css')));
  const fonts = new Set(refs.filter(p => /\.woff2?$/.test(p)));
  // Each entry is also an eager chunk. Read and compress each unique file once.
  const sources = new Map();
  for (const rel of jsRefs) {
    const data = readAsset(build, rel);
    sources.set(rel, data);
    for (const ref of staticRefs(data.toString('utf8'), rel)) {
      if (ref.endsWith('.css')) eagerCss.add(ref);
      else if (/\.woff2?$/.test(ref)) fonts.add(ref);
      else eagerJs.add(ref);
    }
  }

  const chunks = measureFiles(build, eagerJs, sources);
  const entries = new Set(jsRefs);
  const entry = chunks.filter(row => entries.has(row.path));
  const styles = measureFiles(build, [...eagerCss]);
  const fontFiles = measureFiles(build, [...fonts]);
  const contents = [...sources.values()];
  const initialHeavyModules = Object.entries(HEAVY_SIGNATURES)
    .filter(([, marker]) => contents.some(text => text.includes(marker)))
    .map(([name]) => name);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'frontend/svelte/package.json'), 'utf8'));

  return {
    schemaVersion: 2,
    runtimeKind: 'svelte5',
    svelte: pkg.devDependencies?.svelte ?? 'unknown',
    measurement: 'Eager SvelteKit entry chunks, their one-hop static imports, and the stylesheets they reference. Lazy app slices load on window open and are not counted. Compression is estimated, not network transfer.',
    initial: sum(chunks),
    entry: sum(entry),
    runtime: sum(entry),
    css: sum(styles),
    fonts: sum(fontFiles),
    polyfills: [],
    initialHeavyModules,
    chunks,
    styles,
    fontFiles,
  };
}

export function bundleViolations(report, budget) {
  const failures = [];
  const validBytes = value => Number.isFinite(value) && value >= 0;
  if (!budget?.gzipBytes || !Object.keys(budget.gzipBytes).length) return ['Missing gzip bundle budgets'];
  for (const [name, cap] of Object.entries(budget.gzipBytes)) {
    if (!validBytes(cap)) failures.push(`${name}: invalid budget`);
    if (!validBytes(report?.[name]?.gzip)) failures.push(`${name}: missing measurement`);
    else if (validBytes(cap) && report[name].gzip > cap) failures.push(`${name}: ${report[name].gzip} gzip bytes > ${cap}`);
  }
  if (!validBytes(budget.preloadedFontBytes)) failures.push('preloaded fonts: invalid budget');
  if (!validBytes(report?.fonts?.bytes)) failures.push('preloaded fonts: missing measurement');
  else if (validBytes(budget.preloadedFontBytes) && report.fonts.bytes > budget.preloadedFontBytes) failures.push(`preloaded fonts: ${report.fonts.bytes} > ${budget.preloadedFontBytes}`);
  if (!Array.isArray(report?.initialHeavyModules)) failures.push('Missing eager engine scan');
  else for (const name of report.initialHeavyModules) failures.push(`${name} runtime leaked into the eager shell graph`);
  return failures;
}
