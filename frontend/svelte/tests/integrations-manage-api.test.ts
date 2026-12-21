import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearConnectionCredentials, copyConnection, deleteConnection, deleteOwner, deleteVariable, duplicateOwner,
  manageErrorMessage, mapFolder, renameConnection, renameOwner, setDefaultConnection, setDefaultOwner, setVariable,
  shareConnection, unmapFolder, unshareConnection, type ConnectionRef,
} from "../src/lib/integrations/integrations-manage-api.ts";
import { validateIntegrationsSnapshot } from "../src/lib/integrations/integrations-schema.ts";
import { SIGNAL } from "./_integrations-fixtures.ts";

// The fields `lib/infra/connection-manage.ts` accepts per action. The server refuses any
// other key with invalid_management_fields, so a request must stay inside these lists.
const SERVER_SHAPES: Record<string, string[]> = {
  "connection.rename": ["user", "provider", "connection", "label"],
  "connection.default": ["user", "provider", "connection"],
  "connection.delete": ["user", "provider", "connection"],
  "connection.share": ["user", "provider", "connection", "target", "label", "makeDefault"],
  "connection.duplicate": ["user", "provider", "connection", "target", "targetConnection", "label", "copyCredentials", "makeDefault"],
  "connection.unshare": ["user", "provider", "connection"],
  "credential.delete": ["user", "provider", "connection", "key"],
  "user.rename": ["user", "target", "label"],
  "user.duplicate": ["user", "target", "label", "copyCredentials"],
  "user.delete": ["user"],
  "user.default": ["user"],
  "folder.map": ["user", "path", "provider", "connection"],
  "folder.unmap": ["path"],
  "variable.set": ["key", "user", "provider", "connection"],
  "variable.delete": ["key"],
};

const REF: ConnectionRef = { user: "alice", provider: "cloudflare", connection: "production" };

function recorder() {
  const bodies: Record<string, unknown>[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(input, "/api/v1/integrations");
    assert.equal(init?.method, "POST");
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true });
  };
  return { bodies, fetcher: fetcher as typeof fetch };
}

function assertShape(body: Record<string, unknown>) {
  assert.equal(body.mode, "manage");
  assert.equal(body.confirm, true);
  const action = String(body.action);
  const allowed = SERVER_SHAPES[action];
  assert.ok(allowed, `unexpected action ${action}`);
  for (const key of Object.keys(body)) {
    if (key === "mode" || key === "action" || key === "confirm") continue;
    assert.ok(allowed.includes(key), `${action} must not send ${key}`);
  }
}

test("each connection action sends only the fields the server accepts", async () => {
  const { bodies, fetcher } = recorder();
  await setDefaultConnection(REF, SIGNAL(), fetcher);
  await renameConnection(REF, "  Production DNS  ", SIGNAL(), fetcher);
  await deleteConnection(REF, SIGNAL(), fetcher);
  await clearConnectionCredentials(REF, null, SIGNAL(), fetcher);
  await clearConnectionCredentials(REF, "apiToken", SIGNAL(), fetcher);
  await copyConnection(REF, { target: "bob", targetConnection: "prod-copy", label: "Copy", copyCredentials: true, makeDefault: false }, SIGNAL(), fetcher);
  await shareConnection(REF, { target: "bob", label: "Shared DNS", makeDefault: true }, SIGNAL(), fetcher);
  await unshareConnection(REF, SIGNAL(), fetcher);
  assert.equal(bodies.length, 8);
  bodies.forEach(assertShape);
  assert.equal(bodies[1].label, "Production DNS");
  assert.equal(bodies[3].key, undefined);
  assert.equal(bodies[4].key, "apiToken");
  assert.deepEqual(
    { target: bodies[5].target, targetConnection: bodies[5].targetConnection, copyCredentials: bodies[5].copyCredentials },
    { target: "bob", targetConnection: "prod-copy", copyCredentials: true },
  );
  assert.equal(bodies[6].makeDefault, true);
});

test("bad input is refused before any request", async () => {
  const { bodies, fetcher } = recorder();
  await assert.rejects(renameConnection(REF, "   ", SIGNAL(), fetcher), /label of 1 to 120/);
  await assert.rejects(renameConnection(REF, "x".repeat(121), SIGNAL(), fetcher), /label of 1 to 120/);
  await assert.rejects(
    copyConnection(REF, { target: "alice", targetConnection: "c2", label: "L", copyCredentials: false, makeDefault: false }, SIGNAL(), fetcher),
    /another owner/,
  );
  await assert.rejects(
    copyConnection(REF, { target: "bob", targetConnection: "bad id", label: "L", copyCredentials: false, makeDefault: false }, SIGNAL(), fetcher),
    /Invalid connection id/,
  );
  await assert.rejects(shareConnection(REF, { target: "alice", label: "L", makeDefault: false }, SIGNAL(), fetcher), /its own owner/);
  assert.equal(bodies.length, 0);
});

