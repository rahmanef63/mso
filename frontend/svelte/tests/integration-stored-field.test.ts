import { test } from "node:test";
import assert from "node:assert/strict";
import { validateIntegrationsSnapshot } from "../src/lib/integrations/integrations-schema.ts";
import { revealStoredField } from "../src/lib/integrations/integrations-workspace-api.ts";
import { SIGNAL } from "./_integrations-fixtures.ts";

const field = { key: "apiKey", label: "API key", stored: true, secret: true };
const row = (overrides: Record<string, unknown> = {}) => validateIntegrationsSnapshot({
  version: 2, user: "second", resolution: "explicit", users: [],
  connections: [{
    user: "second", provider: "stripe", source: "direct", authMethod: "direct",
    scope: "account", id: "prod", label: "Payments", state: "configured", isDefault: true, missing: [],
    fields: [field], ...overrides,
  }],
}).connections[0];

test("only direct, unshared, stored secret fields carry control metadata", async () => {
  const metadata = row({ fields: [
    { ...field, value: "should-not-survive" }, field, { ...field, key: "other", stored: false },
    { ...field, key: "host", secret: false }, { ...field, key: "bad key" }, null,
  ] });
  assert.deepEqual(metadata.storedSecretFields, [{ key: "apiKey", label: "API key" }]);
  assert.ok(!JSON.stringify(metadata).includes("should-not-survive"));
  let sent = false;
  for (const overrides of [{ fields: [] }, { sharedFrom: { user: "alice" } }, { source: "composio" }, { source: "native-mcp" }]) {
    const connection = row(overrides);
    assert.equal(connection.storedSecretFields, undefined);
    await assert.rejects(revealStoredField(connection, field.key, SIGNAL(), async () => {
      sent = true;
      return Response.json({});
    }));
  }
  assert.equal(sent, false);
});

test("Owner reveal posts an explicit route with no ambient credential data or redirects", async () => {
  const result = await revealStoredField(row(), field.key, SIGNAL(), async (path, init) => {
    assert.equal(path, "/api/v1/integrations");
    assert.equal(init?.method, "POST");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "same-origin");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      mode: "reveal", user: "second", provider: "stripe", connection: "prod", key: "apiKey",
    });
    return Response.json({ key: field.key, value: "  exact fixture  " });
  });
  assert.equal(result, "  exact fixture  ");
});

test("refused, mismatched, empty and late replies never supply a value or raw provider error", async () => {
  for (const status of [401, 403, 409, 429, 500]) {
    await assert.rejects(revealStoredField(row(), field.key, SIGNAL(), async () =>
      Response.json({ error: "private provider message" }, { status })),
    (e: Error) => !e.message.includes("private provider message"));
  }
  for (const body of [{ key: "wrong", value: "unrelated" }, { key: field.key, value: "" }]) {
    await assert.rejects(revealStoredField(row(), field.key, SIGNAL(), async () => Response.json(body)));
  }
  const cancel = new AbortController();
  await assert.rejects(revealStoredField(row(), field.key, cancel.signal, async () => {
    cancel.abort();
    return Response.json({ key: field.key, value: "late" });
  }), { name: "AbortError" });
});
