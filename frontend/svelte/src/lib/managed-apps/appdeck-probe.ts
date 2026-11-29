// Remote-access probe contract for POST /api/v1/managed-apps/probe. The route
// answers a RemoteProbeResult (summary, typed checks, optional recommendation),
// so the form-to-payload step and the parser live here and the panel only draws.
// Fail closed: a body that is not exactly this shape is refused, never rendered.
import { ApiError } from "./managed-apps-api.ts";

export type ProbeMode = "https-url" | "local-existing" | "ssh-tunnel";

export type ProbeRequest =
  | { mode: "https-url"; url: string }
  | {
      mode: "ssh-tunnel"; sshUser: string; sshHost: string; sshPort: number; remotePort: number;
      localPort: number; identityFile?: string; testSsh: boolean;
    };

export type ProbeCheck = { label: string; status: "ok" | "warn" | "error"; detail: string };
export type ProbeResult = {
  ok: boolean;
  mode: ProbeMode;
  summary: string;
  checks: ProbeCheck[];
  recommendation: { embedMode: "iframe" | "remote" | null; suggestedUrl: string | null; tunnelCommand: string | null } | null;
};

/** What the form holds before it is validated: every field is a string because
 *  that is what an input gives back, including the ports. */
export type ProbeDraft = {
  mode: "https-url" | "ssh-tunnel";
  url: string;
  sshUser: string;
  sshHost: string;
  sshPort: string;
  remotePort: string;
  localPort: string;
  identityFile: string;
  testSsh: boolean;
};

export const initialProbeDraft = (): ProbeDraft => ({
  mode: "ssh-tunnel", url: "", sshUser: "", sshHost: "", sshPort: "22",
  remotePort: "", localPort: "15678", identityFile: "", testSsh: true,
});

const port = (raw: string, fallback: number | null, min: number): number | null => {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const value = Number(trimmed);
  return Number.isInteger(value) && value >= min && value <= 65535 ? value : null;
};

/** Form -> route payload. Returns the operator-facing reason instead of sending
 *  a request the route would only answer with 400. */
export function buildProbeRequest(draft: ProbeDraft): { ok: true; request: ProbeRequest } | { ok: false; error: string } {
  if (draft.mode === "https-url") {
    const url = draft.url.trim();
    if (!/^https:\/\/[^\s]+$/.test(url)) return { ok: false, error: "Enter a plain HTTPS URL such as https://n8n.yourdomain.com." };
    return { ok: true, request: { mode: "https-url", url } };
  }
  const sshUser = draft.sshUser.trim();
  const sshHost = draft.sshHost.trim();
  if (!sshUser || !sshHost) return { ok: false, error: "SSH user and host are both required." };
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(sshUser)) return { ok: false, error: "SSH user may only contain letters, digits, dot, dash, and underscore." };
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,252}$/.test(sshHost)) return { ok: false, error: "SSH host must be a hostname or address." };
  const sshPort = port(draft.sshPort, 22, 1);
  const remotePort = port(draft.remotePort, null, 1);
  const localPort = port(draft.localPort, 15678, 1024);
  if (sshPort === null || remotePort === null || localPort === null) {
    return { ok: false, error: "Ports must be numbers: SSH 1 to 65535, remote 1 to 65535, local 1024 to 65535." };
  }
  const identityFile = draft.identityFile.trim();
  return {
    ok: true,
    request: {
      mode: "ssh-tunnel", sshUser, sshHost, sshPort, remotePort, localPort,
      ...(identityFile ? { identityFile } : {}), testSsh: draft.testSsh,
    },
  };
}

const rec = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const MODES = new Set<string>(["https-url", "local-existing", "ssh-tunnel"]);
const STATUSES = new Set<string>(["ok", "warn", "error"]);
const invalid = (): never => {
  throw new ApiError("The MSO probe response is invalid.", 502);
};

function parseCheck(value: unknown): ProbeCheck {
  if (!rec(value) || typeof value.label !== "string" || !value.label.trim()
    || !STATUSES.has(value.status as string) || typeof value.detail !== "string") return invalid();
  return { label: value.label, status: value.status as ProbeCheck["status"], detail: value.detail };
}

export function parseProbeResult(value: unknown): ProbeResult {
  if (!rec(value) || typeof value.ok !== "boolean" || !MODES.has(value.mode as string)
    || typeof value.summary !== "string" || !Array.isArray(value.checks)) return invalid();
  const recommendation = value.recommendation;
  if (recommendation !== undefined && recommendation !== null && !rec(recommendation)) return invalid();
  const raw = (recommendation ?? {}) as Record<string, unknown>;
  const embedMode = raw.embedMode === "iframe" || raw.embedMode === "remote" ? raw.embedMode : null;
  const suggestedUrl = typeof raw.suggestedUrl === "string" ? raw.suggestedUrl : null;
  const tunnelCommand = typeof raw.tunnelCommand === "string" ? raw.tunnelCommand : null;
  return {
    ok: value.ok, mode: value.mode as ProbeMode, summary: value.summary,
    checks: value.checks.map(parseCheck),
    recommendation: recommendation === undefined || recommendation === null
      ? null : { embedMode, suggestedUrl, tunnelCommand },
  };
}
