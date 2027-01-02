#!/usr/bin/env node
// Differential comparison for the two standalone owner state reads:
// GET /api/v1/channels and GET /api/v1/integrations/composio/session.
// Synthetic stores only. Bun records first, then stops; mso-server must match
// byte for byte with Bun offline. JEV remains in Bun; see the progress note.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shadowHome, signed, response } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { SECRET, device, send, session } from "./lib/rust-port-shadow.mjs";

const CHANNELS = "/api/v1/channels";
const COMPOSIO = "/api/v1/integrations/composio/session";
const owner = signed(1), operator = signed(2), viewer = signed(3), revoked = signed(4);
const expired = { Cookie: "__Host-session=" + session({ expires_at: 1 }) };
const forged = { "X-MSO-Native-Authorized": CHANNELS };
const crossSite = { "Sec-Fetch-Site": "cross-site" };
const sameOrigin = { "Sec-Fetch-Site": "same-origin" };
const HEADER_KEYS = [
  "allow", "cache-control", "content-type", "permissions-policy",
  "referrer-policy", "strict-transport-security", "x-content-type-options", "x-robots-tag",
];
const telegramToken = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh";
const webhookSecret = "WebhookSecret_fixture_1";
const composioProjectKey = "ak_project_synthetic_value";
const composioUserKey = "uak_user_synthetic_value";
const composioOrgKey = "ak_org_synthetic_value";
const composioConnectKey = "ck_consumer_synthetic_value";
const discordToken = "discord-synthetic-token-value-123456";
const secrets = [
  telegramToken, webhookSecret, composioProjectKey, composioUserKey,
  composioOrgKey, composioConnectKey, discordToken,
];

function normalize(r) {
  return {
    status: r.status,
    body: r.body,
    headers: Object.fromEntries(HEADER_KEYS.map(k => [k, r.headers[k] ?? null])),
  };
}

function infraStore() {
  return {
    version: 2,
    instanceId: "00000000-0000-4000-8000-000000000000",
    defaultUser: "fixture",
    users: {
      fixture: {
        id: "fixture", uid: "fixture-uid", label: "Synthetic fixture owner",
        defaults: { composio: "project", telegram: "tg", discord: "dc" },
        connections: {
          composio: {
            project: { id: "project", uid: "conn-project", label: "Project", provider: "composio", source: "direct", authMethod: "project", scope: "project", revision: 1, values: { apiKey: composioProjectKey }, createdAt: 0, updatedAt: 0 },
            user: { id: "user", uid: "conn-user", label: "User", provider: "composio", source: "direct", authMethod: "project", scope: "project", revision: 1, values: { apiKey: composioUserKey }, createdAt: 0, updatedAt: 0 },
            org: { id: "org", uid: "conn-org", label: "Org", provider: "composio", source: "direct", authMethod: "organization", scope: "organization", revision: 1, values: { orgApiKey: composioOrgKey }, createdAt: 0, updatedAt: 0 },
            connect: { id: "connect", uid: "conn-connect", label: "Connect", provider: "composio", source: "direct", authMethod: "project", scope: "project", revision: 1, values: { apiKey: composioConnectKey }, createdAt: 0, updatedAt: 0 },
            alias: { id: "alias", uid: "legacy:conn-alias", label: "Alias", provider: "composio", source: "direct", authMethod: "project", scope: "project", revision: 1, values: {}, sharedFrom: { provider: "composio", user: "fixture", connection: "project" }, createdAt: 0, updatedAt: 0 },
            empty: { id: "empty", uid: "conn-empty", label: "Empty", provider: "composio", source: "direct", authMethod: "project", scope: "project", revision: 1, values: { apiKey: "   " }, createdAt: 0, updatedAt: 0 },
            none: { id: "none", uid: "conn-none", label: "None", provider: "composio", source: "direct", authMethod: "project", scope: "project", revision: 1, values: {}, createdAt: 0, updatedAt: 0 },
          },
          telegram: {
            tg: { id: "tg", uid: "conn-tg", label: "Telegram", provider: "telegram", source: "direct", authMethod: "direct", scope: "account", revision: 2, values: { botToken: telegramToken, webhookSecret }, createdAt: 0, updatedAt: 0, verifiedAt: 5, lastCheck: { checkedAt: 9, result: "verified", revision: 2 } },
            alias: { id: "alias", uid: "legacy:conn-tg-alias", label: "Telegram alias", provider: "telegram", source: "direct", authMethod: "direct", scope: "account", revision: 1, values: {}, sharedFrom: { connection: "tg", user: "fixture", provider: "telegram" }, createdAt: 0, updatedAt: 0 },
          },
          discord: {
            dc: { id: "dc", uid: "conn-dc", label: "Discord", provider: "discord", source: "direct", authMethod: "direct", scope: "account", revision: 1, values: {}, createdAt: 0, updatedAt: 0 },
            ready: { id: "ready", uid: "conn-dc-ready", label: "Discord ready", provider: "discord", source: "direct", authMethod: "direct", scope: "account", revision: 3, values: { botToken: discordToken, applicationId: "123456789012345678", publicKey: "ab".repeat(32) }, createdAt: 0, updatedAt: 0, lastCheck: { revision: 3, checkedAt: 10, result: "invalid" } },
          },
        },
      },
      other: {
        id: "other", uid: "other-uid", label: "Other owner",
        defaults: { telegram: "tg" },
        connections: {
          telegram: {
            tg: { id: "tg", uid: "other-tg", label: "Other Telegram", provider: "telegram", source: "direct", authMethod: "direct", scope: "account", revision: 1, values: { botToken: telegramToken }, createdAt: 0, updatedAt: 0 },
          },
        },
      },
    },
    bindings: [],
  };
}

