import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { openReadableHandle, readBoundedBytes } from "./fs-descriptors";
import { globFs, globMatcher, globToRegExp, type GlobInput, type GlobResult, walkFiles } from "./fs-glob";
import { HostError } from "./host-error";
import { resolveReadable } from "./paths";

export { globFs, globMatcher, globToRegExp, type GlobInput, type GlobResult };

const MAX_FILE_SIZE = 1024 * 1024; // 1 MiB
const MAX_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MiB
const BINARY_CHECK_BYTES = 8192; // 8 KiB
const DEFAULT_MAX_MATCHES = 200;
const HARD_CAP_MAX_MATCHES = 1000;
const MAX_PATTERN_LENGTH = 2048;
const DEFAULT_TIMEOUT_MS = 3_000;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT_GREPS = 2;
const MAX_QUEUED_GREPS = 2;

const REGEX_WORKER_CODE = [
  'const { parentPort } = require("node:worker_threads");',
  'let cachedKey = "", cachedRe = null;',
  'parentPort.on("message", ({ id, pattern, flags, lines, max }) => {',
  '  try {',
  '    const key = flags + "\\0" + pattern;',
  '    if (key !== cachedKey || !cachedRe) { cachedRe = new RegExp(pattern, flags); cachedKey = key; }',
  '    const hits = [];',
  '    for (let i = 0; i < lines.length; i++) {',
  '      cachedRe.lastIndex = 0;',
  '      if (cachedRe.test(lines[i])) { hits.push(i); if (hits.length >= max) break; }',
  '    }',
  '    parentPort.postMessage({ id, hits });',
  '  } catch (err) { parentPort.postMessage({ id, error: err && err.message ? err.message : String(err) }); }',
  '});',
].join("\n");

let activeGreps = 0;
const grepQueue: Array<() => void> = [];

async function acquireGrepSlot(waitMs: number): Promise<void> {
  if (activeGreps < MAX_CONCURRENT_GREPS) { activeGreps++; return; }
  if (grepQueue.length >= MAX_QUEUED_GREPS) {
    throw new HostError("Too many concurrent grep searches; try again later", 429);
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const onSlot = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeGreps++;
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const idx = grepQueue.indexOf(onSlot);
      if (idx >= 0) grepQueue.splice(idx, 1);
      reject(new HostError("Too many concurrent grep searches; try again later", 429));
    }, Math.min(waitMs, 2_000));
    grepQueue.push(onSlot);
  });
}

function releaseGrepSlot(): void {
  activeGreps = Math.max(0, activeGreps - 1);
  const next = grepQueue.shift();
  if (next) next();
}

type WorkerMatchResult = { ok: true; hits: number[] } | { ok: false; timedOut: boolean; error: string };

function matchLinesInWorker(
  worker: Worker, id: number, pattern: string, flags: string,
  lines: string[], max: number, timeoutMs: number,
): Promise<WorkerMatchResult> {
  if (timeoutMs <= 0) return Promise.resolve({ ok: false, timedOut: true, error: "Regex execution timed out" });
  return new Promise((resolve) => {
    let done = false;
    const finish = (result: WorkerMatchResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.off("message", onMessage);
      worker.off("error", onError);
      worker.off("exit", onExit);
      resolve(result);
    };
    const onMessage = (msg: { id?: number; hits?: number[]; error?: string }) => {
      if (msg.id !== id) return;
      finish(msg.error ? { ok: false, timedOut: false, error: msg.error } : { ok: true, hits: msg.hits ?? [] });
    };
    const onError = (err: Error) => finish({ ok: false, timedOut: false, error: err.message });
    const onExit = (code: number) => finish({ ok: false, timedOut: false, error: `Regex worker exited (${code})` });
    const timer = setTimeout(() => {
      void worker.terminate().catch(() => undefined);
      finish({ ok: false, timedOut: true, error: "Regex execution timed out" });
    }, timeoutMs);
    worker.on("message", onMessage);
    worker.on("error", onError);
    worker.on("exit", onExit);
    worker.postMessage({ id, pattern, flags, lines, max });
  });
}

export interface GrepMatch { path: string; line: number; text: string; }
export interface GrepResult { matches: GrepMatch[]; truncated: boolean; filesScanned: number; reason?: string; error?: string; }
export interface GrepInput {
  pattern: string; path?: string; glob?: string;
  max_matches?: number; maxMatches?: number;
  case_sensitive?: boolean; caseSensitive?: boolean;
  timeout_ms?: number; timeoutMs?: number;
}

const errResult = (error: string): GrepResult => ({ error, matches: [], truncated: false, filesScanned: 0 });

