import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

let root: string;
const selection = { user: "operator", provider: "convex", connection: "team" };
const environment = {
  operation: "convex.env.secretSetup", confirm: true,
  arguments: { key: "WEBHOOK_PASSWORD", deploymentName: "cloud-example-123" },
};
const principal = "mcp-client:environment-contract";
const secret = "never-serialize-this-fixture";

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-environment-contract-"));
  vi.stubEnv("OS_INFRA_STORE", path.join(root, "connections.json"));
  vi.resetModules();
  const { mutateIntegrationState } = await import("@/lib/infra/connection-storage");
  const { createConnectionIn } = await import("@/lib/infra/connection-service");
  await mutateIntegrationState(state => {
    const id = selection.user;
    state.users[id] = { id, uid: "synthetic", label: "Operator", connections: {}, defaults: {} };
    createConnectionIn(state, { ...selection, authMethod: "team" }).values = { teamToken: secret };
  });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
  vi.resetModules();
});

type PrivateSetup = { integrationSetup?: { token: string } };
function checkPrivateForm(meta: PrivateSetup | undefined, visible: unknown) {
  const token = meta?.integrationSetup?.token;
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(JSON.stringify(visible)).not.toContain(token);
  expect(JSON.stringify(visible)).toContain(environment.arguments.key);
  expect(JSON.stringify(visible)).toContain(environment.arguments.deploymentName);
  expect(JSON.stringify([visible, meta])).not.toContain(secret);
}

it.each(["full", "chatgpt"] as const)("serves a private form through execute and setup_open in %s", async toolProfile => {
  const { dispatch } = await import("./dispatch");
  const call = (name: string, args: Record<string, unknown>, scope: "exec" | "write" | "read") =>
    dispatch({ id: 1, method: "tools/call", params: { name, arguments: { ...selection, ...args } } },
      scope, "test", { principal, sessionId: "environment-contract", toolProfile });
  for (const action of ["execute", "setup_open"]) {
    const name = "integration_" + action;
    const argsFor = (data: typeof environment) => action === "execute" ? data : { environment: data };
    const scope = action === "execute" ? "exec" : "write";
    const answer = await call(name, argsFor(environment), scope);
    expect(answer.error).toBeUndefined();
    const { _meta, ...visible } = answer.result as { _meta?: PrivateSetup };
    checkPrivateForm(_meta, visible);
    for (const denied of [
      await call(name, argsFor(environment), "read"),
      await call(name, argsFor({ ...environment, confirm: false }), scope),
      await call(name, argsFor({ ...environment, arguments: Object.assign({ value: secret }, environment.arguments) }), scope),
    ]) {
      expect(denied.error ?? (denied.result as { isError: boolean })?.isError).toBeTruthy();
      expect(JSON.stringify(denied)).not.toMatch(/integrationSetup|never-serialize-this-fixture/);
    }
  }
}, 30000);

it("preserves private metadata across the compact action router without serializing it", async () => {
  const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
  const { V3_INTEGRATION_TOOL } = await import("./v3/tools-v3-integration-vault");
  const { capabilityPrivateMeta } = await import("@/lib/capabilities/tool");
  for (const action of ["execute", "setup_open"]) {
    const answer = await executeCapabilityCall({
      tool: V3_INTEGRATION_TOOL, scope: "exec", actor: principal,
      args: { action, ...selection, ...(action === "execute" ? environment : { environment }) },
    });
    expect(answer.kind).toBe("success");
    if (answer.kind === "success") checkPrivateForm(capabilityPrivateMeta(answer.result as object), answer);
  }
}, 30000);
