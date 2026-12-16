import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "stored-vercel-test-token";
const TEAM = "team_integration_test";
const selection = { user: "alice", connection: "work" };
const json = (body: unknown, status = 200) => Response.json(body, { status });

let temp: string;
let operations: typeof import("./vercel-operations");
let connectionService: typeof import("./connection-service");

beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), "mso-vercel-"));
  vi.stubEnv("OS_INFRA_STORE", path.join(temp, "infra.json"));
  vi.resetModules();
  const { mutateIntegrationState } = await import("./connection-storage");
  connectionService = await import("./connection-service");
  operations = await import("./vercel-operations");
  const { createConnectionIn, saveConnectionValues } = connectionService;
  const connections = await mutateIntegrationState(state => {
    state.users.alice = { id: "alice", uid: "alice-fixture", label: "Alice", connections: {}, defaults: {} };
    state.defaultUser = "alice";
    const personal = createConnectionIn(state, { user: "alice", connection: "personal", provider: "vercel" });
    const work = createConnectionIn(state, { ...selection, provider: "vercel" });
    return { personal, work };
  });
  await saveConnectionValues("vercel", { user: "alice", connection: "personal" }, { apiKey: "personal-vercel-token" }, connections.personal);
  await saveConnectionValues("vercel", selection, { apiKey: TOKEN, teamId: TEAM }, connections.work);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(temp, { recursive: true, force: true });
});

function provider(res: unknown, status?: number) {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json(res, status));
}

function requestAt(fetcher: ReturnType<typeof provider>, index = 0) {
  const [input, init] = fetcher.mock.calls[index];
  const url = new URL(String(input));
  expect(url.origin).toBe("https://api.vercel.com");
  expect(init?.redirect).toBe("error");
  return { url, init };
}