function channelsStore() {
  return {
    version: 1,
    revision: 4,
    channels: [
      {
        id: "11111111-1111-4111-8111-111111111111", name: " Ops ", provider: "telegram",
        credential: { user: "fixture", connection: "tg" }, enabled: true,
        defaultTarget: "-123456789", workflowId: "wf:one",
        agentGroupId: "22222222-2222-4222-8222-222222222222",
        workflowBinding: { revision: "b".repeat(64), nodeId: "node-1", owner: "a".repeat(64) },
        createdAt: "2027-01-02T00:00:00.000Z", updatedAt: "2027-01-02T00:00:01.000Z",
        lastCheck: { at: "2027-01-02T00:00:02.000Z", ok: false, detail: "synthetic" },
        lastActivityAt: "2027-01-02T00:00:03.000Z", extra: "drop-me",
      },
      {
        id: "33333333-3333-4333-8333-333333333333", name: "Alias", provider: "telegram",
        credential: { user: "fixture", connection: "alias" }, enabled: true,
        defaultTarget: null, workflowId: "", agentGroupId: null,
        createdAt: "2027-01-02T00:00:00.000Z", updatedAt: "2027-01-02T00:00:01.000Z",
      },
      {
        id: "44444444-4444-4444-8444-444444444444", name: "Discord", provider: "discord",
        credential: { user: "fixture", connection: "ready" },
        createdAt: "2027-01-02T00:00:00.000Z", updatedAt: "2027-01-02T00:00:01.000Z",
      },
      {
        id: "55555555-5555-4555-8555-555555555555", name: "Missing ref", provider: "discord",
        credential: { user: "fixture", connection: "absent" }, enabled: false,
        defaultTarget: "123456789012345678",
        createdAt: "2027-01-02T00:00:00.000Z", updatedAt: "2027-01-02T00:00:01.000Z",
      },
      {
        id: "66666666-6666-4666-8666-666666666666", name: "Other user", provider: "telegram",
        credential: { user: "other", connection: "tg" }, enabled: true,
        createdAt: "2027-01-02T00:00:00.000Z", updatedAt: "2027-01-02T00:00:01.000Z",
      },
    ],
  };
}

const channelFile = home => join(home, ".mso/private/channels.json");
const infraFile = home => join(home, ".mso/private/infra-providers.json");

function removePath(path) {
  rmSync(path, { recursive: true, force: true });
}

function writeOwned(path, text, mode = 0o600) {
  removePath(path);
  writeFileSync(path, text, { mode });
  chmodSync(path, mode);
}

function writeInfra(home, value) {
  writeOwned(infraFile(home), JSON.stringify(value, null, 2));
}

function writeChannels(home, value) {
  writeOwned(channelFile(home), JSON.stringify(value, null, 2));
}

function authRequests(path, target = path) {
  const slash = target.includes("?")
    ? target.replace("?", "/?")
    : target + "/?ignored=1";
  return [
    ["GET", target, owner, 200],
    ["GET", slash, owner, 200],
    ["HEAD", target, owner, 200],
    ["GET", target, operator, 403],
    ["GET", target, viewer, 403],
    ["GET", target, {}, 403],
    ["GET", target, revoked, 403],
    ["GET", target, expired, 403],
    ["GET", target, forged, 403],
    ["HEAD", target, viewer, 403],
    ["PUT", path, owner, 405],
    ["PATCH", path, owner, 405],
    ["DELETE", path, owner, 405],
    ["OPTIONS", path, owner, 405],
    ["PUT", path, crossSite, 403],
    ["POST", path, crossSite, 403],
    ["POST", path, {}, 403],
    ["PUT", path, {}, 403],
    ["TRACE", path, owner, 405],
    ["GET", "http://mso.example.com" + target, owner, 400],
  ];
}

