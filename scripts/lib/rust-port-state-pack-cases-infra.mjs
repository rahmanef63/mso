// Integration store validation states for the state-pack differential.
import {
  CHANNELS, COMPOSIO, baseState, channelsStore, composioConnection as conn,
  composioProjectKey, connection, infraFile, owner, removePath, validUser,
  writeChannels, writeOwned,
} from "./rust-port-state-pack-fixtures.mjs";

export function infraStates() {
  const states = [];
  const add = (name, raw, expected = null) => states.push({
    name,
    setup: home => {
      if (raw === null) removePath(infraFile(home));
      else writeOwned(infraFile(home), raw);
      writeChannels(home, channelsStore());
    },
    requests: [
      ["GET", COMPOSIO + "?user=fixture&connection=project", owner, expected],
      ["GET", CHANNELS, owner, null],
    ],
  });
  const j = JSON.stringify;
  const one = overrides => baseState({ composio: { project: conn(overrides) } });
  const users = connections => ({ ...baseState({ composio: { project: conn() } }), users: { fixture: { ...validUser(), connections } } });
  const proto = (() => {
    const raw = JSON.parse(j(one()));
    Object.defineProperty(raw.users.fixture.connections, "__proto__", {
      value: {}, enumerable: true, configurable: true, writable: true,
    });
    return j(raw);
  })();
  const cases = [
    ["infra-invalid-json", "{", 400],
    ["infra-empty", "", 400],
    ["infra-array", "[]", 400],
    ["infra-version-1", j({ ...one(), version: 1 })],
    ["infra-version-null", j({ ...one(), version: null })],
    ["infra-missing-instance", j({ ...one(), instanceId: "" }), 400],
    ["infra-users-array", j({ ...one(), users: [] }), 400],
    ["infra-bindings-not-array", j({ ...one(), bindings: {} }), 400],
    ["infra-user-mismatch", j(baseState({ composio: { project: conn() } }, { id: "other" })), 400],
    ["infra-user-no-connections", j(baseState({ composio: { project: conn() } }, { connections: null })), 400],
    ["infra-user-no-defaults", j(baseState({ composio: { project: conn() } }, { defaults: null })), 400],
    ["infra-connections-null", j(users({ composio: null })), 502],
    ["infra-provider-proto", proto, 400],
    ["infra-connection-id-invalid", j(baseState({
      composio: { project: conn(), "a/b": conn({ id: "a/b" }) },
    })), 400],
    ["infra-connection-id-mismatch", j(baseState({ composio: { project: conn({ id: "other" }) } })), 400],
    ["infra-connection-provider-mismatch", j(baseState({
      composio: { project: conn({ provider: "telegram" }) },
    })), 400],
    ["infra-missing-uid", j(one({ uid: "" })), 400],
    ["infra-revision-float", j(one({ revision: 1.5 })), 400],
    ["infra-values-array", j(one({ values: [] })), 400],
    ["infra-values-nonstring", j(one({ values: { apiKey: 5 } })), 400],
    ["infra-unknown-provider", j(baseState({
      nope: { default: conn({ id: "default", provider: "nope" }) },
    }, { defaults: { nope: "default" } })), 404],
    ["infra-bad-source", j(one({ source: "bogus" })), 400],
    ["infra-bad-auth-method", j(one({ authMethod: "bogus" })), 400],
    ["infra-shared-provider-mismatch", j(one({
      values: {}, sharedFrom: { user: "fixture", connection: "project", provider: "telegram" },
    })), 400],
    ["infra-shared-external-source", j(one({
      sharedFrom: { user: "fixture", connection: "project", provider: "composio" },
    })), 400],
    ["infra-shared-values-nonempty", j(one({
      values: { apiKey: composioProjectKey },
      sharedFrom: { user: "fixture", connection: "project", provider: "composio" },
    })), 400],
    ["infra-shared-missing-user", j(one({
      values: {}, sharedFrom: { user: "", connection: "project", provider: "composio" },
    })), 400],
    ["infra-external-secrets", j(baseState({
      github: {
        work: {
          ...connection("work", "github", "oauth2", "account", { apiKey: composioProjectKey }),
          source: "composio",
        },
      },
    }, { defaults: { github: "work" } })), 400],
    ["infra-variables-null", j(baseState({ composio: { project: conn() } }, {}, { variables: null })), 400],
    ["infra-variables-bad-key", j(baseState({ composio: { project: conn() } }, {}, {
      variables: { bad: { provider: "composio", user: "fixture", connection: "project" } },
    })), 400],
    ["infra-variables-bad-ref", j(baseState({ composio: { project: conn() } }, {}, {
      variables: { OK: { provider: "composio", user: "fixture" } },
    })), 400],
    ["infra-variables-bad-identity", j(baseState({ composio: { project: conn() } }, {}, {
      variables: { OK: { provider: "composio", user: "__proto__", connection: "project" } },
    })), 400],
    ["infra-variables-unknown-user", j(baseState({ composio: { project: conn() } }, {}, {
      variables: { OK: { provider: "composio", user: "missing", connection: "project" } },
    })), 404],
    ["infra-variables-valid", j(baseState({ composio: { project: conn() } }, {}, {
      variables: { OK: { provider: "composio", user: "fixture", connection: "project" } },
    })), 200],
    ["infra-seed-mcp-jev", j(baseState({
      composio: { project: conn() },
      mcp: { jev: connection("jev", "mcp", "direct", "account") },
    }, { defaults: { composio: "project", mcp: "jev" } })), 200],
    ["infra-google-runtime-invalid", j(baseState({
      composio: { project: conn() },
      github: {
        work: connection("work", "github", "direct", "account", {}, {
          googleOAuth: { redirectUri: "https://mso.example.com/cb" },
        }),
      },
    }, { defaults: { github: "work" } })), 400],
    ["infra-mcp-runtime-invalid", j(baseState({
      composio: { project: conn() },
      mcp: {
        jev: connection("jev", "mcp", "direct", "account", {}, { mcpOAuth: { id: "g" } }),
      },
    }, { defaults: { composio: "project", mcp: "jev" } })), 400],
    ["infra-runtime-valid", j(baseState({
      composio: { project: conn() },
      "google-search-console": {
        gsc: connection(
          "gsc", "google-search-console", "oauth2", "read-only-account", { appConnection: "app" }, {
          googleOAuth: {
            redirectUri: "https://mso.example.com/api/integrations/google/callback",
            appConnection: "app", appUid: "app-uid", appRevision: 1, subject: "sub",
            email: "fixture@example.test",
            scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
            accessToken: "synthetic-token", refreshToken: "synthetic-refresh",
            expiresAt: 123, state: "connected", updatedAt: 456,
          },
          },
        ),
      },
      "google-oauth-app": {
        app: connection("app", "google-oauth-app", "oauth-app", "client-configuration", {
          clientId: "12345678.apps.googleusercontent.com",
          clientSecret: ["synthetic", "secret", "123456"].join("-"),
        }),
      },
      mcp: {
        jev: connection("jev", "mcp", "oauth2", "account", {}, {
          mcpOAuth: {
            id: "grant", endpoint: "https://example.test/mcp", issuer: "https://issuer.test",
            tokenEndpoint: "https://issuer.test/token", clientId: "client",
            scope: "read write", accessToken: "token", refreshToken: null,
            expiresAt: null, state: "connected", updatedAt: 1,
          },
        }),
      },
    }, { defaults: { composio: "project", "google-search-console": "gsc", mcp: "jev" } })), 200],
  ];
  for (const [name, raw, expected] of cases) add(name, raw, expected);
  return states;
}
