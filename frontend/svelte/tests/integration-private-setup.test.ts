import { test } from "node:test";
import assert from "node:assert/strict";
import { IntegrationSetupSaveError, openIntegrationSetup, saveIntegrationSetup } from "../src/lib/integrations/integrations-setup-api.ts";
import { SIGNAL, SETUP_TOKEN, jsonOf } from "./_integrations-fixtures.ts";
import { setupGrantPayload, setupRequest } from "./integrations-infra-refactor-fixtures.ts";

test("setup grant validates the token, schema and field payload before use", async () => {
  const grant = await openIntegrationSetup(setupRequest, SIGNAL(), async (input, init) => {
    assert.equal(input, "/api/v1/infra/setup");
    assert.equal(init?.method, "POST");
    assert.deepEqual(JSON.parse(String(init?.body)), setupRequest);
    return Response.json(setupGrantPayload(SETUP_TOKEN));
  });
  assert.equal(grant.schema.provider, "convex");
  assert.equal(grant.schema.methodId, "team");
  assert.deepEqual(grant.schema.steps, ["Open Convex team settings."]);
  assert.equal(grant.schema.fields[0]?.stored, true);

  await assert.rejects(
    openIntegrationSetup({ provider: "convex", method: "team", user: "u", connection: "c" }, SIGNAL(), jsonOf({ token: "short", setup: {} })),
    /secure setup response is invalid/,
  );
});

test("saveIntegrationSetup refuses a malformed grant, empty values, and reports verification honestly", async () => {
  await assert.rejects(saveIntegrationSetup("bad", { teamToken: "x" }, SIGNAL(), jsonOf({})), /no longer valid/);
  await assert.rejects(saveIntegrationSetup(SETUP_TOKEN, { teamToken: "   " }, SIGNAL(), jsonOf({})), /at least one credential value/);

  const result = await saveIntegrationSetup(SETUP_TOKEN, { teamToken: "  secret  " }, SIGNAL(), async (input, init) => {
    assert.equal(input, "/api/integrations/setup");
    assert.equal(init?.credentials, "omit");
    assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${SETUP_TOKEN}`);
    assert.deepEqual(JSON.parse(String(init?.body)), { action: "save", values: { teamToken: "secret" } });
    return Response.json({ ok: true, verified: true, provider: "convex" });
  });
  assert.deepEqual(result, { verified: true, provider: "convex" });

  const unverified = await saveIntegrationSetup(SETUP_TOKEN, { appId: "asdk_app_x" }, SIGNAL(),
    jsonOf({ ok: true, verified: false, provider: "openai-app" }));
  assert.equal(unverified.verified, false);

  await assert.rejects(
    saveIntegrationSetup(SETUP_TOKEN, { teamToken: "x" }, SIGNAL(), jsonOf({ ok: false })),
    /secure setup save response is invalid/,
  );
});

test("saveIntegrationSetup preserves field feedback and signals when to open a new grant", async () => {
  for (const remainingAttempts of [2, 0]) {
    const message = "Check that the Deployment key belongs to this deployment.";
    await assert.rejects(
      saveIntegrationSetup(SETUP_TOKEN, { deployKey: "synthetic" }, SIGNAL(), async () => Response.json({
        error: "credential_validation_failed", message, field: "deployKey", remainingAttempts,
      }, { status: 422 })),
      (error: unknown) => error instanceof IntegrationSetupSaveError && error.message === message &&
        error.field === "deployKey" && error.remainingAttempts === remainingAttempts && error.reopen === (remainingAttempts === 0),
    );
  }
});
