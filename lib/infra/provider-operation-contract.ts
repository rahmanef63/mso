/** One allowlist shared by the dispatcher, form grants, support matrix and MCP schemas. */
const repository = ["owner", "repo"];
const githubTarget = [...repository, "expectedLogin", "repoId", "baseSha", "sha"];
const project = ["project", "teamId"];
export const PROVIDER_FIELDS = {
  "vercel.projects.list": ["teamId"],
  "vercel.deployments.list": [...project, "target", "limit"],
  "vercel.deployment.logs": ["teamId", "deploymentId", "limit"],
  "vercel.deployment.redeploy": ["teamId", "deploymentId", "useBuildCache"],
  "vercel.env.presence": [...project, "target"],
  "vercel.env.upsertPublic": [...project, "key", "target", "value"],
  "vercel.env.secretSetup": [...project, "key", "target"],
  "vercel.domains.list": project,
  "github.repo.access": [...repository, "expectedLogin", "repoId"],
  "github.branch.push": [...githubTarget, "branch", "bundlePath", "bundleSha256"],
  "github.check.retry": [...githubTarget, "number", "runId", "jobId", "attempt", "apply"],
  "github.pr.ready": [...githubTarget, "number"],
  "github.issue.create": [...repository, "title", "body", "labels"],
  "github.pr.create": [...githubTarget, "head", "base", "title", "body", "draft"],
  "github.pr.merge": [...githubTarget, "number", "method"],
  "github.commit.status": [...repository, "ref"],
  "convex.teams.list": [],
  "convex.projects.list": ["team", "cursor", "limit"],
  "convex.project.create": ["team", "name"],
  "convex.deployKey.create": ["deploymentName", "name"],
  "convex.env.secretSetup": ["deploymentName", "key"],
} as const;

type Operation = keyof typeof PROVIDER_FIELDS;
export const PROVIDER_OPERATIONS = Object.keys(PROVIDER_FIELDS) as Operation[];
export const CONVEX_PROVISION_OPERATIONS = PROVIDER_OPERATIONS.filter(
  (id): id is Extract<Operation, `convex.${string}`> => id.startsWith("convex."),
);
export const ENVIRONMENT_OPERATIONS = PROVIDER_OPERATIONS.filter(
  (id): id is Extract<Operation, `${string}.env.secretSetup`> => id.endsWith(".env.secretSetup"),
);

export function isEnvironmentSetup(operation: unknown): operation is typeof ENVIRONMENT_OPERATIONS[number] {
  return ENVIRONMENT_OPERATIONS.some(id => id === operation);
}

export function isProviderOperation(operation: unknown): operation is Operation {
  return typeof operation === "string" && Object.hasOwn(PROVIDER_FIELDS, operation);
}
