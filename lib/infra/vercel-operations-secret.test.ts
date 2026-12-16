import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";

it("normalizes a private target and never permits a public or development destination", async () => {
  const { validateVercelSecretTarget } = await import("./vercel-operations-input");
  expect(validateVercelSecretTarget({ project: " site ", key: "DATABASE_URL", target: ["production", "preview", "preview"], teamId: "team_1" }))
    .toEqual({ project: "site", key: "DATABASE_URL", target: ["preview", "production"], teamId: "team_1" });
  expect(() => validateVercelSecretTarget({ project: "site", key: "PUBLIC_API_KEY", target: "production" }))
    .toThrow("vercel_secret_name_required");
  expect(() => validateVercelSecretTarget({ project: "site", key: "NEXT_PUBLIC_URL", target: "production" }))
    .toThrow("vercel_secret_name_required");
  expect(() => validateVercelSecretTarget({ project: "site", key: "DATABASE_URL", target: "development" }))
    .toThrow("invalid_vercel_target");
});

it("uses the exact stored credential revision for sensitive upsert and suppresses the private value", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "mso-vercel-secret-"));
  vi.stubEnv("OS_INFRA_STORE", path.join(temp, "infra.json"));
  vi.resetModules();
  try {
    const { mutateIntegrationState } = await import("./connection-storage");
    const { createConnectionIn, saveConnectionValues, credentialSnapshot } = await import("./connection-service");
    const { setVercelSecret } = await import("./vercel-operations");
    const selection = { user: "alice", connection: "work" };
    const connection = await mutateIntegrationState(state => {
      state.users.alice = { id: "alice", uid: "alice-test", label: "Alice", connections: {}, defaults: {} };
      return createConnectionIn(state, { ...selection, provider: "vercel" });
    });
    await saveConnectionValues("vercel", selection, { apiKey: "stored-vercel-token", teamId: "team_1" }, connection);
    const expected = (await credentialSnapshot("vercel", selection)).connection;
    const args = { project: "site", key: "DATABASE_URL", target: "production" };
    const value = "private-value-echo";
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ created: { id: value, value }, failed: [] }, { status: 201 }));
    await expect(setVercelSecret(args, value, selection, fetcher, expected)).resolves.toEqual({
      id: null, key: "DATABASE_URL", target: ["production"], type: "sensitive", action: "upserted",
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("https://api.vercel.com/v10/projects/site/env?teamId=team_1&upsert=true");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer stored-vercel-token");
    expect(JSON.parse(String(init?.body))).toEqual({ key: "DATABASE_URL", value, target: ["production"], type: "sensitive" });
    fetcher.mockResolvedValueOnce(Response.json({ created: [], failed: [{ message: value }] }, { status: 201 }));
    await expect(setVercelSecret(args, value, selection, fetcher, expected))
      .rejects.toMatchObject({ code: "vercel_environment_upsert_failed", message: "vercel_environment_upsert_failed" });
    await saveConnectionValues("vercel", selection, { apiKey: "different-vercel-token", teamId: "team_2" }, expected);
    fetcher.mockClear();
    await expect(setVercelSecret(args, value, selection, fetcher, expected))
      .rejects.toMatchObject({ code: "connection_changed_reopen_setup" });
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    await fs.rm(temp, { recursive: true, force: true });
  }
});