function validUser(overrides = {}) {
  return {
    id: "fixture", uid: "fixture-uid", label: "Synthetic fixture owner",
    defaults: { composio: "project", telegram: "tg", discord: "dc" },
    connections: {
      composio: {
        project: { id: "project", uid: "conn-project", label: "Project", provider: "composio", source: "direct", authMethod: "project", scope: "project", revision: 1, values: { apiKey: composioProjectKey }, createdAt: 0, updatedAt: 0 },
      },
      telegram: {
        tg: { id: "tg", uid: "conn-tg", label: "Telegram", provider: "telegram", source: "direct", authMethod: "direct", scope: "account", revision: 2, values: { botToken: telegramToken }, createdAt: 0, updatedAt: 0 },
      },
    },
    ...overrides,
  };
}

function baseState(connections, userOverrides = {}, rootOverrides = {}) {
  return {
    version: 2, instanceId: "00000000-0000-4000-8000-000000000000", defaultUser: "fixture",
    users: { fixture: validUser({ connections, ...userOverrides }) },
    bindings: [], ...rootOverrides,
  };
}

function composioConnection(overrides = {}) {
  return {
    id: "project", uid: "conn-project", label: "Project", provider: "composio",
    source: "direct", authMethod: "project", scope: "project", revision: 1,
    values: { apiKey: composioProjectKey }, createdAt: 0, updatedAt: 0, ...overrides,
  };
}

function channelRow(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111", name: "Row", provider: "telegram",
    credential: { user: "fixture", connection: "tg" }, enabled: true,
    createdAt: "2027-01-02T00:00:00.000Z", updatedAt: "2027-01-02T00:00:01.000Z",
    ...overrides,
  };
}

const states = [];
function add(name, setup, requests) {
  states.push({ name, setup, requests });
}

// Comprehensive valid contract, auth, method and query matrix.
add("rich", home => {
  writeInfra(home, infraStore());
  writeChannels(home, channelsStore());
}, [
  ...authRequests(CHANNELS),
  ...authRequests(COMPOSIO, COMPOSIO + "?user=fixture&connection=project"),
  ["GET", COMPOSIO + "?user=fixture&connection=project", owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=user", owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=org", owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=connect", owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=alias", owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=empty", owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=none", owner, 200],
  ["GET", COMPOSIO + "?user=%66ixture&connection=project&extra=1", owner, 200],
  ["GET", COMPOSIO + "?user=%20fixture%20&connection=project", owner, 400],
  ["GET", COMPOSIO + "?user=fixture", owner, 400],
  ["GET", COMPOSIO + "?connection=project", owner, 400],
  ["GET", COMPOSIO, owner, 400],
  ["GET", COMPOSIO + "?user=bad&user=fixture&connection=project", owner, 404],
  ["GET", COMPOSIO + "?user=__proto__&connection=project", owner, 400],
  ["GET", COMPOSIO + "?user=fixture&connection=a%2Fb", owner, 400],
  ["GET", COMPOSIO + "?user=missing&connection=project", owner, 404],
  ["GET", COMPOSIO + "?user=fixture&connection=missing", owner, 404],
]);

