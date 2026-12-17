// Pure-code preview engine: zero subprocess spawns; JS/TS + sharp only.
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { assertSafeFileName, atomicWriteJson, sha256File } from "./paths";
import type { ArtCraftArtifactRef, PreviewRenderKind } from "./types";
export type PureCodeInput = { action: string; inputPath?: string; outputPath?: string; params?: Record<string, unknown> };
export type PureCodeTable = { columns: string[]; rows: string[][]; totalRows: number; truncated: boolean };
export type PureCodeResult = { kind: PreviewRenderKind; outputPath?: string; artifacts?: ArtCraftArtifactRef[]; table?: PureCodeTable; textPreview?: string; sanitizedSvg?: string; summary: string; data?: Record<string, unknown> };

export function sanitizeSvgMarkup(raw: string): { svg: string; stripped: string[] } {
  const stripped = new Set<string>();
  let svg = raw;
  const cut = (re: RegExp, label: string) => { svg = svg.replace(re, () => { stripped.add(label); return ""; }); };
  for (const [tag, label] of [["script", "<script>"], ["foreignobject", "<foreignObject>"], ["iframe", "<iframe>"], ["object", "<object>"], ["embed", "<embed>"]]) cut(new RegExp(`<\\s*${tag}\\b[^>]*\\/>|<\\s*${tag}\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*${tag}\\s*>`, "gi"), label);
  for (const [tag, label] of [["link", "<link>"], ["meta", "<meta>"]]) cut(new RegExp(`<\\s*${tag}\\b[^>]*>`, "gi"), label);
  cut(/[\s/]on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "event-handler");
  const attrRe = /[\s/](?:[a-z0-9-]+:)?[a-z0-9-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
  svg = svg.replace(attrRe, (attr) => {
    const scheme = attr.match(/(javascript|vbscript)\s*:|data\s*:\s*text\/html/i);
    if (scheme) { const s = scheme[0].toLowerCase(); stripped.add(s.startsWith("data") ? "data:text/html-uri" : s.startsWith("v") ? "vbscript-uri" : "javascript-uri"); return ""; }
    if (/^[\s/](?:xlink:)?href\s*=\s*["']?\s*(?:https?:)?\/\//i.test(attr)) { stripped.add("external-href"); return ""; }
    return attr;
  });
  svg = svg.replace(/(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/gi, () => { stripped.add("dangerous-uri"); return ""; });
  return { svg: svg.trim(), stripped: [...stripped] };
}

export function parseCsvPaginated(text: string, opts: { delimiter?: string; page?: number; pageSize?: number; maxRows?: number } = {}): { columns: string[]; rows: string[][]; totalRows: number; page: number; pageSize: number; truncated: boolean } {
  const delimiter = opts.delimiter ?? ",";
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const pageSize = Math.min(1000, Math.max(1, Math.floor(opts.pageSize ?? 100)));
  const maxRows = Math.max(1, Math.floor(opts.maxRows ?? 5000));
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let header: string[] | null = null, totalRows = 0, field = "", inQuotes = false;
  const stored: string[][] = [];
  let row: string[] = [];
  const commit = () => {
    if (row.length === 1 && row[0] === "") { row = []; return; }
    if (!header) header = row; else { totalRows++; if (stored.length < maxRows) stored.push(row); }
    row = [];
  };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) { if (ch === '"') { if (input[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; } else field += ch; continue; }
    if (ch === '"' && field.length === 0) { inQuotes = true; continue; }
    if (ch === delimiter) { row.push(field); field = ""; continue; }
    if (ch === "\r" || ch === "\n") { if (ch === "\r" && input[i + 1] === "\n") i++; row.push(field); field = ""; commit(); continue; }
    field += ch;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); commit(); }
  const start = (page - 1) * pageSize;
  return { columns: header ?? [], rows: stored.slice(start, start + pageSize), totalRows, page, pageSize, truncated: totalRows > stored.length };
}

const act = (input: PureCodeInput) => input.action.trim().toLowerCase();
const needInput = (input: PureCodeInput) => { if (!input.inputPath) throw new Error("inputPath is required"); return input.inputPath; };
const extOf = (p?: string): string => (p ? path.extname(p).slice(1).toLowerCase() : "");
const MIME: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", csv: "text/csv", tsv: "text/tab-separated-values", json: "application/json", txt: "text/plain", md: "text/markdown", eml: "message/rfc822" };
async function readTextBounded(filePath: string, maxBytes = 512 * 1024): Promise<{ text: string; bytes: number; truncated: boolean }> {
  const handle = await fs.open(filePath, "r");
  try { const stat = await handle.stat(); const size = Math.min(stat.size, maxBytes); const buf = Buffer.alloc(size); const { bytesRead } = await handle.read(buf, 0, size, 0); return { text: buf.subarray(0, bytesRead).toString("utf8"), bytes: stat.size, truncated: stat.size > maxBytes }; } finally { await handle.close(); }
}
async function artifactFor(filePath: string, kind: PreviewRenderKind, meta: { width?: number; height?: number } = {}): Promise<ArtCraftArtifactRef> {
  const stat = await fs.stat(filePath);
  return { fileName: assertSafeFileName(path.basename(filePath)), mimeType: MIME[extOf(filePath)] ?? "application/octet-stream", sizeBytes: stat.size, sha256: await sha256File(filePath), kind, ...(meta.width ? { width: meta.width } : {}), ...(meta.height ? { height: meta.height } : {}) };
}
function queryJson(value: unknown, query: string): unknown {
  let cur: unknown = value;
  for (const part of query.trim().replace(/^\$\.?/, "").replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)) {
    if (cur === null || typeof cur !== "object") throw new Error(`JSON query path not found: ${query}`);
    if (Array.isArray(cur)) { const idx = Number(part); if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) throw new Error(`JSON query path not found: ${query}`); cur = cur[idx]; }
    else { if (!Object.prototype.hasOwnProperty.call(cur, part)) throw new Error(`JSON query path not found: ${query}`); cur = (cur as Record<string, unknown>)[part]; }
  }
  return cur;
}

async function handleCsv(input: PureCodeInput, format: string): Promise<PureCodeResult> {
  const action = act(input);
  if (!["inspect", "preview", "filter"].includes(action)) throw new Error(`Unsupported ${format} action: ${input.action}`);
  const { text } = await readTextBounded(needInput(input));
  const p = input.params ?? {};
  const delimiter = format === "tsv" ? "\t" : typeof p.delimiter === "string" ? p.delimiter : ",";
  const page = typeof p.page === "number" ? p.page : 1, pageSize = typeof p.pageSize === "number" ? p.pageSize : 100;
  if (action === "filter") {
    const parsed = parseCsvPaginated(text, { delimiter, page: 1, pageSize: 5000, maxRows: 5000 });
    let rows = parsed.rows;
    const column = p.column, needle = p.contains ?? p.query, equals = p.equals ?? p.value;
    if (column !== undefined) {
      const idx = typeof column === "number" ? column : parsed.columns.indexOf(String(column));
      if (idx < 0) throw new Error(`CSV column not found: ${String(column)}`);
      rows = equals !== undefined ? rows.filter((r) => r[idx] === String(equals)) : needle !== undefined ? rows.filter((r) => (r[idx] ?? "").includes(String(needle))) : rows;
    } else if (needle !== undefined || equals !== undefined) {
      const term = String(needle ?? equals);
      rows = rows.filter((r) => (equals !== undefined && needle === undefined ? r.includes(term) : r.some((c) => c.includes(term))));
    }
    const pg = Math.max(1, Math.floor(page)), size = Math.min(1000, Math.max(1, Math.floor(pageSize)));
    return { kind: "table", table: { columns: parsed.columns, rows: rows.slice((pg - 1) * size, pg * size), totalRows: rows.length, truncated: parsed.truncated }, summary: `Filtered ${format.toUpperCase()} (${rows.length} matching rows of ${parsed.totalRows}).`, data: { format, matchingRows: rows.length, totalRows: parsed.totalRows, page: pg, pageSize: size } };
  }
  const parsed = parseCsvPaginated(text, { delimiter, page, pageSize });
  return { kind: "table", table: { columns: parsed.columns, rows: parsed.rows, totalRows: parsed.totalRows, truncated: parsed.truncated }, summary: `${action === "inspect" ? "Inspected" : "Previewed"} ${format.toUpperCase()} (${parsed.totalRows} rows, ${parsed.columns.length} columns).`, data: { format, page: parsed.page, pageSize: parsed.pageSize } };
}

async function handleJson(input: PureCodeInput): Promise<PureCodeResult> {
  const action = act(input);
  if (!["inspect", "preview", "format", "query"].includes(action)) throw new Error(`Unsupported JSON action: ${input.action}`);
  const { text, bytes, truncated } = await readTextBounded(needInput(input), 2 * 1024 * 1024);
  if (truncated) throw new Error("JSON input exceeds bounded read limit");
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch (e) { throw new Error(`Invalid JSON: ${(e as Error).message}`); }
  const p = input.params ?? {};
  if (action === "query") {
    const q = typeof p.path === "string" ? p.path : typeof p.query === "string" ? p.query : "";
    if (!q) throw new Error("JSON query requires params.path or params.query");
    const value = queryJson(parsed, q), rendered = JSON.stringify(value, null, 2) ?? "undefined";
    return { kind: "text", textPreview: rendered.slice(0, 8000), summary: `JSON query ${q} resolved.`, data: { path: q, value } };
  }
  const pretty = JSON.stringify(parsed, null, 2) ?? "null";
  if (action === "format" && input.outputPath) {
    await atomicWriteJson(input.outputPath, parsed);
    const artifact = await artifactFor(input.outputPath, "text");
    return { kind: "text", outputPath: input.outputPath, artifacts: [artifact], textPreview: pretty.slice(0, 2000), summary: `Formatted JSON written (${artifact.sizeBytes} bytes).`, data: { bytes: artifact.sizeBytes } };
  }
  if (action === "format") return { kind: "text", textPreview: pretty.slice(0, 8000), summary: `Formatted JSON (${pretty.length} chars); no outputPath provided.` };
  const rootType = Array.isArray(parsed) ? "array" : parsed === null ? "null" : typeof parsed;
  const keys = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.keys(parsed) : [];
  const data: Record<string, unknown> = { rootType, bytes, ...(Array.isArray(parsed) ? { length: parsed.length } : {}), ...(keys.length ? { keys: keys.slice(0, 50) } : {}) };
  return { kind: "text", textPreview: pretty.slice(0, 8000), summary: `${action === "inspect" ? "Inspected" : "Previewed"} JSON (${rootType}${keys.length ? `, ${keys.length} keys` : ""}).`, data };
}

async function handleSvg(input: PureCodeInput): Promise<PureCodeResult> {
  const action = act(input);
  if (!["inspect", "preview", "sanitize"].includes(action)) throw new Error(`Unsupported SVG action: ${input.action}`);
  const { text, bytes, truncated } = await readTextBounded(needInput(input), 2 * 1024 * 1024);
  if (truncated) throw new Error("SVG input exceeds bounded read limit");
  const { svg, stripped } = sanitizeSvgMarkup(text);
  if (action === "sanitize" && input.outputPath) {
    await fs.mkdir(path.dirname(input.outputPath), { recursive: true });
    await fs.writeFile(input.outputPath, svg, { mode: 0o600 });
    const artifact = await artifactFor(input.outputPath, "svg");
    return { kind: "svg", outputPath: input.outputPath, artifacts: [artifact], sanitizedSvg: svg, summary: `Sanitized SVG written (${stripped.length} threat categories stripped).`, data: { stripped, bytes } };
  }
  return { kind: "svg", sanitizedSvg: svg, textPreview: svg.slice(0, 4000), summary: `${action === "sanitize" ? "Sanitized" : "Inspected"} SVG (${bytes} bytes; ${stripped.length} threat categories stripped).`, data: { bytes, stripped } };
}

async function handleRaster(input: PureCodeInput, ext: string): Promise<PureCodeResult> {
  const action = act(input);
  if (!["resize", "thumbnail", "convert", "preview", "inspect"].includes(action)) throw new Error(`Unsupported image action: ${input.action}`);
  const inputPath = needInput(input);
  const meta = await sharp(inputPath, { failOn: "none" }).metadata(), stat = await fs.stat(inputPath);
  const metaData = { width: meta.width ?? null, height: meta.height ?? null, format: meta.format ?? null, bytes: stat.size };
  if (action === "inspect") return { kind: "image", summary: `Inspected ${meta.format ?? ext} image (${meta.width ?? 0}x${meta.height ?? 0}).`, data: metaData };
  if (!input.outputPath) {
    if (action === "preview") return { kind: "image", summary: `Preview metadata for image (${meta.width ?? 0}x${meta.height ?? 0}).`, data: metaData };
    throw new Error(`outputPath is required for image ${action}`);
  }
  const p = input.params ?? {};
  const maxLong = Math.max(1, Math.min(1920, Math.floor(typeof p.longEdge === "number" ? p.longEdge : typeof p.maxPx === "number" ? p.maxPx : action === "thumbnail" ? 320 : 1920)));
  const rw = typeof p.width === "number" ? Math.floor(p.width) : undefined, rh = typeof p.height === "number" ? Math.floor(p.height) : undefined;
  let width = maxLong, height = maxLong;
  if (rw || rh) {
    const srcW = meta.width ?? 1, srcH = meta.height ?? 1;
    let tw = rw ?? Math.max(1, Math.round(((rh ?? srcH) * srcW) / srcH)), th = rh ?? Math.max(1, Math.round(((rw ?? srcW) * srcH) / srcW));
    const long = Math.max(tw, th);
    if (long > maxLong) { const scale = maxLong / long; tw = Math.max(1, Math.floor(tw * scale)); th = Math.max(1, Math.floor(th * scale)); }
    width = tw; height = th;
  }
  let fmt = action === "convert" && typeof p.format === "string" ? p.format.toLowerCase() : extOf(input.outputPath);
  if (!fmt) fmt = meta.format ?? "png";
  if (fmt === "jpg") fmt = "jpeg";
  if (!["png", "jpeg", "webp"].includes(fmt)) throw new Error(`Unsupported output image format: ${fmt}`);
  await fs.mkdir(path.dirname(input.outputPath), { recursive: true });
  let pipeline = sharp(inputPath, { failOn: "none" }).rotate().resize({ width, height, fit: "inside", withoutEnlargement: true });
  pipeline = fmt === "jpeg" ? pipeline.jpeg({ quality: 85 }) : fmt === "webp" ? pipeline.webp({ quality: 85 }) : pipeline.png();
  const info = await pipeline.toFile(input.outputPath);
  const artifact = await artifactFor(input.outputPath, "image", { width: info.width, height: info.height });
  return { kind: "image", outputPath: input.outputPath, artifacts: [artifact], summary: `${action === "convert" ? "Converted" : "Resized"} image to ${info.width}x${info.height} (long-edge cap <=${maxLong}px).`, data: { width: info.width, height: info.height, format: info.format, cappedAtPx: maxLong } };
}

async function handleText(input: PureCodeInput, format: string): Promise<PureCodeResult> {
  const action = act(input);
  if (!["inspect", "preview"].includes(action)) throw new Error(`Unsupported ${format} action: ${input.action}`);
  const { text, bytes, truncated } = await readTextBounded(needInput(input));
  if (format === "eml") {
    const parts = text.split(/\r?\n\r?\n/), headerBlock = parts.shift() ?? "", headers: Record<string, string> = {};
    for (const line of headerBlock.split(/\r?\n/)) {
      const idx = line.indexOf(":");
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      if (!["from", "to", "subject", "date"].includes(key)) continue;
      const val = line.slice(idx + 1).trim();
      headers[key] = headers[key] ? `${headers[key]}, ${val}` : val;
    }
    const { svg: safeBody, stripped } = sanitizeSvgMarkup(parts.join("\n\n"));
    return { kind: "text", textPreview: safeBody.slice(0, 8000), summary: `Parsed EML headers (From: ${headers.from ?? "unknown"}; Subject: ${headers.subject ?? "none"}).`, data: { from: headers.from ?? null, to: headers.to ?? null, subject: headers.subject ?? null, date: headers.date ?? null, stripped, bytes, truncated } };
  }
  return { kind: "text", textPreview: text.slice(0, 8000), summary: `${action === "inspect" ? "Inspected" : "Previewed"} ${format.toUpperCase()} text (${bytes} bytes${truncated ? ", truncated" : ""}).`, data: { bytes, truncated, lines: text.split(/\r?\n/).length, characters: text.length } };
}

export async function runPureCodeOperation(input: PureCodeInput): Promise<PureCodeResult> {
  const action = input.action.trim().toLowerCase();
  if (!action) throw new Error("action is required");
  const inputPath = needInput(input), ext = extOf(inputPath);
  if (action === "preview" && ["wav", "mp3", "ogg"].includes(ext)) {
    const artifact = await artifactFor(inputPath, "audio");
    return { kind: "audio", artifacts: [{ ...artifact, fileName: `audio.${ext}` }], summary: "Browser-native audio preview." };
  }
  if (ext === "csv" || ext === "tsv") return handleCsv(input, ext);
  if (ext === "json") return handleJson(input);
  if (ext === "svg") return handleSvg(input);
  if (["png", "jpg", "jpeg", "webp"].includes(ext)) return handleRaster(input, ext);
  if (ext === "txt" || ext === "md" || ext === "eml") return handleText(input, ext);
  throw new Error(`Unsupported pure-code format: ${ext || "(none)"}`);
}
