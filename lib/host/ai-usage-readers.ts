// SERVER-ONLY. Bounded, read-only local session readers and optional read-only
// quota probes for AI coding CLI tools. Never writes, refreshes, logs, or returns
// credentials, emails, organization IDs, or host file paths.
import { constants as fsConstants, promises as fs } from "node:fs";
import path from "node:path";
import type { AiProviderUsage, AiUsageProviderId, AiUsageWindow } from "@/lib/contracts/ai-usage";

export const MAX_CREDENTIAL_BYTES = 256 * 1024;
export const PROBE_TIMEOUT_MS = 5_000;

export type BoundedFileResult =
  | { kind: "ok"; data: Record<string, unknown> }
  | { kind: "missing" }
  | { kind: "unavailable" };

export type AiUsageProbeDeps = {
  homeDir: string;
  env: Record<string, string | undefined>;
  allowNetwork: boolean;
  nowIso: string;
  readJson: (filePath: string) => Promise<BoundedFileResult>;
  fetcher: typeof fetch;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export function clampPct(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function normalizeIsoTimestamp(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    return new Date(ms).toISOString();
  }
  return null;
}

export async function readBoundedJsonFile(filePath: string): Promise<BoundedFileResult> {
  if (!path.isAbsolute(filePath)) return { kind: "unavailable" };
  let handle: fs.FileHandle | null = null;
  try {
    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
    handle = await fs.open(filePath, flags);
    const st = await handle.stat();
    if (!st.isFile() || st.size > MAX_CREDENTIAL_BYTES) return { kind: "unavailable" };
    const buf = Buffer.alloc(st.size);
    const { bytesRead } = await handle.read(buf, 0, st.size, 0);
    const parsed: unknown = JSON.parse(buf.subarray(0, bytesRead).toString("utf8"));
    return isRecord(parsed) ? { kind: "ok", data: parsed } : { kind: "unavailable" };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "missing" };
    return { kind: "unavailable" };
  } finally {
    await handle?.close().catch(() => {});
  }
}

function makeUsage(
  id: AiUsageProviderId,
  label: string,
  status: AiProviderUsage["status"],
  nowIso: string,
  extra?: Partial<Omit<AiProviderUsage, "id" | "label" | "status" | "checkedAt">>,
): AiProviderUsage {
  return { id, label, status, plan: null, windows: [], checkedAt: nowIso, ...extra };
}

function buildWindow(label: string, usedRaw: unknown, resetsRaw?: unknown): AiUsageWindow | null {
  const usedPct = clampPct(usedRaw);
  if (usedPct === null) return null;
  return { label, usedPct, remainingPct: 100 - usedPct, resetsAt: normalizeIsoTimestamp(resetsRaw) };
}

