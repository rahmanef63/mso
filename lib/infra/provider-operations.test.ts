import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const deploymentName = "happy-otter-123";
const deployKey = "prod:" + deploymentName + "|synthetic-key-for-local-smoke";
const providerValues = {
  github: { apiKey: "fixture-github-access" },
  convex: { teamToken: "fixture-management-access" },
  vercel: { apiKey: "fixture-vercel-access", teamId: "team_test" },
};
const user = "operations";
let root: string;
const json = (body: unknown) => Response.json(body);
const stored = (provider: keyof typeof providerValues) => ({ user, provider, connection: provider + "-selected" });

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-provider-workflow-"));
  for (const key of ["OS_FS_READ_ROOTS", "OS_FS_WRITE_ROOTS"]) vi.stubEnv(key, root);
  vi.stubEnv("OS_INFRA_STORE", path.join(root, "private.json"));
  vi.resetModules();
  const { mutateIntegrationState } = await import("./connection-storage");
  const { createConnectionIn } = await import("./connection-service");
  await mutateIntegrationState(state => {
    state.users[user] = { id: user, uid: "synthetic", label: "Ops", connections: {}, defaults: {} };
    for (const provider of ["github", "convex", "vercel"] as const) {
      const selection = stored(provider);
      const authMethod = provider === "convex" ? "team" : "direct";
      const other = createConnectionIn(state, { ...selection, connection: "default", authMethod });
      other.values = { apiKey: "wrong-default" };
      createConnectionIn(state, { ...selection, authMethod }).values = providerValues[provider];
    }
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

it("provisions a private connection, deploys through the project CLI, and creates an issue and a PR", async () => {
  const { executeIntegrationAction } = await import("./connection-dispatch");
  const projectPath = path.join(root, "project");
  await fs.mkdir(path.join(projectPath, "convex"), { recursive: true });
  await fs.mkdir(path.join(projectPath, "node_modules/.bin"), { recursive: true });
  // The subprocess receives the key only through its isolated environment.
  await fs.writeFile(path.join(projectPath, "node_modules/.bin/convex"), [
    "#!/bin/sh", 'test "$#" = 2 && test "$1" = deploy && test "$2" = --yes || exit 1',
    'case "$CONVEX_DEPLOY_KEY" in prod:happy-otter-123\\|*) exit 0;; *) exit 2;; esac',
  ].join("\n"), { mode: 0o755 });
  const requests: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit) => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    const auth = new Headers(init.headers).get("authorization");
    if (url.origin === "https://api.github.com") {
      expect(auth).toBe("Bearer " + providerValues.github.apiKey);
      expect(init.method).toBe("POST");
      if (url.pathname === "/repos/test/project/issues")
        return json({ number: 1, title: "Track", html_url: "https://github.com/test/project/issues/1" });
      if (url.pathname === "/repos/test/project/pulls")
        return json({ number: 2, title: "Ship", html_url: "https://github.com/test/project/pull/2" });
    }
    expect(url.origin).toBe("https://api.convex.dev");
    if (url.pathname === "/api/deployment/url_for_key") {
      expect(JSON.parse(String(init.body))).toEqual({ deployKey });
      return json("https://" + deploymentName + ".convex.cloud");
    }
    expect(auth).toBe("Bearer " + providerValues.convex.teamToken);
    if (url.pathname === "/v1/teams/123/create_project") return json({ id: 8, slug: "project", deploymentName });
    if (url.pathname.endsWith("/create_deploy_key")) return json({ deployKey });
    throw new Error("Unexpected provider request");
  }));
  const outputs: unknown[] = [];
  const run = async (provider: "convex" | "github", operation: string, args: Record<string, unknown>, connection = stored(provider).connection) => {
    const envelope = { user, provider, connection, operation, arguments: args };
    const before = requests.length;
    await expect(executeIntegrationAction(envelope)).rejects.toMatchObject({ code: "confirmation_required" });
    expect(requests).toHaveLength(before);
    const result = await executeIntegrationAction({ ...envelope, confirm: true });
    outputs.push(envelope, result);
    return (result as { result: Record<string, unknown> }).result;
  };
  const project = await run("convex", "convex.project.create", { name: "Project", team: 123 });
  const saved = await run("convex", "convex.deployKey.create", { name: "Release", deploymentName: project.deploymentName });
  expect(saved).toMatchObject({ saved: true, deploymentName });
  const deployed = await run("convex", "convex.project.deploy", { deploymentName, projectPath }, String(saved.connection));
  expect(deployed.deployed).toBe(true);
  const repo = { owner: "test", repo: "project" };
  expect((await run("github", "github.issue.create", { ...repo, title: "Track" })).number).toBe(1);
  expect((await run("github", "github.pr.create", { ...repo, title: "Ship", head: "feature/release", base: "main" })).number).toBe(2);
  for (const secret of [deployKey, ...Object.values(providerValues).flatMap(values => Object.values(values)).filter(v => v.startsWith("fixture-"))])
    expect(JSON.stringify(outputs)).not.toContain(secret);
});