export async function grepFs(input: GrepInput): Promise<GrepResult> {
  const { pattern, path: requestedPath, glob: globFilter } = input;
  const caseSensitive = input.case_sensitive ?? input.caseSensitive ?? true;
  const rawMax = input.max_matches ?? input.maxMatches ?? DEFAULT_MAX_MATCHES;
  const maxMatches = Math.max(1, Math.min(HARD_CAP_MAX_MATCHES, Number.isFinite(rawMax) ? Math.trunc(rawMax) : DEFAULT_MAX_MATCHES));
  const rawTimeout = input.timeout_ms ?? input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Number.isFinite(rawTimeout) ? Math.trunc(rawTimeout) : DEFAULT_TIMEOUT_MS));

  if (!pattern || typeof pattern !== "string") return errResult("pattern must be a non-empty string");
  if (pattern.length > MAX_PATTERN_LENGTH) return errResult(`pattern exceeds maximum length (${MAX_PATTERN_LENGTH})`);
  const flags = caseSensitive ? "" : "i";
  try { new RegExp(pattern, flags); } catch (err) {
    return errResult(`Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`);
  }

  let globMatches: ((candidate: string) => boolean) | undefined;
  if (globFilter && typeof globFilter === "string") {
    try { globMatches = globMatcher(globFilter); } catch (err) {
      return errResult(err instanceof Error ? err.message : String(err));
    }
  }

  const targetRoot = requestedPath && requestedPath.trim() ? requestedPath.trim() : process.cwd();
  const resolvedRoot = await resolveReadable(targetRoot);

  await acquireGrepSlot(timeoutMs);
  const matcher: { worker: Worker | null } = { worker: null };
  const matches: GrepMatch[] = [];
  let truncated = false, reason: string | undefined, error: string | undefined;
  let totalBytesScanned = 0, filesScanned = 0, nextReqId = 1;
  const deadline = Date.now() + timeoutMs;
  const expire = () => { truncated = true; reason = "regex execution timed out"; error = "Regex execution timed out"; };

  try {
    const expired = await walkFiles(resolvedRoot, async (filePath, openTarget) => {
      if (Date.now() > deadline) { expire(); return false; }
      const relPath = path.relative(resolvedRoot, filePath).replace(/\\/g, "/");
      if (globMatches && !globMatches(relPath)) return true;

      let buf: Buffer | null = null;
      let handle: FileHandle | undefined;
      try {
        handle = await openReadableHandle(openTarget, false);
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_FILE_SIZE) return true;
        if (totalBytesScanned + stat.size > MAX_TOTAL_BYTES) {
          truncated = true; reason = "total_bytes_scanned limit reached (64 MiB)"; return false;
        }
        const previewLength = Math.min(stat.size || BINARY_CHECK_BYTES, BINARY_CHECK_BYTES);
        const preview = Buffer.alloc(previewLength);
        const { bytesRead } = await handle.read(preview, 0, previewLength, 0);
        if (preview.subarray(0, bytesRead).includes(0)) return true;

        buf = await readBoundedBytes(handle, MAX_FILE_SIZE);
      } catch { return true; }
      finally { await handle?.close().catch(() => undefined); }

      if (!buf || buf.subarray(0, Math.min(buf.length, BINARY_CHECK_BYTES)).includes(0)) return true;
      if (totalBytesScanned + buf.length > MAX_TOTAL_BYTES) {
        truncated = true; reason = "total_bytes_scanned limit reached (64 MiB)"; return false;
      }
      totalBytesScanned += buf.length;
      filesScanned++;

      matcher.worker ??= new Worker(REGEX_WORKER_CODE, {
        eval: true,
        resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
      });
      const lines = buf.toString("utf8").split(/\r?\n/);
      const result = await matchLinesInWorker(matcher.worker, nextReqId++, pattern, flags, lines, maxMatches - matches.length, deadline - Date.now());
      if (!result.ok) {
        truncated = true; reason = result.timedOut ? "regex execution timed out" : result.error; error = result.error; return false;
      }
      for (const i of result.hits) {
        const line = lines[i];
        matches.push({ path: filePath, line: i + 1, text: (line.endsWith("\r") ? line.slice(0, -1) : line).slice(0, 400) });
        if (matches.length >= maxMatches) { truncated = true; reason = "max_matches limit reached"; return false; }
      }
      return true;
    }, deadline);
    if (expired) expire();
  } finally {
    await matcher.worker?.terminate().catch(() => undefined);
    releaseGrepSlot();
  }

  return { matches, truncated, filesScanned, ...(reason ? { reason } : {}), ...(error ? { error } : {}) };
}