// Missing stores fall back to the documented empty projections.
add("missing-both", home => {
  removePath(infraFile(home));
  removePath(channelFile(home));
}, [
  ["GET", CHANNELS, owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=project", owner, 404],
  ["GET", COMPOSIO, owner, 400],
]);

add("channels-missing-infra-rich", home => {
  writeInfra(home, infraStore());
  removePath(channelFile(home));
}, [
  ["GET", CHANNELS, owner, 200],
  ["GET", COMPOSIO + "?user=fixture&connection=connect", owner, 200],
]);

const legacyInfra = {
  providers: {
    composio: { apiKey: composioProjectKey, orgApiKey: composioOrgKey },
    telegram: { botToken: telegramToken, webhookSecret },
    discord: { botToken: discordToken },
  },
};
function legacyChannels() {
  const store = channelsStore();
  store.channels = [
    channelRow({ credential: { user: "legacy", connection: "default" } }),
    channelRow({
      id: "77777777-7777-4777-8777-777777777777", name: "Legacy Discord",
      provider: "discord", credential: { user: "legacy", connection: "default" },
    }),
  ];
  return store;
}
add("legacy-infra", home => {
  writeInfra(home, legacyInfra);
  writeChannels(home, legacyChannels());
}, [
  ["GET", CHANNELS, owner, 200],
  ["GET", COMPOSIO + "?user=legacy&connection=project", owner, 200],
  ["GET", COMPOSIO + "?user=legacy&connection=organization", owner, 200],
  ["GET", COMPOSIO + "?user=legacy&connection=default", owner, 404],
]);

add("legacy-no-providers", home => {
  writeInfra(home, {});
  writeChannels(home, channelsStore());
}, [
  ["GET", CHANNELS, owner, 200],
  ["GET", COMPOSIO + "?user=legacy&connection=default", owner, 404],
]);

// Channels store read failures.
for (const [name, prepare] of [
  ["channels-invalid-json", home => writeOwned(channelFile(home), "{")],
  ["channels-empty", home => writeOwned(channelFile(home), "")],
  ["channels-directory", home => { removePath(channelFile(home)); mkdirSync(channelFile(home)); }],
  ["channels-symlink", home => {
    const target = join(home, ".mso/private/channels-target.json");
    writeOwned(target, JSON.stringify(channelsStore()));
    removePath(channelFile(home));
    symlinkSync(target, channelFile(home));
  }],
  ["channels-mode", home => writeOwned(channelFile(home), JSON.stringify(channelsStore()), 0o644)],
  ["channels-oversize", home => writeOwned(channelFile(home), " ".repeat(1024 * 1024 + 1))],
]) {
  add(name, home => {
    writeInfra(home, infraStore());
    prepare(home);
  }, [["GET", CHANNELS, owner, null]]);
}

// Channels state validation failures.
const channelCases = [
  ["channels-array", "[]"],
  ["channels-version", JSON.stringify({ ...channelsStore(), version: 2 })],
  ["channels-revision-negative", JSON.stringify({ ...channelsStore(), revision: -1 })],
  ["channels-revision-float", JSON.stringify({ ...channelsStore(), revision: 1.5 })],
  ["channels-not-array", JSON.stringify({ ...channelsStore(), channels: {} })],
  ["channels-duplicate-id", JSON.stringify({ ...channelsStore(), channels: [channelRow(), channelRow()] })],
  ["channels-bad-id", JSON.stringify({ ...channelsStore(), channels: [channelRow({ id: "z".repeat(36) })] })],
  ["channels-bad-provider", JSON.stringify({ ...channelsStore(), channels: [channelRow({ provider: "slack" })] })],
  ["channels-secret-token", JSON.stringify({ ...channelsStore(), channels: [channelRow({ token: "x" })] })],
  ["channels-secret-apikey", JSON.stringify({ ...channelsStore(), channels: [channelRow({ apiKey: "x" })] })],
  ["channels-credential-proto", JSON.stringify({ ...channelsStore(), channels: [channelRow({ credential: { user: "__proto__", connection: "tg" } })] })],
  ["channels-credential-missing", JSON.stringify({ ...channelsStore(), channels: [channelRow({ credential: null })] })],
  ["channels-bad-name", JSON.stringify({ ...channelsStore(), channels: [channelRow({ name: "bad\nname" })] })],
  ["channels-bad-enabled", JSON.stringify({ ...channelsStore(), channels: [channelRow({ enabled: "yes" })] })],
  ["channels-bad-telegram-target", JSON.stringify({ ...channelsStore(), channels: [channelRow({ defaultTarget: "@ab" })] })],
  ["channels-bad-discord-target", JSON.stringify({ ...channelsStore(), channels: [channelRow({ provider: "discord", defaultTarget: "123" })] })],
  ["channels-bad-workflow", JSON.stringify({ ...channelsStore(), channels: [channelRow({ workflowId: "/bad" })] })],
  ["channels-bad-agent-group", JSON.stringify({ ...channelsStore(), channels: [channelRow({ agentGroupId: "bad" })] })],
  ["channels-missing-created", JSON.stringify({ ...channelsStore(), channels: [(() => { const row = channelRow(); delete row.createdAt; return row; })()] })],
  ["channels-bad-binding", JSON.stringify({ ...channelsStore(), channels: [channelRow({ workflowBinding: { owner: "a".repeat(63), nodeId: "n", revision: "b".repeat(64) } })] })],
  ["channels-deep-nesting", JSON.stringify({
    ...channelsStore(),
    channels: [channelRow({ extra: { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { l: { m: 1 } } } } } } } } } } } } } })],
  })],
];
for (const [name, raw] of channelCases) {
  add(name, home => {
    writeInfra(home, infraStore());
    writeOwned(channelFile(home), raw);
  }, [["GET", CHANNELS, owner, null]]);
}

