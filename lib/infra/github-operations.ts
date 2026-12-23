import { looksLikeCredential } from "./provider-public-data";
import { directConnectionValues } from "./connection-service";
import { IntegrationError, type ConnectionSelector } from "./identity";
import { pushBranch } from "./github-push";
import { assertWritable, checkPull, markReady, repositoryAccess, retryCancelledJob } from "./github-repository";
import { request, obj } from "./http";

const API = "https://api.github.com";
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
function publicText(value: unknown, token: string, size: number) {
  if (typeof value !== "string") return "";
  if (value.includes(token) || looksLikeCredential(value)) return "[REDACTED]";
  return value.slice(0, size);
}

type Json = Record<string, unknown>;
function text(value: unknown, name: string, max = 256): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new IntegrationError(`invalid_${name}`);
  return value.trim();
}
function slug(value: unknown, name: string) {
  const result = text(value, name, name === "repo" ? 100 : 39);
  const valid = name === "repo"
    ? /^[A-Za-z0-9._-]+$/.test(result) && !/^\.+$/.test(result)
    : /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(result);
  if (!valid) throw new IntegrationError(`invalid_${name}`);
  return result;
}
function refName(value: unknown) {
  const result = text(value, "ref", 256);
  if (result === "@" || result.startsWith("-") || result.endsWith(".") ||
      result.includes("..") || result.includes("@{") || /[\x00-\x20~^:?*[\\]/.test(result) ||
      result.split("/").some(part => !part || part.startsWith(".") || part.endsWith(".lock")))
    throw new IntegrationError("invalid_ref");
  return result;
}
function endpoint(owner: string, repo: string, path: string) { return `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${path}`; }
async function call(token: string, url: string, method = "GET", body?: Json): Promise<Json> {
  const response = await request(url, {
    method, cache: "no-store",
    headers: {
      accept: "application/vnd.github+json", authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28", ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).catch(() => { throw new IntegrationError("github_request_failed", 502); });
  if (!response.ok) throw new IntegrationError(response.status === 404 ? "github_resource_not_accessible" : `github_api_http_${response.status}`, response.status >= 500 ? 502 : response.status);
  if (!response.body || typeof response.body !== "object" || Array.isArray(response.body)) throw new IntegrationError("github_response_invalid", 502);
  return obj(response.body);
}
function metadata(row: Json, token: string) {
  if (!Number.isSafeInteger(row.number) || Number(row.number) < 1 || typeof row.html_url !== "string" || !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/(?:issues|pull)\/[1-9]\d*$/.test(row.html_url) || row.html_url.includes(token) || typeof row.title !== "string") throw new IntegrationError("github_response_invalid", 502);
  return { number: Number(row.number), url: row.html_url, state: row.state === "open" || row.state === "closed" ? row.state : undefined, title: publicText(row.title, token, 256) };
}
function statusRows(status: Json, token: string) {
  if (!Array.isArray(status.statuses) || !Number.isSafeInteger(status.total_count) || Number(status.total_count) > 100 || Number(status.total_count) !== status.statuses.length) throw new IntegrationError("github_checks_incomplete", 409);
  const rows = status.statuses.map(value => {
    const row = obj(value);
    if (typeof row.context !== "string" || typeof row.state !== "string" || !["success", "failure", "error", "pending"].includes(row.state)) throw new IntegrationError("github_check_invalid", 409);
    return { context: publicText(row.context, token, 200), state: row.state, description: publicText(row.description, token, 300) };
  });
  return rows;
}
function checkRows(checks: Json, token: string) {
  if (!Array.isArray(checks.check_runs) || !Number.isSafeInteger(checks.total_count) || Number(checks.total_count) > 100 || Number(checks.total_count) !== checks.check_runs.length) throw new IntegrationError("github_checks_incomplete", 409);
  const rows = checks.check_runs.map(value => {
    const row = obj(value);
    if (typeof row.name !== "string" || typeof row.status !== "string" || !["queued", "in_progress", "completed", "waiting", "requested", "pending"].includes(row.status)) throw new IntegrationError("github_check_invalid", 409);
    if (row.status === "completed" && !["success", "neutral", "skipped", "failure", "cancelled", "timed_out", "action_required", "startup_failure", "stale"].includes(String(row.conclusion))) throw new IntegrationError("github_check_invalid", 409);
    const job = obj(row.app).slug === "github-actions" && typeof row.details_url === "string"
      ? /^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/actions\/runs\/(\d+)\/job\/(\d+)$/.exec(row.details_url) : null;
    const ids = job && Number.isSafeInteger(+job[1]) && Number.isSafeInteger(+job[2])
      ? { runId: +job[1], jobId: +job[2] } : {};
    return { ...ids, name: publicText(row.name, token, 200), status: row.status, conclusion: row.status === "completed" ? String(row.conclusion) : null, app: publicText(obj(row.app).name, token, 100) };
  });
  return rows;
}
async function commitSummary(token: string, owner: string, repo: string, ref: string) {
  const status = await call(token, endpoint(owner, repo, `/commits/${encodeURIComponent(ref)}/status?per_page=100`));
  const sha = status.sha;
  if (typeof sha !== "string" || !COMMIT.test(sha)) throw new IntegrationError("github_checks_incomplete", 409);
  const checks = await call(token, endpoint(owner, repo, `/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`));
  const statuses = statusRows(status, token);
  const runs = checkRows(checks, token);
  // GitHub returns "pending" with zero legacy statuses on Actions-only repositories.
  // Do not collapse duplicate check names. An unrelated success cannot erase a failure.
  const failed = status.state === "failure" || status.state === "error" ||
    statuses.some(row => ["error", "failure"].includes(row.state)) ||
    runs.some(row => row.status === "completed" && !["success", "neutral", "skipped"].includes(String(row.conclusion)));
  const legacyGreen = status.state === "success" || (status.state === "pending" && !statuses.length);
  const green = legacyGreen && statuses.every(row => row.state === "success") &&
    runs.every(row => row.status === "completed") && (statuses.length > 0 || runs.some(row => row.conclusion === "success"));
  return { sha, state: failed ? "failure" : green ? "success" : "pending", total: statuses.length + runs.length, statuses, checks: runs };
}

async function credential(selection: ConnectionSelector) {
  if (!selection.user || !selection.connection) throw new IntegrationError("explicit_github_identity_required", 409);
  const stored = await directConnectionValues("github", { user: selection.user, connection: selection.connection });
  if (!stored.apiKey) throw new IntegrationError("github_token_missing", 409);
  return { token: stored.apiKey, pinnedOwner: stored.owner };
}

export async function runGithubOperation(operation: string, args: Record<string, unknown>, selection: ConnectionSelector) {
  const { token, pinnedOwner } = await credential(selection);
  const payload = JSON.stringify(args);
  if (payload.includes(token) || looksLikeCredential(payload)) throw new IntegrationError("secret_input_forbidden");
  const owner = slug(args.owner, "owner"), repo = slug(args.repo, "repo");
  if (pinnedOwner && pinnedOwner.toLowerCase() !== owner.toLowerCase()) throw new IntegrationError("github_owner_mismatch", 403);
  const guarded = operation === "github.branch.push" || operation === "github.pr.ready" ||
    operation === "github.repo.access" || operation === "github.check.retry" || args.expectedLogin !== undefined || args.repoId !== undefined ||
    args.baseSha !== undefined || (operation === "github.pr.create" && args.sha !== undefined);
  const scope = guarded ? await repositoryAccess(token, owner, repo, args, (await call(token, API + "/user")).login,
    path => call(token, endpoint(owner, repo, path))) : undefined;
  if (scope) {
    if (operation === "github.repo.access") return scope.inspect();
    assertWritable(args, scope.receipt);
    if (operation === "github.check.retry") return retryCancelledJob(args, scope.receipt.defaultBranch,
      path => call(token, endpoint(owner, repo, path)), path => call(token, endpoint(owner, repo, path), "POST", { enable_debug_logging: false }));
    if (operation === "github.branch.push") return pushBranch(token, { owner, repo, ...scope.receipt }, args, scope.readRef);
  }
  const boundedBody = (v: unknown) => { if (v !== undefined && (typeof v !== "string" || v.length > 65536)) throw new IntegrationError("invalid_body"); return v ?? ""; };
  if (operation === "github.issue.create") {
    const body: Json = { title: text(args.title, "title", 256), body: boundedBody(args.body) };
    if (args.labels !== undefined) {
      if (!Array.isArray(args.labels) || args.labels.length > 20) throw new IntegrationError("invalid_labels");
      body.labels = args.labels.map(label => text(label, "label", 50));
    }
    return metadata(await call(token, endpoint(owner, repo, "/issues"), "POST", body), token);
  }
  if (operation === "github.pr.create") {
    const body: Json = { title: text(args.title, "title", 256), head: refName(args.head), base: refName(args.base), body: boundedBody(args.body) };
    if (args.draft !== undefined) { if (typeof args.draft !== "boolean") throw new IntegrationError("invalid_draft"); body.draft = args.draft; }
    if (scope) {
      if (args.base !== scope.receipt.defaultBranch || args.draft !== true || args.head === args.base) throw new IntegrationError("github_draft_required");
      if (await scope.readRef(refName(args.head)) !== args.sha) throw new IntegrationError("github_head_sha_changed", 409);
    }
    const created = await call(token, endpoint(owner, repo, "/pulls"), "POST", body);
    if (scope) {
      checkPull(created, args, scope.receipt.defaultBranch);
      if (created.draft !== true) throw new IntegrationError("github_draft_unconfirmed", 409);
      return { ...metadata(created, token), draft: true, sha: args.sha };
    }
    return metadata(created, token);
  }
  if (operation === "github.commit.status") return commitSummary(token, owner, repo, refName(args.ref));
  if (operation === "github.pr.merge" || operation === "github.pr.ready") {
    const number = args.number;
    if (!Number.isSafeInteger(number) || Number(number) < 1) throw new IntegrationError("invalid_number");
    const requestedSha = args.sha === undefined ? undefined : text(args.sha, "sha", 64), method = args.method ?? "merge";
    if (!( ["merge", "squash", "rebase"] as unknown[]).includes(method)) throw new IntegrationError("invalid_method");
    const pr = await call(token, endpoint(owner, repo, `/pulls/${number}`));
    const sha = text(obj(pr.head).sha, "head_sha", 64);
    if (requestedSha && requestedSha !== sha) throw new IntegrationError("github_head_sha_changed", 409);
    if (scope) checkPull(pr, args, scope.receipt.defaultBranch);
    const ready = operation === "github.pr.ready";
    const blocked = scope ? pr.mergeable_state !== "clean" || pr.draft !== false || method !== "merge" :
      pr.draft === true || ["blocked", "dirty", "behind", "unknown"].includes(String(pr.mergeable_state));
    if (!COMMIT.test(sha) || pr.state !== "open" || (!ready && (pr.mergeable !== true || blocked)))
      throw new IntegrationError("github_pull_request_blocked", 409);
    const summary = await commitSummary(token, owner, repo, sha);
    if (summary.sha !== sha || summary.state !== "success") throw new IntegrationError("github_checks_not_green", 409);
    if (scope && summary.checks.some(run => run.conclusion !== "success")) throw new IntegrationError("github_checks_not_green", 409);
    if (scope && await scope.readRef(scope.receipt.defaultBranch) !== args.baseSha) throw new IntegrationError("github_base_sha_changed", 409);
    if (ready) return markReady(pr, sha, body => call(token, API + "/graphql", "POST", body));
    const merged = await call(token, endpoint(owner, repo, `/pulls/${number}/merge`), "PUT", { sha, merge_method: method });
    if (merged.merged !== true || typeof merged.sha !== "string" || !COMMIT.test(merged.sha)) throw new IntegrationError("github_merge_not_confirmed", 409);
    return { merged: true, number, sha: merged.sha };
  }
  throw new IntegrationError("github_operation_unsupported", 404);
}