describe("bounded Vercel operations", () => {
  it("lists projects with the API token and team configured for the selected connection", async () => {
    const fetcher = provider({ projects: [{
      id: "prj_1", name: "site", framework: "sveltekit", env: [{ value: "project-secret" }],
      alias: [{ domain: "site.example.com", deployment: { env: "hidden" } }, { domain: { value: "withheld" } }],
    }] });
    await expect(operations.runVercelOperation("vercel.projects.list", {}, selection, fetcher)).resolves.toEqual([
      { id: "prj_1", name: "site", framework: "sveltekit", domains: ["site.example.com"] },
    ]);
    const { url, init } = requestAt(fetcher);
    expect(url.pathname).toBe("/v10/projects");
    expect(Object.fromEntries(url.searchParams)).toEqual({ teamId: TEAM, limit: "100" });
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("refuses team overrides, including a team on a personal connection", async () => {
    const fetcher = provider({ projects: [] });
    for (const connection of [selection.connection, "personal"]) {
      await expect(operations.runVercelOperation("vercel.projects.list", { teamId: "team_override" }, {
        ...selection, connection,
      }, fetcher)).rejects.toMatchObject({ code: "vercel_team_scope_mismatch" });
    }
    expect(fetcher).not.toHaveBeenCalled();
    await operations.runVercelOperation("vercel.projects.list", {}, { ...selection, connection: "personal" }, fetcher);
    expect(requestAt(fetcher).url.searchParams.has("teamId")).toBe(false);
  });

  it("returns bounded deployment metadata and the reason code for an errored deployment", async () => {
    const item = {
      uid: "dpl_1", url: { token: "nested" }, state: "ERROR", readySubstate: "blocked", errorCode: "BLOCKED_BY_TEAM",
      meta: { githubCommitSha: "a".repeat(40), githubCommitAuthorLogin: "alice", token: "hidden" },
      createdAt: 123,
    };
    const fetcher = provider({ deployments: [item, item] });
    const out = await operations.runVercelOperation("vercel.deployments.list", { project: "site", limit: 1, target: "production" }, selection, fetcher);
    expect(out).toEqual([{
      id: "dpl_1", url: undefined, state: "ERROR", readySubstate: "blocked", errorCode: "BLOCKED_BY_TEAM",
      commitSha: "a".repeat(40), authorLogin: "alice", createdAt: 123,
    }]);
    const { url } = requestAt(fetcher);
    expect(url.pathname).toBe("/v7/deployments");
    expect(Object.fromEntries(url.searchParams)).toEqual({ teamId: TEAM, projectId: "site", target: "production", limit: "1" });
  });

  it("filters environment metadata by target and discards values and unexpected objects", async () => {
    const fetcher = provider({ envs: [
      { key: "PUBLIC_URL", target: ["production", "preview", { value: "hidden" }], type: "plain", value: "ignored" },
      { key: "DATABASE_URL", target: "production", type: "sensitive", value: "secret" },
      { key: "ON_PREVIEW", target: ["preview"], type: "sensitive" },
      { key: { value: "hidden" }, target: ["production"], type: { value: "hidden" } },
    ] });
    await expect(operations.runVercelOperation("vercel.env.presence", { project: "site", target: "production" }, selection, fetcher)).resolves.toEqual([
      { key: "PUBLIC_URL", target: ["production", "preview"], type: "plain" },
      { key: "DATABASE_URL", target: ["production"], type: "sensitive" },
    ]);
    const { url } = requestAt(fetcher);
    expect(url.pathname).toBe("/v10/projects/site/env");
    expect(Object.fromEntries(url.searchParams)).toEqual({ teamId: TEAM, decrypt: "false" });
  });

  it.each(["DB_SECRET", "PUBLIC_SOMETHING_KEY", "PUBLIC_API_TOKEN", "PUBLIC_DATABASE_URL"])("rejects public writes to %s", async key => {
    const fetcher = provider({});
    await expect(operations.runVercelOperation("vercel.env.upsertPublic", {
      project: "site", key, value: "app.example.com", target: "production",
    }, selection, fetcher)).rejects.toMatchObject({ code: "vercel_public_environment_name_required" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses a token under an innocent public name, without making a request", async () => {
    const fetcher = provider({});
    const values = ["ghp_" + "a".repeat(32), "https://u:p@db.example.test", "https://example.test/?api_key=private"];
    for (const value of values) {
      await expect(operations.runVercelOperation("vercel.env.upsertPublic", {
        project: "site", key: "PUBLIC_URL", value, target: "production",
      }, selection, fetcher)).rejects.toMatchObject({ code: "secret_input_forbidden" });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects an ambiguous list or a contradictory write receipt", async () => {
    await expect(operations.runVercelOperation("vercel.env.presence",
      { project: "site", target: "production" }, selection, provider({})))
      .rejects.toMatchObject({ code: "invalid_vercel_list_response" });
    await expect(operations.runVercelOperation("vercel.env.upsertPublic",
      { project: "site", target: "production", key: "PUBLIC_URL", value: "example.test" },
      selection, provider({ created: { id: "one", key: "OTHER" } })))
      .rejects.toMatchObject({ code: "invalid_vercel_environment_response" });
  });

  it("uses the upsert query for plain variables and suppresses reflected values", async () => {
    const fetcher = provider({ created: { id: "environment1", value: "https://app.example.com" }, failed: [] }, 201);
    await expect(operations.runVercelOperation("vercel.env.upsertPublic", {
      project: "site", key: "PUBLIC_URL", value: "https://app.example.com", target: "production",
    }, selection, fetcher)).resolves.toEqual({ id: "environment1", key: "PUBLIC_URL", target: ["production"], action: "upserted" });
    const { url, init } = requestAt(fetcher);
    expect(url.pathname).toBe("/v10/projects/site/env");
    expect(Object.fromEntries(url.searchParams)).toEqual({ teamId: TEAM, upsert: "true" });
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      key: "PUBLIC_URL", value: "https://app.example.com", target: ["production"], type: "plain",
    });
  });

  it("returns bounded build output for raw event arrays and redacts assignments and tokens", async () => {
    const fetcher = provider([
      { type: "stdout", created: 123, payload: { text: `Compiling\nBearer short\nraw ${TOKEN}\nDATABASE_URL='db-long value'\npassword="over\nmultiple lines"\nAPI_SECRET=very private`, token: "nested-secret" } },
      { type: "stderr", text: "build output ".repeat(1300) + " oversized" },
      { type: "stderr", text: "outside limit" },
    ]);
    const out = await operations.runVercelOperation("vercel.deployment.logs", { deploymentId: "dpl_1", limit: 2 }, selection, fetcher);
    expect(out).toMatchObject([{ type: "stdout", created: 123, text: expect.stringContaining("Compiling") }, { type: "stderr" }]);
    expect(JSON.stringify(out)).not.toMatch(/short|stored-vercel|db-long|multiple lines|very private|nested-secret|outside limit|oversized/);
    const { url } = requestAt(fetcher);
    expect(url.pathname).toBe("/v3/deployments/dpl_1/events");
    expect(Object.fromEntries(url.searchParams)).toEqual({ teamId: TEAM, limit: "2", direction: "backward", follow: "0", builds: "1" });
  });

  it.each([true, false])("redeploys the original project and target with cache setting %s", async useBuildCache => {
    const fetcher = provider({ id: "dpl_new", readyState: "QUEUED", url: "preview.vercel.app", apiKey: TOKEN }, 201);
    fetcher.mockResolvedValueOnce(json({ id: "dpl_old", name: "site", projectId: "prj_source", target: "production", env: { TOKEN } }));
    await expect(operations.runVercelOperation("vercel.deployment.redeploy", { deploymentId: "dpl_old", useBuildCache }, selection, fetcher))
      .resolves.toEqual({ id: "dpl_new", state: "QUEUED", url: "preview.vercel.app" });
    expect(requestAt(fetcher).url.pathname).toBe("/v13/deployments/dpl_old");
    const { url, init } = requestAt(fetcher, 1);
    expect(url.pathname).toBe("/v13/deployments");
    expect(Object.fromEntries(url.searchParams)).toEqual({ teamId: TEAM, forceNew: "1", ...(useBuildCache ? { withCache: "1" } : {}) });
    expect(JSON.parse(String(init?.body))).toEqual({ deploymentId: "dpl_old", name: "site", project: "prj_source", target: "production" });
  });

  it("shows domain status without returning challenge values or arbitrary verification fields", async () => {
    const fetcher = provider({ domains: [{ name: "app.example.com", verified: false, verification: [
      { domain: "_verify.app.example.com", type: "TXT", value: "dns-challenge", other: { secret: "nested" } },
    ] }] });
    await expect(operations.runVercelOperation("vercel.domains.list", { project: "site" }, selection, fetcher)).resolves.toEqual([
      { name: "app.example.com", verified: false, configuredBy: undefined, verification: [{ domain: "_verify.app.example.com", type: "TXT" }] },
    ]);
  });

  it("rejects path escape input and returns sanitized transport and provider errors", async () => {
    const fetcher = provider({ token: TOKEN }, 403);
    await expect(operations.runVercelOperation("vercel.env.presence", { project: "../team", target: "preview" }, selection, fetcher))
      .rejects.toMatchObject({ code: "invalid_vercel_project" });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(operations.runVercelOperation("vercel.projects.list", {}, selection, fetcher))
      .rejects.toMatchObject({ code: "vercel_http_403", message: "vercel_http_403" });
    fetcher.mockRejectedValueOnce(new Error(TOKEN));
    await expect(operations.runVercelOperation("vercel.projects.list", {}, selection, fetcher))
      .rejects.toMatchObject({ code: "vercel_request_failed", message: "vercel_request_failed" });
  });
});
