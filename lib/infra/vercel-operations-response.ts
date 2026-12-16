import { IntegrationError } from "./identity";
import { obj } from "./http";
import { isEnvTarget } from "./vercel-operations-input";

const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const DOMAIN = /^(?:\*\.)?(?:[A-Za-z0-9_][A-Za-z0-9_-]*\.)+[A-Za-z0-9-]+\.?$/;
const COMMIT = /^[a-f0-9]{7,64}$/i;
const ENV_TYPES = new Set(["plain", "sensitive", "encrypted", "system", "secret"]);
const EVENT_TYPES = new Set(["command", "delimiter", "deployment-state", "edge-function-invocation",
  "exit", "fatal", "metric", "middleware", "middleware-invocation", "report", "stderr", "stdout"]);
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const ASSIGNED_VALUE = /(?:"(?:[^"\\]|\\[\s\S])*(?:"|$)|'(?:[^'\\]|\\[\s\S])*(?:'|$)|[^\r\n]*)/.source;
const ASSIGNMENT = new RegExp(/\b([A-Z_][A-Z0-9_]{2,}["']?[^\S\r\n]*[:=][^\S\r\n]*)/.source + ASSIGNED_VALUE, "g");
const CREDENTIAL_ASSIGNMENT = new RegExp(
  /\b(\w*(?:secret|token|password|passwd|credential|auth|private|key|database_url|connection_string|cookie)\w*["']?[^\S\r\n]*[:=][^\S\r\n]*)/.source + ASSIGNED_VALUE, "gi",
);
const finiteNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;

export function rows(body: unknown, field: string, limit?: number) {
  const found = Array.isArray(body) ? body : obj(body)[field];
  if (!Array.isArray(found)) {
    if (!field) return []; // optional nested aliases and verification challenges
    throw new IntegrationError("invalid_vercel_list_response", 502);
  }
  return found.slice(0, limit).map(obj);
}

function redactLog(line: string, token: string) {
  return line.slice(0, 16_384).replace(ANSI, "")
    .replaceAll(token, "[REDACTED]")
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]+/gi, "[REDACTED]")
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*/g, "[REDACTED]")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[REDACTED]@")
    .replace(ASSIGNMENT, "$1[REDACTED]")
    .replace(CREDENTIAL_ASSIGNMENT, "$1[REDACTED]")
    .replace(/\b(?:vcp_[A-Za-z0-9_-]+|[A-Za-z0-9_-]{32,})\b/g, "[REDACTED]")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .slice(0, 2000);
}

export function projectVercelResponse(token: string) {
  const field = (value: unknown, pattern = LABEL, extraSecret?: string) =>
    typeof value === "string" && value.length <= 253 && pattern.test(value) &&
    !value.includes(token) && (!extraSecret || !value.includes(extraSecret)) ? value : undefined;
  const domain = (value: unknown) => field(value, DOMAIN);
  const project = (row: Record<string, unknown>) => ({
    id: field(row.id),
    name: field(row.name),
    framework: field(row.framework) ?? null,
    domains: [...new Set(rows(row.alias, "", 20)
      .map(alias => domain(alias.domain)).filter((name): name is string => name !== undefined))],
  });
  const deployment = (row: Record<string, unknown>) => {
    const meta = obj(row.meta);
    return {
      id: field(row.uid) ?? field(row.id),
      url: domain(row.url),
      state: field(row.state) ?? field(row.readyState),
      readySubstate: field(row.readySubstate) ?? null,
      errorCode: field(row.errorCode) ?? field(obj(row.error).code) ?? null,
      commitSha: field(meta.githubCommitSha, COMMIT) ?? field(meta.gitlabCommitSha, COMMIT) ??
        field(meta.bitbucketCommitSha, COMMIT) ?? field(obj(row.gitSource).sha, COMMIT) ?? null,
      authorLogin: field(meta.githubCommitAuthorLogin) ?? field(meta.gitlabCommitAuthorLogin) ??
        field(meta.bitbucketCommitAuthorLogin) ?? null,
      createdAt: finiteNumber(row.createdAt) ?? finiteNumber(row.created) ?? null,
    };
  };
  const environment = (row: Record<string, unknown>) => {
    const targets = Array.isArray(row.target) ? row.target : [row.target];
    return {
      key: field(row.key, /^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
      target: [...new Set(targets.filter(isEnvTarget))],
      type: typeof row.type === "string" && ENV_TYPES.has(row.type) ? row.type : null,
    };
  };
  const domainStatus = (row: Record<string, unknown>) => ({
    name: domain(row.name),
    verified: typeof row.verified === "boolean" ? row.verified : undefined,
    configuredBy: field(row.configuredBy),
    verification: rows(row.verification, "", 10).map(challenge => ({
      type: field(challenge.type),
      domain: domain(challenge.domain),
    })),
  });
  const log = (row: Record<string, unknown>) => {
    const payload = obj(row.payload);
    const text = typeof row.text === "string" ? row.text : payload.text;
    return {
      type: typeof row.type === "string" && EVENT_TYPES.has(row.type) ? row.type : undefined,
      created: finiteNumber(row.created) ?? finiteNumber(payload.date),
      text: typeof text === "string" ? redactLog(text, token) : "",
    };
  };
  const redeploy = (body: unknown) => {
    const row = obj(body);
    const id = field(row.id) ?? field(row.uid);
    if (!id) throw new IntegrationError("invalid_vercel_deployment_response", 502);
    return { id, url: domain(row.url), state: field(row.readyState) ?? field(row.state) };
  };
  const envWrite = (body: unknown, key: string, value: string, type: "sensitive" | "plain") => {
    const row = obj(body);
    if ((row.failed !== undefined && (!Array.isArray(row.failed) || row.failed.length !== 0)) ||
        (Array.isArray(row.created) && row.created.length !== 1)) {
      throw new IntegrationError("vercel_environment_upsert_failed", 502);
    }
    const created = Array.isArray(row.created) ? obj(row.created[0]) : obj(row.created ?? row);
    if ((created.key !== undefined && created.key !== key) || (created.type !== undefined && created.type !== type) ||
        (created.key === undefined && (typeof created.id !== "string" || !LABEL.test(created.id)))) {
      throw new IntegrationError("invalid_vercel_environment_response", 502);
    }
    return field(created.id, LABEL, value) ?? null;
  };
  return { field, project, deployment, environment, domainStatus, log, redeploy, envWrite };
}
