import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deepLinkKey, deepLinkRoute, googleReturnNotice, parseIntegrationsDeepLink, readIntegrationsDeepLink,
} from "../src/lib/integrations/integrations-deep-link.ts";
import { workspaceAppForPath } from "../src/lib/shell/shell-registry.ts";
import { googleConsentUrl, readGoogleCatalog, readGoogleInfo } from "../src/lib/integrations/integrations-google-schema.ts";
import { bindGoogleApp, disconnectGoogle, startGoogleAuthorization, verifyGoogle } from "../src/lib/integrations/integrations-google-api.ts";
import { createDemoLogin, deleteDemoLogin, listDemoLogins, revealDemoPassword } from "../src/lib/integrations/integrations-demo-api.ts";
import { validateIntegrationsSnapshot } from "../src/lib/integrations/integrations-schema.ts";
import { demoScope, preservesPins } from "../src/lib/integrations/integrations-routing-schema.ts";
import { SIGNAL } from "./_integrations-fixtures.ts";

// Keys the server accepts: app/api/v1/integrations/handler.ts (reveal), lib/infra/connection-dispatch.ts
// (execute) and DEMO_FIELDS in lib/infra/connection-manage.ts (demo.*).
const EXECUTE_KEYS = ["mode", "user", "provider", "connection", "operation", "arguments", "tool", "confirm"];
const REVEAL_KEYS = ["mode", "provider", "user", "connection", "cwd", "demoId", "key"];
const DEMO_FIELDS: Record<string, string[]> = {
  "demo.create": ["cwd", "expectedOwner", "email", "password", "label", "site", "notes"],
  "demo.list": ["cwd"],
  "demo.delete": ["cwd", "id"],
};
const REF = { user: "alice", provider: "google-search-console", connection: "site" };

function recorder(reply: unknown = { ok: true }) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Response.json(reply);
  };
  return { calls, fetcher: fetcher as typeof fetch };
}

test("a connection address opens that owner, provider and connection", () => {
  const link = parseIntegrationsDeepLink("?provider=github&user=alice&connection=work");
  assert.deepEqual(link, { kind: "integrations-link", user: "alice", provider: "github", connection: "work" });
  assert.deepEqual(deepLinkRoute(link!), { kind: "provider", providerId: "github" });
  assert.deepEqual(workspaceAppForPath("/integrations", "?provider=github&user=alice&connection=work"),
    { app: "integrations", payload: link });
});

test("malformed or ambiguous parts are dropped, never defaulted", () => {
  assert.equal(parseIntegrationsDeepLink(""), null);
  assert.equal(parseIntegrationsDeepLink("?connection=work"), null, "a connection needs its provider");
  assert.equal(parseIntegrationsDeepLink("?user=__proto__"), null);
  assert.equal(parseIntegrationsDeepLink("?user=../etc"), null);
  assert.equal(parseIntegrationsDeepLink("?user=a&user=b"), null, "a repeated key is ambiguous");
  assert.equal(parseIntegrationsDeepLink("?cwd=relative/path"), null);
  assert.equal(parseIntegrationsDeepLink("?section=ai-providers"), null, "not in Svelte yet");
  assert.deepEqual(workspaceAppForPath("/integrations"), { app: "integrations" });
  assert.deepEqual(workspaceAppForPath("/integrations/manager"), { app: "integrations" });
});

test("sections, transfer, the Google return and a folder", () => {
  assert.equal(parseIntegrationsDeepLink("?section=variables")?.section, "owner");
  assert.equal(parseIntegrationsDeepLink("?section=demo-users")?.section, "demo");
  assert.equal(parseIntegrationsDeepLink("?transfer=1")?.section, "transfer");
  const google = parseIntegrationsDeepLink("?google=authorized")!;
  assert.equal(deepLinkRoute(google), null);
  assert.match(googleReturnNotice(google), /^Google authorization completed/);
  assert.match(googleReturnNotice(parseIntegrationsDeepLink("?google=retry")!), /not completed/);
  const demo = parseIntegrationsDeepLink("?cwd=/srv/site")!;
  assert.deepEqual(deepLinkRoute(demo), { kind: "section", section: "demo" });
});

test("a link carried in a saved layout is validated again", () => {
  const link = parseIntegrationsDeepLink("?provider=github&user=alice&connection=work&google=retry")!;
  assert.deepEqual(readIntegrationsDeepLink(JSON.parse(JSON.stringify(link))), link);
  assert.equal(deepLinkKey(readIntegrationsDeepLink(link)!), deepLinkKey(link));
  assert.equal(readIntegrationsDeepLink({ ...link, kind: "other" }), null);
  assert.equal(readIntegrationsDeepLink("/manager"), null);
  assert.equal(readIntegrationsDeepLink({ kind: "integrations-link", user: "bad id", provider: "github" }), null);
  assert.equal(readIntegrationsDeepLink({ kind: "integrations-link", user: "alice", cwd: 123 }), null);
});