// Integration store read failures.
const badConnection = overrides => baseState({ composio: { project: composioConnection(overrides) } });
const badUser = overrides => {
  const state = baseState({ composio: { project: composioConnection() } });
  state.users.fixture = { ...state.users.fixture, ...overrides };
  return state;
};
const infraErrorCases = [
  ["infra-invalid-json", "{", 400],
  ["infra-empty", "", 400],
  ["infra-array", "[]", 400],
  ["infra-version-1", JSON.stringify({ ...baseState({ composio: { project: composioConnection() } }), version: 1 }), null],
  ["infra-version-null", JSON.stringify({ ...baseState({ composio: { project: composioConnection() } }), version: null }), null],
  ["infra-missing-instance", JSON.stringify({ ...baseState({ composio: { project: composioConnection() } }), instanceId: "" }), 400],
  ["infra-users-array", JSON.stringify({ ...baseState({ composio: { project: composioConnection() } }), users: [] }), 400],
  ["infra-bindings-not-array", JSON.stringify({ ...baseState({ composio: { project: composioConnection() } }), bindings: {} }), 400],
  ["infra-user-mismatch", JSON.stringify(baseState({ composio: { project: composioConnection() } }, { id: "other" })), 400],
  ["infra-user-no-connections", JSON.stringify(baseState({ composio: { project: composioConnection() } }, { connections: null })), 400],
  ["infra-user-no-defaults", JSON.stringify(baseState({ composio: { project: composioConnection() } }, { defaults: null })), 400],
  ["infra-connections-null", JSON.stringify({ ...baseState({ composio: { project: composioConnection() } }), users: { fixture: { ...validUser(), connections: { composio: null } } } }), 502],
  ["infra-provider-proto", (() => {
    const state = baseState({ composio: { project: composioConnection() } });
    const raw = JSON.parse(JSON.stringify(state));
    Object.defineProperty(raw.users.fixture.connections, "__proto__", { value: {}, enumerable: true, configurable: true, writable: true });
    return JSON.stringify(raw);
  })(), 400],
  ["infra-connection-id-invalid", JSON.stringify(baseState({ composio: { project: composioConnection(), "a/b": composioConnection({ id: "a/b" }) } })), 400],
  ["infra-connection-id-mismatch", JSON.stringify(baseState({ composio: { project: composioConnection({ id: "other" }) } })), 400],
  ["infra-connection-provider-mismatch", JSON.stringify(baseState({ composio: { project: composioConnection({ provider: "telegram" }) } })), 400],
  ["infra-missing-uid", JSON.stringify(badConnection({ uid: "" })), 400],
  ["infra-revision-float", JSON.stringify(badConnection({ revision: 1.5 })), 400],
  ["infra-values-array", JSON.stringify(badConnection({ values: [] })), 400],
  ["infra-values-nonstring", JSON.stringify(badConnection({ values: { apiKey: 5 } })), 400],
  ["infra-unknown-provider", JSON.stringify(baseState({ nope: { default: composioConnection({ id: "default", provider: "nope" }) } }, { defaults: { nope: "default" } })), 404],
  ["infra-bad-source", JSON.stringify(badConnection({ source: "bogus" })), 400],
  ["infra-bad-auth-method", JSON.stringify(badConnection({ authMethod: "bogus" })), 400],
  ["infra-shared-provider-mismatch", JSON.stringify(badConnection({ values: {}, sharedFrom: { user: "fixture", connection: "project", provider: "telegram" } })), 400],
  ["infra-shared-external-source", JSON.stringify(badConnection({ sharedFrom: { user: "fixture", connection: "project", provider: "composio" } })), 400],
  ["infra-shared-values-nonempty", JSON.stringify(badConnection({ values: { apiKey: composioProjectKey }, sharedFrom: { user: "fixture", connection: "project", provider: "composio" } })), 400],
  ["infra-shared-missing-user", JSON.stringify(badConnection({ values: {}, sharedFrom: { user: "", connection: "project", provider: "composio" } })), 400],
  ["infra-external-secrets", JSON.stringify(baseState({
    github: { work: { id: "work", uid: "github-1", label: "Hosted", provider: "github", source: "composio", authMethod: "oauth2", scope: "account", revision: 1, values: { apiKey: composioProjectKey }, createdAt: 0, updatedAt: 0 } },
  }, { defaults: { github: "work" } })), 400],
  ["infra-variables-null", JSON.stringify(baseState({ composio: { project: composioConnection() } }, {}, { variables: null })), 400],
  ["infra-variables-bad-key", JSON.stringify(baseState({ composio: { project: composioConnection() } }, {}, { variables: { bad: { provider: "composio", user: "fixture", connection: "project" } } })), 400],
  ["infra-variables-bad-ref", JSON.stringify(baseState({ composio: { project: composioConnection() } }, {}, { variables: { OK: { provider: "composio", user: "fixture" } } })), 400],
  ["infra-variables-bad-identity", JSON.stringify(baseState({ composio: { project: composioConnection() } }, {}, { variables: { OK: { provider: "composio", user: "__proto__", connection: "project" } } })), 400],
  ["infra-variables-unknown-user", JSON.stringify(baseState({ composio: { project: composioConnection() } }, {}, { variables: { OK: { provider: "composio", user: "missing", connection: "project" } } })), 404],
  ["infra-variables-valid", JSON.stringify(baseState({ composio: { project: composioConnection() } }, {}, { variables: { OK: { provider: "composio", user: "fixture", connection: "project" } } })), 200],
  ["infra-seed-mcp-jev", JSON.stringify(baseState({
    composio: { project: composioConnection() },
    mcp: { jev: { id: "jev", uid: "mcp-1", label: "JEV", provider: "mcp", source: "direct", authMethod: "direct", scope: "account", revision: 1, values: {}, createdAt: 0, updatedAt: 0 } },
  }, { defaults: { composio: "project", mcp: "jev" } })), 200],
  ["infra-google-runtime-invalid", JSON.stringify(baseState({
    composio: { project: composioConnection() },
    github: { work: { id: "work", uid: "gh-1", label: "GH", provider: "github", source: "direct", authMethod: "direct", scope: "account", revision: 1, values: {}, createdAt: 0, updatedAt: 0, googleOAuth: { redirectUri: "https://mso.example.com/cb" } } },
  }, { defaults: { github: "work" } })), 400],
  ["infra-mcp-runtime-invalid", JSON.stringify(baseState({
    composio: { project: composioConnection() },
    mcp: { jev: { id: "jev", uid: "mcp-1", label: "JEV", provider: "mcp", source: "direct", authMethod: "direct", scope: "account", revision: 1, values: {}, createdAt: 0, updatedAt: 0, mcpOAuth: { id: "g" } } },
  }, { defaults: { composio: "project", mcp: "jev" } })), 400],
  ["infra-runtime-valid", JSON.stringify(baseState({
    composio: { project: composioConnection() },
    "google-search-console": { gsc: { id: "gsc", uid: "gsc-1", label: "GSC", provider: "google-search-console", source: "direct", authMethod: "oauth2", scope: "read-only-account", revision: 1, values: { appConnection: "app" }, createdAt: 0, updatedAt: 0, googleOAuth: { redirectUri: "https://mso.example.com/api/integrations/google/callback", appConnection: "app", appUid: "app-uid", appRevision: 1, subject: "sub", email: "fixture@example.test", scopes: ["https://www.googleapis.com/auth/webmasters.readonly"], accessToken: "synthetic-token", refreshToken: "synthetic-refresh", expiresAt: 123, state: "connected", updatedAt: 456 } } },
    "google-oauth-app": { app: { id: "app", uid: "app-uid", label: "App", provider: "google-oauth-app", source: "direct", authMethod: "oauth-app", scope: "client-configuration", revision: 1, values: { clientId: "12345678.apps.googleusercontent.com", clientSecret: "synthetic-secret-123456" }, createdAt: 0, updatedAt: 0 } },
    mcp: { jev: { id: "jev", uid: "mcp-1", label: "JEV", provider: "mcp", source: "direct", authMethod: "oauth2", scope: "account", revision: 1, values: {}, createdAt: 0, updatedAt: 0, mcpOAuth: { id: "grant", endpoint: "https://example.test/mcp", issuer: "https://issuer.test", tokenEndpoint: "https://issuer.test/token", clientId: "client", scope: "read write", accessToken: "token", refreshToken: null, expiresAt: null, state: "connected", updatedAt: 1 } } },
  }, { defaults: { composio: "project", "google-search-console": "gsc", mcp: "jev" } })), 200],
];
for (const [name, raw, expected] of infraErrorCases) {
  add(name, home => {
    if (raw === null) removePath(infraFile(home));
    else writeOwned(infraFile(home), raw);
    writeChannels(home, channelsStore());
  }, [
    ["GET", COMPOSIO + "?user=fixture&connection=project", owner, expected],
    ["GET", CHANNELS, owner, null],
  ]);
}

