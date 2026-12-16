import { credentialSnapshot, directConnectionValues } from "./connection-service";
import { IntegrationError, type ConnectionSelector } from "./identity";
import { obj, request, TIMEOUT_MS } from "./http";
import {
  envTarget, envValue, identifier, pageLimit,
  validateVercelPublicTarget, validateVercelSecretTarget,
} from "./vercel-operations-input";
import { projectVercelResponse, rows } from "./vercel-operations-response";

export { validateVercelSecretTarget } from "./vercel-operations-input";

const API = "https://api.vercel.com";
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type ConnectionRevision = { uid: string; revision: number };
type Environment = ReturnType<typeof validateVercelSecretTarget>;

async function vercelClient(
  selection: ConnectionSelector,
  requestedTeam: unknown,
  fetcher: FetchLike,
  expected?: ConnectionRevision,
) {
  let values: Record<string, string>;
  if (expected) {
    const { connection } = await credentialSnapshot("vercel", selection);
    if (connection.uid !== expected.uid || connection.revision !== expected.revision) {
      throw new IntegrationError("connection_changed_reopen_setup", 409);
    }
    values = connection.values;
  } else {
    values = await directConnectionValues("vercel", selection);
  }
  const token = values.apiKey;
  if (!token || /\s/.test(token)) throw new IntegrationError("vercel_token_missing", 409);
  const teamId = values.teamId ? identifier(values.teamId, "team_id") : undefined;
  if (requestedTeam !== undefined && identifier(requestedTeam, "team_id") !== teamId) {
    throw new IntegrationError("vercel_team_scope_mismatch", 409);
  }

  async function call(path: string, query: Record<string, string | number | undefined> = {}, body?: object) {
    const params = new URLSearchParams();
    if (teamId) params.set("teamId", teamId);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    const url = `${API}${path}${params.size ? `?${params}` : ""}`;
    const init: RequestInit = {
      headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    };
    const result = await request(url, init, TIMEOUT_MS, fetcher).catch(() => {
      throw new IntegrationError("vercel_request_failed", 502);
    });
    if (!result.ok) throw new IntegrationError(`vercel_http_${result.status}`, 502);
    return result.body;
  }

  const projection = projectVercelResponse(token);
  async function upsert(destination: Environment, value: string, type: "plain" | "sensitive") {
    const { project, key, target } = destination;
    if (key.includes(token) || value.includes(token)) throw new IntegrationError("invalid_vercel_value");
    const result = await call(`/v10/projects/${encodeURIComponent(project)}/env`, { upsert: "true" }, { key, value, target, type });
    return { id: projection.envWrite(result, key, value, type), key, target, action: "upserted" as const };
  }

  return { call, projection, upsert };
}

export async function runVercelOperation(
  operation: string,
  args: Record<string, unknown>,
  selection: ConnectionSelector,
  fetcher: FetchLike = fetch,
) {
  const { call, projection, upsert } = await vercelClient(selection, args.teamId, fetcher);
  switch (operation) {
    case "vercel.projects.list": {
      const body = await call("/v10/projects", { limit: 100 });
      return rows(body, "projects", 100).map(projection.project);
    }
    case "vercel.deployments.list": {
      const projectId = identifier(args.project, "project");
      const target = args.target === undefined ? undefined : envTarget(args.target);
      const limit = pageLimit(args.limit, 20);
      const body = await call("/v7/deployments", { projectId, target, limit });
      return rows(body, "deployments", limit).map(projection.deployment);
    }
    case "vercel.deployment.logs": {
      const id = identifier(args.deploymentId, "deployment_id");
      const limit = pageLimit(args.limit, 50);
      const body = await call(`/v3/deployments/${encodeURIComponent(id)}/events`, {
        limit, direction: "backward", follow: 0, builds: 1,
      });
      return rows(body, "events", limit).map(projection.log);
    }
    case "vercel.deployment.redeploy": {
      const id = identifier(args.deploymentId, "deployment_id");
      if (typeof args.useBuildCache !== "boolean") throw new IntegrationError("invalid_vercel_use_build_cache");
      const source = obj(await call(`/v13/deployments/${encodeURIComponent(id)}`));
      const name = projection.field(source.name);
      const project = projection.field(source.projectId) ?? projection.field(obj(source.project).id);
      const customEnvironmentSlugOrId = projection.field(obj(source.customEnvironment).id);
      const target = source.target === "production" || source.target === "staging" ? source.target : undefined;
      if (!name || !project || source.id !== id ||
          (source.customEnvironment != null && !customEnvironmentSlugOrId) ||
          (!customEnvironmentSlugOrId && source.target != null && source.target !== "preview" && !target)) {
        throw new IntegrationError("invalid_vercel_source_deployment", 502);
      }
      const result = await call("/v13/deployments", { forceNew: 1, withCache: args.useBuildCache ? 1 : undefined }, {
        deploymentId: id, name, project, target: customEnvironmentSlugOrId ? undefined : target,
        customEnvironmentSlugOrId,
      });
      return projection.redeploy(result);
    }
    case "vercel.env.presence": {
      const project = identifier(args.project, "project");
      const target = envTarget(args.target);
      const body = await call(`/v10/projects/${encodeURIComponent(project)}/env`, { decrypt: "false" });
      return rows(body, "envs").map(projection.environment)
        .filter(row => row.key && row.target.includes(target)).slice(0, 100);
    }
    case "vercel.env.upsertPublic": {
      const destination = validateVercelPublicTarget(args);
      return upsert(destination, envValue(args.value, false), "plain");
    }
    case "vercel.domains.list": {
      const project = identifier(args.project, "project");
      const body = await call(`/v9/projects/${encodeURIComponent(project)}/domains`, { limit: 100 });
      return rows(body, "domains", 100).map(projection.domainStatus);
    }
    default: throw new IntegrationError("unsupported_vercel_operation", 404);
  }
}

export async function setVercelSecret(
  args: Record<string, unknown>,
  value: string,
  selection: ConnectionSelector,
  fetcher: FetchLike = fetch,
  expected?: ConnectionRevision,
) {
  const destination = validateVercelSecretTarget(args);
  const { upsert } = await vercelClient(selection, destination.teamId, fetcher, expected);
  return { ...await upsert(destination, envValue(value, true), "sensitive"), type: "sensitive" as const };
}