test("only Google's own consent page is accepted", () => {
  assert.equal(googleConsentUrl("https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y"),
    "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y");
  for (const bad of ["http://accounts.google.com/o/oauth2/v2/auth", "https://accounts.google.com.evil.test/o/oauth2/v2/auth",
    "https://accounts.google.com/signin", "https://user:pw@accounts.google.com/o/oauth2/v2/auth", "not a url", 42]) {
    assert.equal(googleConsentUrl(bad), null, String(bad));
  }
});

test("Google metadata is read from the snapshot and catalog, nothing else", () => {
  assert.deepEqual(readGoogleInfo({ appConnection: "app", requiredScope: "scope", account: { email: "a@example.com" }, refreshToken: "x" }),
    { appConnection: "app", requiredScope: "scope", accountEmail: "a@example.com" });
  assert.equal(readGoogleInfo("x"), undefined);
  assert.equal(readGoogleCatalog({ id: "github" }), undefined);
  assert.deepEqual(readGoogleCatalog({ nativeGoogle: true, callbackUrl: "http://plain", operations: [{ name: "sites.list" }, 5] }),
    { callbackUrl: null, operations: [{ name: "sites.list", description: "" }] });
  const snapshot = validateIntegrationsSnapshot({ version: 2, user: "alice", resolution: "explicit", users: [], connections: [{
    user: "alice", id: "site", label: "Site", provider: "google-search-console", source: "direct", authMethod: "google-oauth",
    scope: "user", isDefault: true, missing: [], state: "authorized", google: { appConnection: "app", account: null },
  }] });
  assert.deepEqual(snapshot.connections[0].google, { appConnection: "app", requiredScope: null, accountEmail: null });
});

test("Google actions send only the execute fields the server accepts", async () => {
  const { calls, fetcher } = recorder({ ok: true, detail: "Verified access" });
  await bindGoogleApp(REF, "my-app", SIGNAL(), fetcher);
  await disconnectGoogle(REF, SIGNAL(), fetcher);
  assert.deepEqual(await verifyGoogle(REF, SIGNAL(), fetcher), { ok: true, detail: "Verified access" });
  assert.deepEqual(calls.map((c) => c.body.operation), ["google.bind", "google.disconnect", "verify"]);
  for (const { url, body } of calls) {
    assert.equal(url, "/api/v1/integrations");
    assert.equal(body.mode, "execute");
    for (const key of Object.keys(body)) assert.ok(EXECUTE_KEYS.includes(key), key);
  }
  assert.deepEqual(calls[0].body.arguments, { appConnection: "my-app" });
  await assert.rejects(bindGoogleApp(REF, "", SIGNAL(), fetcher), /Choose a Google OAuth app/);
});