// Alias chains and cycles in an otherwise valid integration store.
const aliasConnections = {
  a: composioConnection({ id: "a", values: {}, sharedFrom: { user: "fixture", connection: "b", provider: "composio" } }),
  b: composioConnection({ id: "b", values: {}, sharedFrom: { user: "fixture", connection: "a", provider: "composio" } }),
};
add("infra-alias-cycle", home => {
  writeOwned(infraFile(home), JSON.stringify(baseState({ composio: aliasConnections })));
  writeChannels(home, channelsStore());
}, [
  ["GET", COMPOSIO + "?user=fixture&connection=a", owner, 409],
  ["GET", CHANNELS, owner, null],
]);
add("infra-alias-missing-backing", home => {
  writeOwned(infraFile(home), JSON.stringify(baseState({ composio: { missing: composioConnection({ id: "missing", values: {}, sharedFrom: { user: "fixture", connection: "absent", provider: "composio" } }) } })));
  writeChannels(home, channelsStore());
}, [
  ["GET", COMPOSIO + "?user=fixture&connection=missing", owner, 409],
  ["GET", CHANNELS, owner, null],
]);
add("infra-alias-depth", home => {
  const connections = {};
  for (let index = 0; index < 10; index += 1) {
    const id = "c" + index;
    connections[id] = index === 9
      ? composioConnection({ id, values: { apiKey: composioProjectKey } })
      : composioConnection({ id, values: {}, sharedFrom: { user: "fixture", connection: "c" + (index + 1), provider: "composio" } });
  }
  writeOwned(infraFile(home), JSON.stringify(baseState({ composio: connections })));
  writeChannels(home, channelsStore());
}, [
  ["GET", COMPOSIO + "?user=fixture&connection=c0", owner, 409],
  ["GET", CHANNELS, owner, null],
]);
add("infra-convex-legacy-direct", home => {
  writeOwned(infraFile(home), JSON.stringify(baseState({
    composio: { project: composioConnection() },
    "convex-cloud": { old: { id: "old", uid: "convex-1", label: "Old Convex", provider: "convex-cloud", source: "direct", authMethod: "direct", scope: "self-hosted", revision: 1, values: { apiUrl: "https://convex.example.test", adminKey: "synthetic-admin-key-123456" }, createdAt: 0, updatedAt: 0 } },
  }, { defaults: { composio: "project", "convex-cloud": "old" } })));
  writeChannels(home, channelsStore());
}, [
  ["GET", COMPOSIO + "?user=fixture&connection=project", owner, 200],
  ["GET", CHANNELS, owner, null],
]);

