import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearConnectionCredentials, copyConnection, deleteConnection, manageErrorMessage, renameConnection,
  setDefaultConnection, shareConnection, unshareConnection, type ConnectionRef,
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
