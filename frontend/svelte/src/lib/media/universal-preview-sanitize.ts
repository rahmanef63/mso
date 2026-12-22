// Strict allowlist SVG serializer and Universal Preview table/status helpers.
const SAFE_TAGS = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "defs", "lineargradient", "radialgradient", "stop", "clippath",
  "mask", "pattern", "title", "desc", "symbol", "use", "a", "image",
]);
const DROP_SUBTREE_TAGS = new Set(["script", "foreignobject", "iframe", "object", "embed", "style"]);
const SAFE_ATTRS = new Set([
  "xmlns", "xmlns:xlink", "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2",
  "cx", "cy", "r", "rx", "ry", "d", "points", "fill", "fill-opacity", "fill-rule",
  "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "opacity", "transform", "id", "class", "offset", "stop-color",
  "stop-opacity", "font-family", "font-size", "font-weight", "text-anchor",
  "preserveaspectratio", "clip-path", "mask", "gradientunits", "gradienttransform",
]);
const URL_ATTRS = new Set(["href", "xlink:href"]);
const SAFE_FRAGMENT = /^#[a-zA-Z0-9._-]+$/;

/** Source text is already XML: keep the predefined and numeric entities, or "R&amp;D" shows as "R&amp;amp;D". */
const BARE_AMP = /&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-fA-F]{1,6});)/g;

function escapeAttr(val: string): string {
  return val.replace(BARE_AMP, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeText(val: string): string {
  return val.replace(BARE_AMP, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function parseAttributes(src: string): string {
  let i = 0;
  const out: string[] = [];
  while (i < src.length) {
    while (i < src.length && (isSpace(src[i]!) || src[i] === "/")) i += 1;
    if (i >= src.length) break;
    const nameStart = i;
    while (i < src.length && !isSpace(src[i]!) && src[i] !== "=" && src[i] !== "/") i += 1;
    const rawName = src.slice(nameStart, i);
    const lowerName = rawName.toLowerCase();
    while (i < src.length && isSpace(src[i]!)) i += 1;
    let value = "";
    if (src[i] === "=") {
      i += 1;
      while (i < src.length && isSpace(src[i]!)) i += 1;
      const quote = src[i];
      if (quote === '"' || quote === "'") {
        i += 1;
        const valStart = i;
        while (i < src.length && src[i] !== quote) i += 1;
        value = src.slice(valStart, i);
        if (i < src.length) i += 1;
      } else {
        const valStart = i;
        while (i < src.length && !isSpace(src[i]!) && src[i] !== ">") i += 1;
        value = src.slice(valStart, i);
      }
    }
    if (!rawName || lowerName.startsWith("on")) continue;
    if (URL_ATTRS.has(lowerName)) {
      const trimmed = value.trim();
      if (SAFE_FRAGMENT.test(trimmed)) out.push(`${rawName}="${escapeAttr(trimmed)}"`);
      continue;
    }
    if (SAFE_ATTRS.has(lowerName)) out.push(`${rawName}="${escapeAttr(value)}"`);
  }
  return out.length > 0 ? ` ${out.join(" ")}` : "";
}

function findTagEnd(raw: string, start: number): number {
  let quote = "";
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function sanitizePreviewSvg(raw: string): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const out: string[] = [];
  let dropDepth = 0;
  let i = 0;
  while (i < raw.length) {
    const lt = raw.indexOf("<", i);
    if (lt < 0) {
      if (dropDepth === 0) out.push(escapeText(raw.slice(i)));
      break;
    }
    if (lt > i && dropDepth === 0) out.push(escapeText(raw.slice(i, lt)));
    if (raw.startsWith("<!--", lt)) {
      const end = raw.indexOf("-->", lt + 4);
      i = end < 0 ? raw.length : end + 3;
      continue;
    }
    const gt = findTagEnd(raw, lt + 1);
    if (gt < 0) break;
    const inner = raw.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!inner || inner.startsWith("?") || inner.startsWith("!")) continue;
    const closing = inner.startsWith("/");
    const selfClosing = !closing && inner.endsWith("/");
    const body = (closing ? inner.slice(1) : selfClosing ? inner.slice(0, -1) : inner).trim();
    let nameEnd = 0;
    while (nameEnd < body.length && !isSpace(body[nameEnd]!) && body[nameEnd] !== "/") nameEnd += 1;
    const tagName = body.slice(0, nameEnd);
    const lowerTag = tagName.toLowerCase();
    if (!tagName) continue;
    if (DROP_SUBTREE_TAGS.has(lowerTag)) {
      if (closing) dropDepth = Math.max(0, dropDepth - 1);
      else if (!selfClosing) dropDepth += 1;
      continue;
    }
    if (dropDepth > 0 || !SAFE_TAGS.has(lowerTag)) continue;
    if (closing) {
      out.push(`</${tagName}>`);
    } else {
      const attrs = parseAttributes(body.slice(nameEnd));
      out.push(`<${tagName}${attrs}${selfClosing ? "/>" : ">"}`);
    }
  }
  return out.join("").trim();
}

export function paginateTableRows(
  rows: readonly string[][],
  page: number,
  pageSize: number,
): { page: number; totalPages: number; slice: string[][] } {
  const safeSize = Number.isFinite(pageSize) ? Math.max(1, Math.trunc(pageSize)) : 25;
  const totalPages = Math.max(1, Math.ceil(rows.length / safeSize));
  const requested = Number.isFinite(page) ? Math.trunc(page) : 1;
  const safePage = Math.min(totalPages, Math.max(1, requested));
  const start = (safePage - 1) * safeSize;
  return {
    page: safePage,
    totalPages,
    slice: rows.slice(start, start + safeSize).map((row) => [...row]),
  };
}

export function formatMemoryBrief(mem?: { peakMiB?: number; limitMiB?: number; mechanism?: string }): string {
  if (!mem) return "Memory telemetry unavailable.";
  const parts: string[] = [];
  const peak = typeof mem.peakMiB === "number" && Number.isFinite(mem.peakMiB) ? Math.round(mem.peakMiB) : null;
  const limit = typeof mem.limitMiB === "number" && Number.isFinite(mem.limitMiB) ? Math.round(mem.limitMiB) : null;
  if (peak !== null && limit !== null) parts.push(`Peak memory ${peak} of ${limit} MiB`);
  else if (peak !== null) parts.push(`Peak memory ${peak} MiB`);
  else if (limit !== null) parts.push(`Memory limit ${limit} MiB`);
  const mechanism = typeof mem.mechanism === "string" ? mem.mechanism.trim() : "";
  if (mechanism) parts.push(`mechanism ${mechanism}`);
  if (parts.length === 0) return "Memory telemetry unavailable.";
  return `${parts.join(", ")}.`;
}

export function formatPreviewStatus(status: string, cached: boolean): string {
  const normalized = typeof status === "string" ? status.trim().toLowerCase() : "";
  if (normalized === "ready") return cached ? "Cached" : "Ready";
  if (normalized === "queued") return "Queued";
  if (normalized === "running") return "Running";
  if (normalized === "error") return "Error";
  if (normalized === "unavailable" || !normalized) return "Unavailable";
  return normalized[0].toUpperCase() + normalized.slice(1);
}