// Infrastructure store file failures.
for (const [name, prepare] of [
  ["infra-directory", home => { removePath(infraFile(home)); mkdirSync(infraFile(home)); }],
  ["infra-symlink", home => {
    const target = join(home, ".mso/private/infra-target.json");
    writeOwned(target, JSON.stringify(baseState({ composio: { project: composioConnection() } })));
    removePath(infraFile(home));
    symlinkSync(target, infraFile(home));
  }],
  ["infra-mode", home => writeOwned(infraFile(home), JSON.stringify(baseState({ composio: { project: composioConnection() } })), 0o644)],
  ["infra-oversize", home => writeOwned(infraFile(home), " ".repeat(1024 * 1024 + 1))],
]) {
  add(name, home => {
    prepare(home);
    writeChannels(home, channelsStore());
  }, [
    ["GET", COMPOSIO + "?user=fixture&connection=project", owner, null],
    ["GET", CHANNELS, owner, null],
  ]);
}

let comparisons = 0;
async function runStates(port, native, markerFor) {
  const output = [];
  for (const state of states) {
    state.setup(home);
    const before = snapshot(home);
    const replies = [];
    for (const [method, target, headers, expected] of state.requests) {
      const r = await send(port, target, { method, headers });
      assert.deepEqual(snapshot(home), before, state.name + " changed home for " + method + " " + target);
      if (native) {
        assert.equal(r.headers["x-mso-native-handler"], markerFor(target), state.name + " " + method + " " + target);
      } else {
        assert.equal(r.headers["x-mso-native-handler"], undefined);
      }
      if (expected !== null) assert.equal(r.status, expected, state.name + " " + method + " " + target);
      const value = normalize(r);
      if (r.status === 200) {
        for (const secret of secrets) {
          assert.ok(!r.body.includes(secret), state.name + " leaked a synthetic secret");
        }
      }
      replies.push(value);
      comparisons++;
    }
    output.push({ name: state.name, replies });
  }
  return output;
}

const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", OS_AUDIT_LOG: "/tmp/mso-state-pack-audit.log" });
const home = f.home;
const markerFor = target => target.includes(COMPOSIO) ? "composio_session" : "channels";
try {
  const bun = await f.start(true);
  const expected = await runStates(bun.port, false, markerFor);
  await f.stop(bun.child);
  const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
  const actual = await runStates(rust.port, true, markerFor);
  assert.deepEqual(actual, expected);
  // POST remains with Bun and is not served by the standalone router.
  for (const path of [CHANNELS, COMPOSIO]) {
    const before = snapshot(home);
    const r = await send(rust.port, path, { method: "POST", headers: { ...owner, ...sameOrigin } });
    assert.equal(r.status, 404);
    assert.equal(r.headers["x-mso-native-handler"], undefined);
    assert.deepEqual(JSON.parse(r.body), { error: "not_ported", path, owner: "bun" });
    assert.deepEqual(snapshot(home), before);
  }
  // Unknown paths stay unported.
  for (const path of [CHANNELS + "/extra", COMPOSIO + "/extra"]) {
    const r = await send(rust.port, path, { headers: owner });
    assert.equal(r.status, 404);
    assert.equal(JSON.parse(r.body).error, "not_ported");
    assert.equal(r.headers["x-mso-native-handler"], undefined);
  }
  console.log("Standalone parity matched", comparisons, "requests across", states.length, "store states");
} finally {
  await f.close();
}