it("rejects unsafe inputs before any provider request", async () => {
  const { executeIntegrationAction } = await import("./connection-dispatch");
  const http = vi.fn();
  vi.stubGlobal("fetch", http);
  const target = { project: "site", target: "preview" };
  const vercel = { ...stored("vercel"), confirm: true };
  for (const suffix of ["KEY", "SECRET", "TOKEN"]) {
    await expect(executeIntegrationAction({ ...vercel, operation: "vercel.env.upsertPublic",
      arguments: { ...target, key: "PUBLIC_MY_" + suffix, value: "x" } })).rejects.toMatchObject({ code: "vercel_public_environment_name_required" });
  }
  await expect(executeIntegrationAction({ ...vercel, operation: "vercel.env.secretSetup",
    arguments: { ...target, key: "API_TOKEN", value: "hidden" } })).rejects.toMatchObject({ code: "secret_input_forbidden" });
  await expect(executeIntegrationAction({ ...vercel, operation: "github.commit.status" })).rejects.toMatchObject({ code: "provider_operation_mismatch" });
  await expect(executeIntegrationAction({ ...vercel, operation: "vercel.projects.list",
    arguments: { url: "https://example.com" } })).rejects.toMatchObject({ code: "invalid_tool_arguments" });
  expect(http).not.toHaveBeenCalled();
});

it("binds an environment form to the current team, connection revision, key and project, even under replay", async () => {
  const { consumeIntegrationSetup, openIntegrationSetup, describeIntegrationSetup } = await import("./setup-capability");
  const { mutateIntegrationState } = await import("./connection-storage");
  const purpose = { operation: "vercel.env.secretSetup", arguments: { project: "site", key: "AUTH_KEY", target: "production" }, confirm: true };
  const open = () => openIntegrationSetup("vercel", "test-owner", undefined, stored("vercel"), purpose);
  const grant = await open();
  const schema = await describeIntegrationSetup(grant.token);
  expect(schema.fields).toHaveLength(1);
  expect(schema.fields[0]).toMatchObject({ key: "environmentValue", secret: true });
  expect(schema.fields[0].description).toContain("team_test / site / production");
  const value = "  synthetic-spaced-input  ";
  const http = vi.fn(async (_input: RequestInfo | URL, init: RequestInit) => {
    expect(JSON.parse(String(init.body))).toEqual({ key: "AUTH_KEY", target: ["production"], value, type: "sensitive" });
    return json({ created: { id: "abc", value }, failed: [] });
  });
  vi.stubGlobal("fetch", http);
  await expect(consumeIntegrationSetup(grant.token, { environmentValue: value, project: "other" }))
    .rejects.toMatchObject({ code: "invalid_fields" });
  const results = await Promise.allSettled([1, 2].map(() => consumeIntegrationSetup(grant.token, { environmentValue: value })));
  expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
  expect(JSON.stringify(results)).not.toContain(value);
  expect(http).toHaveBeenCalledTimes(1);
  const second = await open();
  await mutateIntegrationState(state => { state.users[user].connections.vercel["vercel-selected"].revision++; });
  await expect(consumeIntegrationSetup(second.token, { environmentValue: value })).rejects.toMatchObject({ code: "connection_changed_reopen_setup" });
  expect(http).toHaveBeenCalledTimes(1);
});
