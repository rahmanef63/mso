// Synthetic owner-state fixtures for the state-pack differential checks.
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signed } from "./rust-port-home.mjs";
import { session } from "./rust-port-shadow.mjs";

export const CHANNELS = "/api/v1/channels";
export const COMPOSIO = "/api/v1/integrations/composio/session";
export const HEADER_KEYS = [
  "allow", "cache-control", "content-type", "permissions-policy",
  "referrer-policy", "strict-transport-security", "x-content-type-options", "x-robots-tag",
];
export const owner = signed(1), operator = signed(2), viewer = signed(3), revoked = signed(4);
export const expired = { Cookie: "__Host-session=" + session({ expires_at: 1 }) };
export const forged = { "X-MSO-Native-Authorized": CHANNELS };
export const crossSite = { "Sec-Fetch-Site": "cross-site" };
export const sameOrigin = { "Sec-Fetch-Site": "same-origin" };
export const telegramToken = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh";
export const webhookSecret = "WebhookSecret_fixture_1";
export const composioProjectKey = "ak_project_synthetic_value";
export const composioUserKey = "uak_user_synthetic_value";
export const composioOrgKey = "ak_org_synthetic_value";
export const composioConnectKey = "ck_consumer_synthetic_value";
export const discordToken = "discord-synthetic-token-value-123456";
export const secrets = [
  telegramToken, webhookSecret, composioProjectKey, composioUserKey,
  composioOrgKey, composioConnectKey, discordToken,
];

export function normalizeReply(r) {
  return {
    status: r.status,
    body: r.body,
    headers: Object.fromEntries(HEADER_KEYS.map(k => [k, r.headers[k] ?? null])),
  };
}

export const connection = (id, provider, authMethod, scope, values = {}, extra = {}) => ({
  id, uid: "conn-" + id, label: id, provider, source: "direct", authMethod, scope,
  revision: 1, values, createdAt: 0, updatedAt: 0, ...extra,
});

export function infraStore() {
  const composio = {
    project: connection("project", "composio", "project", "project", { apiKey: composioProjectKey }),
    user: connection("user", "composio", "project", "project", { apiKey: composioUserKey }),
    org: connection("org", "composio", "organization", "organization", { orgApiKey: composioOrgKey }),
    connect: connection("connect", "composio", "project", "project", { apiKey: composioConnectKey }),
    alias: connection("alias", "composio", "project", "project", {}, {
      uid: "legacy:conn-alias", sharedFrom: { provider: "composio", user: "fixture", connection: "project" },
    }),
    empty: connection("empty", "composio", "project", "project", { apiKey: "   " }),
    none: connection("none", "composio", "project", "project", {}),
  };
  const telegram = {
    tg: connection("tg", "telegram", "direct", "account", { botToken: telegramToken, webhookSecret }, {
      revision: 2, verifiedAt: 5, lastCheck: { checkedAt: 9, result: "verified", revision: 2 },
    }),
    alias: connection("alias", "telegram", "direct", "account", {}, {
      uid: "legacy:conn-tg-alias", sharedFrom: { connection: "tg", user: "fixture", provider: "telegram" },
    }),
  };
  const discord = {
    dc: connection("dc", "discord", "direct", "account", {}),
    ready: connection("ready", "discord", "direct", "account", {
      botToken: discordToken, applicationId: "123456789012345678", publicKey: "ab".repeat(32),
    }, { revision: 3, lastCheck: { revision: 3, checkedAt: 10, result: "invalid" } }),
  };
  return {
    version: 2, instanceId: "00000000-0000-4000-8000-000000000000", defaultUser: "fixture",
    users: {
      fixture: {
        id: "fixture", uid: "fixture-uid", label: "Synthetic fixture owner",
        defaults: { composio: "project", telegram: "tg", discord: "dc" },
        connections: { composio, telegram, discord },
      },
      other: {
        id: "other", uid: "other-uid", label: "Other owner", defaults: { telegram: "tg" },
        connections: {
          telegram: { tg: connection("tg", "telegram", "direct", "account", { botToken: telegramToken }) },
        },
      },
    },
    bindings: [],
  };
}

export function channelRow(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111", name: "Row", provider: "telegram",
    credential: { user: "fixture", connection: "tg" }, enabled: true,
    createdAt: "2027-01-02T00:00:00.000Z", updatedAt: "2027-01-02T00:00:01.000Z",
    ...overrides,
  };
}