test("consent starts at the Google route and refuses a foreign link", async () => {
  const good = recorder({ authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=s", expiresIn: 600 });
  assert.equal(await startGoogleAuthorization(REF, SIGNAL(), good.fetcher), "https://accounts.google.com/o/oauth2/v2/auth?state=s");
  assert.equal(good.calls[0].url, "/api/integrations/google/start");
  assert.deepEqual(Object.keys(good.calls[0].body).sort(), ["connection", "provider", "user"]);
  const bad = recorder({ authorizationUrl: "https://evil.test/o/oauth2/v2/auth" });
  await assert.rejects(startGoogleAuthorization(REF, SIGNAL(), bad.fetcher), /not a Google address/);
  const refused = (async () => Response.json({ error: "google_same_origin_required" }, { status: 403 })) as typeof fetch;
  await assert.rejects(startGoogleAuthorization(REF, SIGNAL(), refused), /public HTTPS address/);
});

test("demo logins send only the demo fields and never keep a password from a list", async () => {
  const { calls, fetcher } = recorder({ owner: "alice", workspace: "/srv/site", demoUsers: [
    { id: "d1", email: "qa@example.com", label: "QA", password: "leaked", site: "", notes: null },
    { id: "", email: "broken" },
  ] });
  const rows = await listDemoLogins("/srv/site", "alice", SIGNAL(), fetcher);
  assert.deepEqual(rows, [{ id: "d1", email: "qa@example.com", label: "QA", site: null, notes: null }]);
  await createDemoLogin("/srv/site", "alice", { email: " qa@example.com ", password: "pw", label: " ", site: "https://site.test" }, SIGNAL(), fetcher);
  await deleteDemoLogin("/srv/site", "d1", SIGNAL(), fetcher);
  for (const { body } of calls) {
    assert.equal(body.mode, "manage");
    const allowed = DEMO_FIELDS[String(body.action)];
    for (const key of Object.keys(body)) if (!["mode", "action", "confirm"].includes(key)) assert.ok(allowed.includes(key), key);
  }
  assert.equal(calls[0].body.confirm, undefined);
  assert.deepEqual(calls[1].body, { mode: "manage", action: "demo.create", confirm: true, expectedOwner: "alice", cwd: "/srv/site", email: "qa@example.com", password: "pw", site: "https://site.test" });
  assert.equal(calls[2].body.confirm, true);
  await assert.rejects(createDemoLogin("/srv/site", "alice", { email: "nope", password: "pw" }, SIGNAL(), fetcher), /valid email/);
  await assert.rejects(listDemoLogins("relative", "alice", SIGNAL(), fetcher), /project folder/);
});

test("a stale demo form cannot silently retry without the owner precondition", async () => {
  const { calls, fetcher } = recorder();
  const draft = { email: "qa@example.com", password: "pw" };
  await assert.rejects(createDemoLogin("/srv/site", "", draft, SIGNAL(), fetcher), /folder route changed/);
  assert.equal(calls.length, 0);
  const stale = async () => Response.json({ error: "demo_route_changed" }, { status: 409 });
  await assert.rejects(createDemoLogin("/srv/site", "alice", draft, SIGNAL(), stale), /folder route changed/);
});

test("a demo password is read only through the audited reveal", async () => {
  const { calls, fetcher } = recorder({ key: "password", value: "s3cret" });
  assert.equal(await revealDemoPassword("/srv/site", "d1", SIGNAL(), fetcher), "s3cret");
  for (const key of Object.keys(calls[0].body)) assert.ok(REVEAL_KEYS.includes(key), key);
  assert.deepEqual(calls[0].body, { mode: "reveal", cwd: "/srv/site", demoId: "d1", key: "password" });
  const limited = (async () => Response.json({ error: "rate_limited" }, { status: 429 })) as typeof fetch;
  await assert.rejects(revealDemoPassword("/srv/site", "d1", SIGNAL(), limited), /Too many reveals/);
});

test("invalid explicit scopes cannot open a connection or demo under the default owner", () => {
  assert.equal(parseIntegrationsDeepLink("?provider=github&connection=work"), null);
  assert.equal(parseIntegrationsDeepLink("?user=a&provider=github&connection=x&connection=y"), null);
  assert.equal(readIntegrationsDeepLink({ kind: "integrations-link", provider: "github", connection: "work" }), null);
  for (const scope of ["user=", "user=a&user=b", "user=bad+id", "user=prototype", "cwd=relative", "cwd=/a&cwd=/b"]) {
    assert.equal(parseIntegrationsDeepLink("?provider=github&connection=work&" + scope), null, scope);
  }
});

test("a demo folder requires an exact match for the selected owner", () => {
  const other = { path: "/srv/b", user: "bob", connections: {} };
  const mine = { path: "/srv/a", user: "alice", connections: { github: "work" } };
  const routes = [other, mine];
  for (const path of [null, "/srv/missing", "/srv/b", "/srv/a/child"]) {
    assert.deepEqual(demoScope(routes, "alice", path), { folders: [mine], selected: "" });
  }
  assert.deepEqual(demoScope(routes, null, "/srv/a"), { folders: [], selected: "" });
  assert.equal(demoScope(routes, "alice", "/srv/a").selected, "/srv/a");
  assert.equal(preservesPins(routes, "alice", " /srv/a "), true);
  assert.equal(preservesPins(routes, "bob", "/srv/a"), false);
  assert.equal(preservesPins(routes, "bob", "/srv/b"), false);
});

test("a demo response for a changed route cannot populate the list", async () => {
  for (const [owner, workspace] of [["bob", "/srv/site"], ["alice", "/srv/other"]]) {
    const { fetcher } = recorder({ owner, workspace, demoUsers: [] });
    await assert.rejects(listDemoLogins("/srv/site", "alice", SIGNAL(), fetcher), /folder route changed/);
  }
});

test("nonsecret settings are clearable without revealing or retaining their value", () => {
  const connection = { user: "alice", id: "site", label: "Site", provider: "google-search-console",
    source: "direct", authMethod: "google-oauth", scope: "user", isDefault: true, missing: [], state: "authorized",
    fields: [{ key: "appConnection", label: "App", secret: false, stored: true, value: "never-copy" }] };
  const snapshot = validateIntegrationsSnapshot({ version: 2, user: "alice", resolution: "explicit", users: [],
    connections: [connection, { ...connection, id: "shared", sharedFrom: { user: "bob" } }] });
  assert.equal(snapshot.connections[0].hasStoredFields, true);
  assert.equal(snapshot.connections[0].storedSecretFields, undefined);
  assert.equal(snapshot.connections[1].hasStoredFields, undefined);
  assert.equal(JSON.stringify(snapshot).includes("never-copy"), false);
});
