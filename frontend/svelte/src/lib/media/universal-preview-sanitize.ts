const BLOCKED_PAIRED = /<(script|foreignobject|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const BLOCKED_ELEMENT = /<\/?(?:script|foreignobject|iframe|object|embed)\b[^>]*\/?>/gi;
const EVENT_ATTR = /[\s/]+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi;
const URL_ATTR = /\s(?:href|xlink:href|src|action|formaction|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

function decodeEntities(value: string): string {
  return value
    .replace(/&colon;/gi, ":")
    .replace(/&tab;|&newline;/gi, " ")
    .replace(/&#(x[0-9a-f]+|\d+);?/gi, (match, code: string) => {
      const parsed = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 0x10ffff) return match;
      return String.fromCodePoint(parsed);
    });
}

function isUnsafeUrl(raw: string): boolean {
  const compact = decodeEntities(raw).replace(/[\u0000-\u0020\u007f]+/g, "").toLowerCase();
  return compact.startsWith("javascript:")
    || compact.startsWith("vbscript:")
    || compact.startsWith("data:text/html");
}

function sanitizePass(raw: string): string {
  let out = raw.replace(BLOCKED_PAIRED, "");
  out = out.replace(BLOCKED_ELEMENT, "");
  out = out.replace(EVENT_ATTR, "");
  return out.replace(URL_ATTR, (match: string, ...groups: unknown[]) => {
    const [doubleQuoted, singleQuoted, bare] = groups;
    const value = typeof doubleQuoted === "string"
      ? doubleQuoted
      : typeof singleQuoted === "string"
        ? singleQuoted
        : typeof bare === "string"
          ? bare
          : "";
    return isUnsafeUrl(value) ? "" : match;
  });
}

export function sanitizePreviewSvg(raw: string): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  let out = raw;
  let previous = "";
  for (let pass = 0; pass < 8 && out !== previous; pass += 1) {
    previous = out;
    out = sanitizePass(out);
  }
  return out.trim();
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