export function channelsStore() {
  return {
    version: 1, revision: 4,
    channels: [
      channelRow({
        name: " Ops ", defaultTarget: "-123456789", workflowId: "wf:one",
        agentGroupId: "22222222-2222-4222-8222-222222222222",
        workflowBinding: { revision: "b".repeat(64), nodeId: "node-1", owner: "a".repeat(64) },
        lastCheck: { at: "2027-01-02T00:00:02.000Z", ok: false, detail: "synthetic" },
        lastActivityAt: "2027-01-02T00:00:03.000Z", extra: "drop-me",
      }),
      channelRow({
        id: "33333333-3333-4333-8333-333333333333", name: "Alias",
        credential: { user: "fixture", connection: "alias" },
        defaultTarget: null, workflowId: "", agentGroupId: null,
      }),
      channelRow({
        id: "44444444-4444-4444-8444-444444444444", name: "Discord", provider: "discord",
        credential: { user: "fixture", connection: "ready" },
      }),
      channelRow({
        id: "55555555-5555-4555-8555-555555555555", name: "Missing ref", provider: "discord",
        credential: { user: "fixture", connection: "absent" }, enabled: false,
        defaultTarget: "123456789012345678",
      }),
      channelRow({
        id: "66666666-6666-4666-8666-666666666666", name: "Other user",
        credential: { user: "other", connection: "tg" },
      }),
    ],
  };
}

export const legacyInfraStore = {
  providers: {
    composio: { apiKey: composioProjectKey, orgApiKey: composioOrgKey },
    telegram: { botToken: telegramToken, webhookSecret },
    discord: { botToken: discordToken },
  },
};

export function legacyChannels() {
  return {
    version: 1, revision: 4,
    channels: [
      channelRow({ credential: { user: "legacy", connection: "default" } }),
      channelRow({
        id: "77777777-7777-4777-8777-777777777777", name: "Legacy Discord",
        provider: "discord", credential: { user: "legacy", connection: "default" },
      }),
    ],
  };
}

export function validUser(overrides = {}) {
  return {
    id: "fixture", uid: "fixture-uid", label: "Synthetic fixture owner",
    defaults: { composio: "project", telegram: "tg", discord: "dc" },
    connections: {
      composio: { project: connection("project", "composio", "project", "project", { apiKey: composioProjectKey }) },
      telegram: { tg: connection("tg", "telegram", "direct", "account", { botToken: telegramToken }, { revision: 2 }) },
    },
    ...overrides,
  };
}

export function baseState(connections, userOverrides = {}, rootOverrides = {}) {
  return {
    version: 2, instanceId: "00000000-0000-4000-8000-000000000000", defaultUser: "fixture",
    users: { fixture: validUser({ connections, ...userOverrides }) },
    bindings: [], ...rootOverrides,
  };
}

export function composioConnection(overrides = {}) {
  return {
    ...connection("project", "composio", "project", "project", { apiKey: composioProjectKey }),
    uid: "conn-project", label: "Project", ...overrides,
  };
}

export const channelFile = home => join(home, ".mso/private/channels.json");
export const infraFile = home => join(home, ".mso/private/infra-providers.json");

export function removePath(path) {
  rmSync(path, { recursive: true, force: true });
}

export function writeOwned(path, text, mode = 0o600) {
  removePath(path);
  writeFileSync(path, text, { mode });
  chmodSync(path, mode);
}

export function writeInfra(home, value) {
  writeOwned(infraFile(home), JSON.stringify(value, null, 2));
}

export function writeChannels(home, value) {
  writeOwned(channelFile(home), JSON.stringify(value, null, 2));
}

export function authRequests(path, target = path) {
  const slash = target.includes("?") ? target.replace("?", "/?") : target + "/?ignored=1";
  return [
    ["GET", target, owner, 200], ["GET", slash, owner, 200], ["HEAD", target, owner, 200],
    ["GET", target, operator, 403], ["GET", target, viewer, 403], ["GET", target, {}, 403],
    ["GET", target, revoked, 403], ["GET", target, expired, 403], ["GET", target, forged, 403],
    ["HEAD", target, viewer, 403],
    ["PUT", path, owner, 405], ["PATCH", path, owner, 405], ["DELETE", path, owner, 405],
    ["OPTIONS", path, owner, 405], ["PUT", path, crossSite, 403], ["POST", path, crossSite, 403],
    ["POST", path, {}, 403], ["PUT", path, {}, 403], ["TRACE", path, owner, 405],
    ["GET", "http://mso.example.com" + target, owner, 400],
  ];
}