test("server error codes become plain messages", async () => {
  const failing = (async () => Response.json({ error: "connection_has_shared_dependents" }, { status: 409 })) as typeof fetch;
  await assert.rejects(deleteConnection(REF, SIGNAL(), failing), /shared alias\. Unshare those first/);
  const unknown = (async () => Response.json({ error: "something_new" }, { status: 400 })) as typeof fetch;
  await assert.rejects(deleteConnection(REF, SIGNAL(), unknown), /Delete connection failed \(400\)/);
  assert.equal(manageErrorMessage("user_not_found", "x"), "That credential owner no longer exists. Refresh the page.");
  assert.equal(manageErrorMessage("toString", "fallback"), "fallback");
});

test("a shared alias keeps who shared it and never exposes stored fields", () => {
  const snapshot = validateIntegrationsSnapshot({
    version: 2, user: "bob", resolution: "explicit",
    users: [{ id: "bob", label: "Bob", isDefault: true, connectionCount: 1 }],
    connections: [{
      user: "bob", id: "dns", label: "Shared DNS", provider: "cloudflare", source: "direct", authMethod: "direct",
      scope: "account", isDefault: false, missing: [], state: "verified",
      sharedFrom: { user: "alice", provider: "cloudflare", connection: "production" },
      fields: [{ key: "apiToken", label: "API token", secret: true, stored: true }],
    }],
  });
  const row = snapshot.connections[0];
  assert.deepEqual(row.sharedFrom, { user: "alice", connection: "production" });
  assert.equal(row.storedSecretFields, undefined);
});

test("owner, folder and variable actions send only the fields the server accepts", async () => {
  const { bodies, fetcher } = recorder();
  await renameOwner("alice", "alice-work", "Alice (work)", SIGNAL(), fetcher);
  await duplicateOwner("alice", "alice-copy", "Alice copy", false, SIGNAL(), fetcher);
  await setDefaultOwner("alice", SIGNAL(), fetcher);
  await deleteOwner("alice", SIGNAL(), fetcher);
  await mapFolder("alice", " /srv/site ", null, SIGNAL(), fetcher);
  await mapFolder("alice", "/srv/site", { provider: "cloudflare", connection: "production" }, SIGNAL(), fetcher);
  await unmapFolder("/srv/site", SIGNAL(), fetcher);
  await setVariable("DNS_TOKEN", REF, SIGNAL(), fetcher);
  await deleteVariable("DNS_TOKEN", SIGNAL(), fetcher);
  assert.equal(bodies.length, 9);
  bodies.forEach(assertShape);
  assert.equal(bodies[1].copyCredentials, false);
  assert.equal(bodies[4].path, "/srv/site");
  assert.equal(bodies[4].provider, undefined);
  assert.deepEqual([bodies[5].provider, bodies[5].connection], ["cloudflare", "production"]);
  assert.deepEqual([bodies[7].key, bodies[7].user, bodies[7].connection], ["DNS_TOKEN", "alice", "production"]);
});

test("owner, folder and variable input is checked before any request", async () => {
  const { bodies, fetcher } = recorder();
  await assert.rejects(renameOwner("alice", "bad id", "L", SIGNAL(), fetcher), /Invalid owner id/);
  await assert.rejects(duplicateOwner("alice", "alice", "L", false, SIGNAL(), fetcher), /already exists/);
  await assert.rejects(mapFolder("alice", "relative/path", null, SIGNAL(), fetcher), /absolute folder path/);
  await assert.rejects(setVariable("dns_token", REF, SIGNAL(), fetcher), /capital letters/);
  assert.equal(bodies.length, 0);
});

test("the snapshot keeps folder routes and variables, and tolerates hosts that omit them", () => {
  const base = { version: 2, user: "alice", resolution: "explicit", users: [], connections: [] };
  const full = validateIntegrationsSnapshot({
    ...base,
    bindings: [{ path: "/srv/site", user: "alice", connections: { cloudflare: "production" } }],
    variables: { DNS_TOKEN: { provider: "convex-cloud", user: "alice", connection: "prod" } },
  });
  assert.deepEqual(full.bindings, [{ path: "/srv/site", user: "alice", connections: { cloudflare: "production" } }]);
  assert.deepEqual(full.variables, { DNS_TOKEN: { provider: "convex", user: "alice", connection: "prod" } });
  const bare = validateIntegrationsSnapshot(base);
  assert.deepEqual([bare.bindings, bare.variables], [[], {}]);
  assert.throws(() => validateIntegrationsSnapshot({ ...base, bindings: [{ path: "/x" }] }), /response is invalid/);
});