async function fetchJsonSafe(
  url: string,
  headers: Record<string, string>,
  fetcher: typeof fetch,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetcher(url, {
      method: "GET",
      headers: { Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > MAX_CREDENTIAL_BYTES) return null;
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function sanitizePlan(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 32 || trimmed.includes("@")) return null;
  return trimmed.replace(/[_-]+/g, " ");
}

export async function probeClaude(deps: AiUsageProbeDeps): Promise<AiProviderUsage> {
  const cfgDir = deps.env.CLAUDE_CONFIG_DIR?.trim();
  const credPath = cfgDir && path.isAbsolute(cfgDir)
    ? path.join(cfgDir, ".credentials.json")
    : path.join(deps.homeDir, ".claude", ".credentials.json");
  const file = await deps.readJson(credPath);
  if (file.kind === "missing") return makeUsage("claude", "Claude Code", "sign-in", deps.nowIso);
  if (file.kind === "unavailable") return makeUsage("claude", "Claude Code", "unavailable", deps.nowIso);

  const oauth = isRecord(file.data.claudeAiOauth) ? file.data.claudeAiOauth : null;
  const token = typeof oauth?.accessToken === "string" && oauth.accessToken.trim() ? oauth.accessToken.trim() : null;
  const plan = sanitizePlan(oauth?.subscriptionType);
  if (!token) return makeUsage("claude", "Claude Code", "sign-in", deps.nowIso, { plan });

  if (deps.allowNetwork) {
    const payload = await fetchJsonSafe("https://api.anthropic.com/api/oauth/usage", {
      Authorization: `Bearer ${token}`,
      "anthropic-beta": "oauth-2025-04-20",
    }, deps.fetcher);
    if (payload) {
      const windows: AiUsageWindow[] = [];
      const fiveH = isRecord(payload.five_hour) ? buildWindow("5h", payload.five_hour.utilization, payload.five_hour.resets_at) : null;
      const sevenD = isRecord(payload.seven_day) ? buildWindow("7d", payload.seven_day.utilization, payload.seven_day.resets_at) : null;
      if (fiveH) windows.push(fiveH);
      if (sevenD) windows.push(sevenD);
      if (windows.length > 0) return makeUsage("claude", "Claude Code", "ok", deps.nowIso, { plan, windows });
    }
  }
  return makeUsage("claude", "Claude Code", "ok", deps.nowIso, {
    plan,
    note: deps.allowNetwork ? "Session active; live quota unavailable." : "Local session detected.",
  });
}

export async function probeCodex(deps: AiUsageProbeDeps): Promise<AiProviderUsage> {
  const cfgDir = deps.env.CODEX_HOME?.trim();
  const authPath = cfgDir && path.isAbsolute(cfgDir)
    ? path.join(cfgDir, "auth.json")
    : path.join(deps.homeDir, ".codex", "auth.json");
  const file = await deps.readJson(authPath);
  if (file.kind === "missing") return makeUsage("codex", "Codex", "sign-in", deps.nowIso);
  if (file.kind === "unavailable") return makeUsage("codex", "Codex", "unavailable", deps.nowIso);

  const tokens = isRecord(file.data.tokens) ? file.data.tokens : null;
  const hasSession = Boolean(
    (typeof tokens?.access_token === "string" && tokens.access_token.trim())
    || (typeof file.data.OPENAI_API_KEY === "string" && file.data.OPENAI_API_KEY.trim()),
  );
  if (!hasSession) return makeUsage("codex", "Codex", "sign-in", deps.nowIso);
  return makeUsage("codex", "Codex", "ok", deps.nowIso, {
    plan: sanitizePlan(file.data.plan_type),
    note: "Local session detected.",
  });
}

export async function probeGemini(deps: AiUsageProbeDeps): Promise<AiProviderUsage> {
  const root = deps.env.GEMINI_CLI_HOME?.trim();
  const base = root && path.isAbsolute(root) ? root : deps.homeDir;
  const file = await deps.readJson(path.join(base, ".gemini", "oauth_creds.json"));
  if (file.kind === "missing") return makeUsage("gemini", "Gemini CLI", "sign-in", deps.nowIso);
  if (file.kind === "unavailable") return makeUsage("gemini", "Gemini CLI", "unavailable", deps.nowIso);
  const hasToken = typeof file.data.access_token === "string" && file.data.access_token.trim().length > 0;
  if (!hasToken) return makeUsage("gemini", "Gemini CLI", "sign-in", deps.nowIso);
  return makeUsage("gemini", "Gemini CLI", "ok", deps.nowIso, { note: "Local session detected." });
}

export async function probeOpenCode(deps: AiUsageProbeDeps): Promise<AiProviderUsage> {
  const xdgData = deps.env.XDG_DATA_HOME?.trim();
  const base = xdgData && path.isAbsolute(xdgData) ? xdgData : path.join(deps.homeDir, ".local", "share");
  const file = await deps.readJson(path.join(base, "opencode", "auth.json"));
  if (file.kind === "missing") return makeUsage("opencode", "OpenCode", "sign-in", deps.nowIso);
  if (file.kind === "unavailable") return makeUsage("opencode", "OpenCode", "unavailable", deps.nowIso);
  const keys = Object.keys(file.data).filter((k) => isRecord(file.data[k]));
  if (keys.length === 0) return makeUsage("opencode", "OpenCode", "sign-in", deps.nowIso);
  return makeUsage("opencode", "OpenCode", "ok", deps.nowIso, {
    note: `${keys.length} provider auth${keys.length === 1 ? "" : "s"} configured.`,
  });
}

export async function probeZai(deps: AiUsageProbeDeps): Promise<AiProviderUsage> {
  const apiKey = (deps.env.ZAI_API_KEY ?? deps.env.ZHIPU_API_KEY ?? "").trim();
  if (!apiKey) return makeUsage("zai", "Z.ai GLM", "sign-in", deps.nowIso);
  if (deps.allowNetwork) {
    const payload = await fetchJsonSafe("https://api.z.ai/api/monitor/usage/quota/limit", {
      Authorization: `Bearer ${apiKey}`,
    }, deps.fetcher);
    const data = isRecord(payload?.data) ? payload.data : null;
    const limits = Array.isArray(data?.limits) ? data.limits : [];
    const windows: AiUsageWindow[] = [];
    for (const row of limits) {
      if (!isRecord(row)) continue;
      const pct = clampPct(row.percentage);
      if (pct === null) continue;
      const label = row.type === "TOKENS_LIMIT" ? "5h" : row.type === "TIME_LIMIT" ? "Weekly" : "Quota";
      windows.push({ label, usedPct: pct, remainingPct: 100 - pct, resetsAt: normalizeIsoTimestamp(row.nextResetTime) });
    }
    if (windows.length > 0) return makeUsage("zai", "Z.ai GLM", "ok", deps.nowIso, { plan: "Coding Plan", windows });
  }
  return makeUsage("zai", "Z.ai GLM", "ok", deps.nowIso, {
    plan: "Coding Plan",
    note: deps.allowNetwork ? "Key configured; live quota unavailable." : "Local key configured.",
  });
}
