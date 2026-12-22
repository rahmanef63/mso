import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = mkdtempSync(path.join(os.tmpdir(), "mso-channel-group-"));
process.env.OS_CHANNEL_STORE = path.join(root, "private", "channels.json");
const credential = vi.hoisted(() => ({ values: {} as Record<string, string> }));
vi.mock("@/lib/infra/connection-service", () => ({
  directConnectionValues: async () => credential.values,
  integrationSnapshot: async () => ({ users: [], connections: [] }),
  resolveIntegration: async () => ({}),
}));

const { createChannel } = await import("./store");
const { receiveTelegram } = await import("./service");
afterAll(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => { credential.values = { botToken: "123456:abcdefghijklmnopqrstuvwxyz", webhookSecret: "right_secret" }; });

const channel = async (defaultTarget?: string) => (await createChannel({
  name: "Agents", provider: "telegram", credential: { user: "owner", connection: "default" },
  agentGroupId: "11111111-1111-4111-8111-111111111111", ...(defaultTarget ? { defaultTarget } : {}),
})).result.id;
const discuss = (chat: Record<string, unknown>) => ({
  update_id: 1, message: { text: "/discuss ship it", chat, from: { id: 5, is_bot: false } },
});
const bound = { id: -100987 };

describe("Telegram Agent group authorization", () => {
  it("starts a discussion only for a signed update from the bound group", async () => {
    const event = await receiveTelegram(await channel("-100987"), discuss(bound), "right_secret");
    expect(event).toMatchObject({ text: "ship it", target: "-100987" });
  });

  it.each([null, "wrong_secret"])("rejects a forged update (secret: %s)", async (supplied) => {
    await expect(receiveTelegram(await channel("-100987"), discuss(bound), supplied))
      .rejects.toMatchObject({ code: "invalid_webhook_signature", status: 401 });
  });

  it("refuses inbound delivery when the connection has no webhook secret", async () => {
    credential.values = { botToken: "123456:abcdefghijklmnopqrstuvwxyz" };
    await expect(receiveTelegram(await channel("-100987"), discuss(bound), null))
      .rejects.toMatchObject({ code: "telegram_webhook_secret_required", status: 503 });
  });

  it("ignores a stranger who messages the bot from any other chat", async () => {
    await expect(receiveTelegram(await channel("-100987"), discuss({ id: 777 }), "right_secret"))
      .rejects.toMatchObject({ code: "telegram_group_not_bound", status: 202 });
    await expect(receiveTelegram(await channel(), discuss(bound), "right_secret"))
      .rejects.toMatchObject({ code: "telegram_group_not_bound", status: 202 });
  });

  it("matches a group bound by its public username", async () => {
    const id = await channel("@agent_room");
    await expect(receiveTelegram(id, discuss({ id: -100987, username: "Agent_Room" }), "right_secret")).resolves.toMatchObject({ text: "ship it" });
    await expect(receiveTelegram(id, discuss({ id: -100987, username: "other_room" }), "right_secret")).rejects.toMatchObject({ status: 202 });
  });
});
