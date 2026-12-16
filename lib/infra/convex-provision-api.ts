import { convexAuthHeaders, convexCheckedJson, convexDeploymentName } from "./convex-cloud-core";
import { obj } from "./http";
import { connectionLabel, IntegrationError } from "./identity";

const PLATFORM = "https://api.convex.dev/v1";
const SLUG = /^[a-z0-9][a-z0-9_-]{0,127}$/;

function platform(path: string, token: string, body?: object) {
  return convexCheckedJson("convex_cloud", `${PLATFORM}${path}`, {
    method: body ? "POST" : "GET",
    headers: convexAuthHeaders(token, "Bearer"),
    ...(body ? { body: JSON.stringify(body) } : {}),
  }, fetch);
}

function providerId(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new IntegrationError("invalid_convex_provision_response", 502);
  return value;
}

function providerName(value: unknown): string {
  if (typeof value !== "string" || value.length > 256 || !value.trim() || /[\x00-\x1f\x7f]/.test(value))
    throw new IntegrationError("invalid_convex_provision_response", 502);
  return value;
}

function providerSlug(value: unknown): string {
  if (typeof value !== "string" || !SLUG.test(value))
    throw new IntegrationError("invalid_convex_provision_response", 502);
  return value;
}

function providerDeployment(value: unknown): string {
  try {
    const name = convexDeploymentName(value);
    if (name === value) return name;
  } catch {
    // Use a response error for upstream data.
  }
  throw new IntegrationError("invalid_convex_provision_response", 502);
}

async function listTeams(token: string, teamScoped: boolean) {
  if (teamScoped) {
    const row = obj(await platform("/token_details", token));
    if (row.type !== "teamToken") throw new IntegrationError("invalid_convex_provision_response", 502);
    return [{ id: providerId(row.teamId), name: null, slug: null }];
  }
  const rows = await convexCheckedJson("convex_cloud", "https://api.convex.dev/api/teams",
    { method: "GET", headers: convexAuthHeaders(token, "Bearer") }, fetch);
  if (!Array.isArray(rows)) throw new IntegrationError("invalid_convex_provision_response", 502);
  return rows.map((raw) => {
    const row = obj(raw);
    return { id: providerId(row.id), name: providerName(row.name), slug: providerSlug(row.slug) };
  });
}

async function resolveTeam(value: unknown, token: string, teamScoped: boolean) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value !== "string" || !SLUG.test(value))
    throw new IntegrationError("invalid_convex_team");
  if (/^(0|[1-9][0-9]*)$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  const teams = await listTeams(token, teamScoped);
  const team = teams.find((candidate) => candidate.slug === value);
  if (team) return team.id;
  if (teamScoped) {
    const id = teams[0].id;
    const rows = obj(await platform(`/teams/${id}/projects?limit=1`, token)).items;
    if (Array.isArray(rows) && obj(rows[0]).teamSlug === value) return id;
    throw new IntegrationError("convex_use_team_id_for_team_token", 409);
  }
  throw new IntegrationError("convex_team_not_accessible_with_this_token", 409);
}

async function listProjects(args: Record<string, unknown>, token: string, teamScoped: boolean) {
  const { cursor, limit = 50 } = args;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new IntegrationError("invalid_convex_project_limit");
  if (cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 2048 || /[\x00-\x20\x7f]/.test(cursor)))
    throw new IntegrationError("invalid_convex_project_cursor");
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor !== undefined) params.set("cursor", cursor);
  const teamId = await resolveTeam(args.team, token, teamScoped);
  const result = obj(await platform(`/teams/${teamId}/projects?${params}`, token));
  const pagination = obj(result.pagination);
  if (!Array.isArray(result.items) || typeof pagination.hasMore !== "boolean")
    throw new IntegrationError("invalid_convex_provision_response", 502);
  const nextCursor = pagination.nextCursor;
  if (pagination.hasMore && (typeof nextCursor !== "string" || !nextCursor || nextCursor.length > 2048 || /[\x00-\x20\x7f]/.test(nextCursor)))
    throw new IntegrationError("invalid_convex_provision_response", 502);
  const projects = result.items.map((raw) => {
    const row = obj(raw);
    return {
      id: providerId(row.id),
      name: providerName(row.name),
      slug: providerSlug(row.slug),
      teamSlug: providerSlug(row.teamSlug),
      prodDeploymentName: row.prodDeploymentName == null ? null : providerDeployment(row.prodDeploymentName),
    };
  });
  return { teamId, projects, nextCursor: pagination.hasMore ? nextCursor : null };
}

async function createProject(args: Record<string, unknown>, token: string, teamScoped: boolean) {
  const name = connectionLabel(args.name);
  const teamId = await resolveTeam(args.team, token, teamScoped);
  const row = obj(await platform(`/teams/${teamId}/create_project`, token, {
    projectName: name,
    deploymentType: "prod",
  }));
  return {
    teamId,
    projectId: providerId(row.id ?? row.projectId),
    slug: providerSlug(row.slug),
    deploymentName: providerDeployment(row.deploymentName),
  };
}

export { createProject, listProjects, listTeams, platform };
