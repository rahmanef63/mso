import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const TEAM_TOKEN = "synthetic_team_token_for_provision";
const DEPLOYMENT = "happy-otter-123";
const DEPLOY_KEY = `prod:${DEPLOYMENT}|synthetic_key_for_provision`;
const SELECTION = { user: "alice", connection: "platform" };
const ORIGIN = `https://${DEPLOYMENT}.us-east-1.convex.cloud`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-convex-provision-"));
  process.env.OS_INFRA_STORE = path.join(root, "infra.json");
  vi.resetModules();
  const { mutateIntegrationState } = await import("./connection-storage");
  const { createConnectionIn } = await import("./connection-service");
  await mutateIntegrationState((state) => {
    state.users.alice = { id: "alice", uid: "test-alice", label: "Alice", connections: {}, defaults: {} };
    state.defaultUser = "alice";
    const connection = createConnectionIn(state, { ...SELECTION, provider: "convex", authMethod: "team" });
    connection.values = { teamToken: TEAM_TOKEN };
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.OS_INFRA_STORE;
  await fs.rm(root, { recursive: true, force: true });
});

it("lists the team for the named token and pages its projects without returning raw provider data", async () => {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${TEAM_TOKEN}`);
    if (url.endsWith("/token_details")) return json({ type: "teamToken", teamId: 42, name: TEAM_TOKEN });
    expect(url).toBe("https://api.convex.dev/v1/teams/42/projects?limit=5&cursor=page%2B1");
    return json({
      items: [{ id: 7, name: "My app", slug: "my-app", teamSlug: "my-team", prodDeploymentName: DEPLOYMENT, ignored: TEAM_TOKEN }],
      pagination: { hasMore: true, nextCursor: "page+2" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const { runConvexProvision } = await import("./convex-provision");
  await expect(runConvexProvision("convex.teams.list", {}, { user: "alice" })).rejects.toMatchObject({ code: "connection_required" });
  expect(fetchMock).not.toHaveBeenCalled();
  await expect(runConvexProvision("convex.teams.list", {}, SELECTION)).resolves.toEqual({
    teams: [{ id: 42, name: null, slug: null }],
  });
  await expect(runConvexProvision("convex.projects.list", { team: "42", limit: 5, cursor: "page+1" }, SELECTION)).resolves.toEqual({
    teamId: 42,
    projects: [{ id: 7, name: "My app", slug: "my-app", teamSlug: "my-team", prodDeploymentName: DEPLOYMENT }],
    nextCursor: "page+2",
  });
});

it("uses the PAT's team discovery to create the requested project and production deployment together", async () => {
  const { mutateIntegrationState } = await import("./connection-storage");
  await mutateIntegrationState((state) => {
    const connection = state.users.alice.connections.convex.platform;
    connection.authMethod = "personal";
    connection.values = { personalToken: "synthetic_pat_for_provision" };
  });
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer synthetic_pat_for_provision");
    if (url === "https://api.convex.dev/api/teams") return json([{ id: 42, name: "My team", slug: "my-team" }]);
    expect(url).toBe("https://api.convex.dev/v1/teams/42/create_project");
    expect(JSON.parse(String(init.body))).toEqual({ projectName: "My app", deploymentType: "prod" });
    return json({ id: 7, slug: "my-app", deploymentName: DEPLOYMENT });
  });
  vi.stubGlobal("fetch", fetchMock);
  const { runConvexProvision } = await import("./convex-provision");
  await expect(runConvexProvision("convex.project.create", { team: "my-team", name: "My app" }, SELECTION)).resolves.toEqual({
    teamId: 42, projectId: 7, slug: "my-app", deploymentName: DEPLOYMENT,
  });
});

it("saves the deployment key privately without replacing any connection or default", async () => {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/create_deploy_key")) {
      expect(JSON.parse(String(init.body))).toEqual({ name: "release", allowedActions: ["deployment:deploy"] });
      return json({ deployKey: DEPLOY_KEY });
    }
    expect(url).toBe("https://api.convex.dev/api/deployment/url_for_key");
    expect(JSON.parse(String(init.body))).toEqual({ deployKey: DEPLOY_KEY });
    return json(ORIGIN);
  });
  vi.stubGlobal("fetch", fetchMock);
  const { runConvexProvision } = await import("./convex-provision");
  const { readIntegrationState, INFRA_STORE_PATH } = await import("./connection-storage");
  const args = { deploymentName: DEPLOYMENT, name: "release" };
  const result = await runConvexProvision("convex.deployKey.create", args, SELECTION);
  expect(result).toMatchObject({ user: "alice", provider: "convex", deploymentName: DEPLOYMENT, name: "release", saved: true });
  if (!("connection" in result)) throw new Error("missing saved connection");
  expect(JSON.stringify(result)).not.toContain(DEPLOY_KEY);
  const { users } = await readIntegrationState();
  expect(users.alice.defaults.convex).toBe("platform");
  expect(users.alice.connections.convex[result.connection]).toMatchObject({
    authMethod: "deployment", values: { deployKey: DEPLOY_KEY, deploymentName: DEPLOYMENT },
  });
  expect((await fs.stat(INFRA_STORE_PATH)).mode & 0o777).toBe(0o600);
  await expect(runConvexProvision("convex.deployKey.create", args, SELECTION)).rejects.toMatchObject({ code: "connection_exists" });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("revokes a mismatched key without creating a connection", async () => {
  const wrong = DEPLOY_KEY.replace(DEPLOYMENT, "other-deployment");
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/create_deploy_key")) return json({ deployKey: wrong });
    expect(url).toContain(`/deployments/${DEPLOYMENT}/delete_deploy_key`);
    expect(JSON.parse(String(init.body))).toEqual({ id: wrong });
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  const { runConvexProvision } = await import("./convex-provision");
  const { readIntegrationState } = await import("./connection-storage");
  await expect(runConvexProvision("convex.deployKey.create", { deploymentName: DEPLOYMENT, name: "release" }, SELECTION))
    .rejects.toMatchObject({ code: "invalid_convex_deploy_key_response" });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(Object.keys((await readIntegrationState()).users.alice.connections.convex)).toEqual(["platform"]);
});

it("writes a secret to the resolved regional deployment and revokes the ephemeral credential", async () => {
  const value = "secret value with whitespace\n";
  let keyName = "";
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push(url);
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/create_deploy_key")) {
      keyName = body.name;
      expect(body.allowedActions).toEqual(["deployment:env:write"]);
      return json({ deployKey: DEPLOY_KEY });
    }
    if (url.endsWith("/url_for_key")) return json(ORIGIN);
    if (url.endsWith("/delete_deploy_key")) {
      expect(body).toEqual({ id: keyName });
      return json({});
    }
    expect(url).toBe(`${ORIGIN}/api/v1/update_environment_variables`);
    expect(new Headers(init.headers).get("authorization")).toBe(`Convex ${DEPLOY_KEY}`);
    expect(body).toEqual({ changes: [{ name: "PRIVATE_TOKEN", value, secret: true }] });
    return json({ changes: [{ name: "PRIVATE_TOKEN", after: { secret: true } }], ignored: value });
  }));
  const { setConvexSecret } = await import("./convex-provision");
  await expect(setConvexSecret({ deploymentName: DEPLOYMENT, key: "PRIVATE_TOKEN" }, value, SELECTION)).resolves.toEqual({
    deploymentName: DEPLOYMENT, key: "PRIVATE_TOKEN", updated: true,
  });
  expect(calls).toHaveLength(4);
  expect(calls.at(-1)).toMatch(/\/delete_deploy_key$/);
});

it("explains a deploy management 404 using the selected connection", async () => {
  const project = path.join(root, "project");
  process.env.OS_FS_READ_ROOTS = root;
  process.env.OS_FS_WRITE_ROOTS = root;
  try {
    await fs.mkdir(path.join(project, "convex"), { recursive: true });
    await fs.mkdir(path.join(project, "node_modules", ".bin"), { recursive: true });
    await fs.writeFile(path.join(project, "node_modules", ".bin", "convex"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const { withIntegrationSelection } = await import("./connection-service");
    const { deployConvexCloudProject } = await import("./convex-cloud-runner");
    const runCli = vi.fn();
    const fetchImpl = vi.fn(async () => json({ detail: TEAM_TOKEN }, 404));
    await expect(withIntegrationSelection(SELECTION, () =>
      deployConvexCloudProject({ deploymentName: DEPLOYMENT, projectPath: project }, { fetchImpl, runCli }),
    )).rejects.toMatchObject({
      code: "convex_deployment_not_accessible_with_this_token",
      message: expect.stringContaining("select a connection with access to its team"),
    });
    expect(runCli).not.toHaveBeenCalled();
  } finally {
    delete process.env.OS_FS_READ_ROOTS;
    delete process.env.OS_FS_WRITE_ROOTS;
  }
});

it("revokes the minted key if the selected management credential rotates before the local write", async () => {
  const { mutateIntegrationState, readIntegrationState } = await import("./connection-storage");
  const revoked = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/create_deploy_key")) return json({ deployKey: DEPLOY_KEY });
    if (url.endsWith("/url_for_key")) {
      await mutateIntegrationState((state) => {
        const connection = state.users.alice.connections.convex.platform;
        connection.values.teamToken = "rotated_team_token";
        connection.revision++;
      });
      return json(ORIGIN);
    }
    expect(url).toContain(`/deployments/${DEPLOYMENT}/delete_deploy_key`);
    revoked(JSON.parse(String(init.body)));
    return json({});
  }));
  const { runConvexProvision } = await import("./convex-provision");
  await expect(runConvexProvision("convex.deployKey.create", { deploymentName: DEPLOYMENT, name: "release" }, SELECTION))
    .rejects.toMatchObject({ code: "connection_changed" });
  expect(revoked).toHaveBeenCalledWith({ id: DEPLOY_KEY });
  expect(Object.keys((await readIntegrationState()).users.alice.connections.convex)).toEqual(["platform"]);
});
