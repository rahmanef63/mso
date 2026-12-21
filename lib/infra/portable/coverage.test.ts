import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let root: string;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-transfer-coverage-")); process.env.OS_INFRA_STORE = path.join(root, "infra.json"); vi.resetModules(); });
afterEach(async () => { delete process.env.OS_INFRA_STORE; await fs.rm(root, { recursive: true, force: true }); vi.resetModules(); });
const PASS = "long-synthetic-passphrase";

it("maps every credential field of every built-in method, so one connection cannot fail a whole export", async () => {
  const { connectionCatalog, connectionMethods } = await import("../connection-registry"), { FIELD_MAP } = await import("./mapping");
  const unmapped = connectionCatalog().flatMap((provider) => {
    const native = new Set(Object.values(FIELD_MAP[provider.id] ?? {}));
    return connectionMethods(provider.id, "direct").flatMap((method) => method.fields.filter((field) => !native.has(field.key)).map((field) => `${provider.id}/${method.id}/${field.key}`));
  });
  expect(unmapped).toEqual([]);
});

it("round-trips Convex deployment and Telegram credentials, and exports them raw without the derived kind", async () => {
  const { integrationManage } = await import("../connection-manage"), { withIntegrationSelection } = await import("../connection-service"), store = await import("../store");
  await integrationManage({ action: "user.create", user: "alice", confirm: true });
  await integrationManage({ action: "connection.create", user: "alice", provider: "convex", connection: "prod", source: "direct", authMethod: "deployment", confirm: true });
  await integrationManage({ action: "connection.create", user: "alice", provider: "telegram", connection: "bot", source: "direct", confirm: true });
  const convex = { deployKey: "prod:happy-otter-123|synthetic_deploy_key_value", deploymentName: "happy-otter-123" };
  const telegram = { botToken: "123456789:synthetic_telegram_bot_token", webhookSecret: "synthetic_hook" };
  await withIntegrationSelection({ user: "alice", connection: "prod" }, () => store.setInfraProvider("convex", convex));
  await withIntegrationSelection({ user: "alice", connection: "bot" }, () => store.setInfraProvider("telegram", telegram));

  const { exportRawCredentials } = await import("./raw-export"), raw = JSON.parse((await exportRawCredentials(undefined, "json")).content);
  expect(raw.users[0].connections.map((row: { values: unknown }) => row.values)).toEqual([
    { CONVEX_DEPLOY_KEY: convex.deployKey, CONVEX_DEPLOYMENT_NAME: convex.deploymentName },
    { TELEGRAM_BOT_TOKEN: telegram.botToken, TELEGRAM_WEBHOOK_SECRET: telegram.webhookSecret },
  ]);

  const api = await import("./data"), { readIntegrationState } = await import("../connection-storage");
  const envelope = await api.exportIntegrationData({ includeSecrets: true, passphrase: PASS });
  const preview = await api.importIntegrationData(envelope, { passphrase: PASS, prefix: "copy-" });
  await api.importIntegrationData(envelope, { passphrase: PASS, prefix: "copy-", apply: true, confirm: preview.planId });
  const copy = (await readIntegrationState()).users["copy-alice"].connections;
  expect(copy.convex.prod).toMatchObject({ authMethod: "deployment", values: convex });
  expect(copy.telegram.bot.values).toEqual(telegram);
});