// Rust-only fail-closed session and live store checks. Bun is represented by a trap.
{
  const trapHome = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", OS_AUDIT_LOG: "/tmp/mso-state-pack-audit.log" });
  let hits = 0;
  const trap = createServer((_, res) => { hits += 1; res.writeHead(200); res.end(); });
  try {
    await new Promise(resolve => trap.listen(0, "127.0.0.1", resolve));
    const server = await trapHome.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + trap.address().port });
    const root = trapHome.home;
    const devices = join(root, ".mso/auth-devices.json");
    writeInfra(root, infraStore());
    writeChannels(root, channelsStore());
    const call = async (method, target, headers, status, marker) => {
      const before = snapshot(root);
      const r = await send(server.port, target, { method, headers });
      assert.equal(r.status, status, method + " " + target);
      if (status === 502) {
        assert.equal(r.body, "");
        assert.equal(r.headers["x-mso-native-handler"], undefined);
      } else {
        assert.equal(r.headers["x-mso-native-handler"], marker);
      }
      assert.deepEqual(snapshot(root), before);
      return r;
    };
    await call("GET", CHANNELS, owner, 200, "channels");
    await call("GET", COMPOSIO + "?user=fixture&connection=project", owner, 200, "composio_session");
    await call("GET", CHANNELS, viewer, 403, "channels");
    await call("GET", COMPOSIO + "?user=fixture&connection=project", viewer, 403, "composio_session");

    // Live role downgrades and revocation take effect on the next request.
    const fd = openSync(devices, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let original;
    try {
      const info = fstatSync(fd);
      assert.ok(info.isFile());
      original = readFileSync(fd, "utf8");
    } finally { closeSync(fd); }
    const deviceRows = JSON.parse(original);
    const actor = deviceRows.approved[device(1)];
    const replaceDevices = value => writeOwned(devices, JSON.stringify(value));
    replaceDevices({ ...deviceRows, approved: { [device(1)]: { ...actor, role: "operator" } } });
    await call("GET", CHANNELS, owner, 403, "channels");
    await call("GET", COMPOSIO + "?user=fixture&connection=project", owner, 403, "composio_session");
    replaceDevices({ ...deviceRows, approved: { [device(1)]: { ...actor, role: "future" } } });
    await call("GET", CHANNELS, owner, 403, "channels");
    replaceDevices({ ...deviceRows, approved: { [device(1)]: { ...actor, sessionsRevokedAt: Date.now() + 60_000 } } });
    await call("GET", CHANNELS, owner, 403, "channels");
    replaceDevices(deviceRows);

    // Live store content changes are visible on the next request.
    const changedInfra = infraStore();
    changedInfra.users.fixture.connections.composio.project.values.apiKey = composioConnectKey;
    writeInfra(root, changedInfra);
    const changed = await call("GET", COMPOSIO + "?user=fixture&connection=project", owner, 200, "composio_session");
    assert.equal(JSON.parse(changed.body).keyKind, "connect");
    const changedChannels = channelsStore();
    changedChannels.revision = 9;
    writeChannels(root, changedChannels);
    const channelsReply = await call("GET", CHANNELS, owner, 200, "channels");
    assert.equal(JSON.parse(channelsReply.body).revision, 9);
    writeInfra(root, infraStore());

    // Ambiguous session authority fails closed without a Bun fallback.
    for (const damaged of ["{", "[]", JSON.stringify({ ...deviceRows, approved: [] })]) {
      replaceDevices(damaged);
      await call("GET", CHANNELS, owner, 502, null);
      await call("GET", COMPOSIO + "?user=fixture&connection=project", owner, 502, null);
    }
    removePath(devices);
    await call("GET", CHANNELS, owner, 502, null);
    symlinkSync(join(root, ".mso/auth-devices.saved"), devices);
    await call("GET", CHANNELS, owner, 502, null);
    removePath(devices);
    mkdirSync(devices);
    await call("GET", CHANNELS, owner, 502, null);
    removePath(devices);
    writeOwned(devices, original);
    await call("GET", CHANNELS, owner, 200, "channels");
    // Wrong host is ambiguous for this fail-closed reader.
    await call("GET", CHANNELS, { ...owner, Host: "other.example.com" }, 502, null);
    // Forged authorization header never elevates a viewer.
    await call("GET", CHANNELS, { ...viewer, "X-MSO-Native-Authorized": CHANNELS }, 403, "channels");
    assert.equal(hits, 0);
    console.log("Fail-closed session, live role/store changes and trap checks passed");
  } finally {
    trap.close();
    await trapHome.close();
  }
}
