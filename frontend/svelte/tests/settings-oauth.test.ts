import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  OAUTH_DEFAULT_INTERVAL_MS,
  OAUTH_MAX_INTERVAL_MS,
  OAUTH_MIN_INTERVAL_MS,
  OAUTH_PROVIDERS,
  clampOAuthInterval,
  pollProviderOAuth,
  startProviderOAuth,
} from "../src/lib/settings/settings-oauth-api.ts";

const signal = new AbortController().signal;
const bridge = { surface: "web" as const, apiBaseOrigin: null };

const jsonOf = (body: unknown, status = 200): typeof fetch => async () =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
  }) as Response;

test("only the wired provider is offered", () => {
  assert.deepEqual(OAUTH_PROVIDERS.map((p) => p.id), ["openai"]);
});

test("clampOAuthInterval keeps polling between 3s and 30s", () => {
  assert.equal(clampOAuthInterval(undefined), OAUTH_DEFAULT_INTERVAL_MS);
  assert.equal(clampOAuthInterval("5000"), OAUTH_DEFAULT_INTERVAL_MS);
  assert.equal(clampOAuthInterval(Number.NaN), OAUTH_DEFAULT_INTERVAL_MS);
  assert.equal(clampOAuthInterval(0), OAUTH_MIN_INTERVAL_MS);
  assert.equal(clampOAuthInterval(-1), OAUTH_MIN_INTERVAL_MS);
  assert.equal(clampOAuthInterval(5000), 5000);
  assert.equal(clampOAuthInterval(5_000.7), 5_001);
  assert.equal(clampOAuthInterval(10_000_000), OAUTH_MAX_INTERVAL_MS);
});

test("startProviderOAuth posts action=start and normalizes the device code", async () => {
  let body: unknown;
  const start = await startProviderOAuth("openai", signal, async (input, init) => {
    assert.equal(String(input), "/api/oauth/openai");
    assert.equal(init?.method, "POST");
    body = JSON.parse(String(init?.body));
    return Response.json({ verificationUrl: "https://auth.openai.com/device", userCode: "ABCD-1234", intervalMs: 0 });
  }, bridge);
  assert.deepEqual(body, { action: "start" });
  assert.deepEqual(start, { verificationUrl: "https://auth.openai.com/device", userCode: "ABCD-1234", intervalMs: OAUTH_MIN_INTERVAL_MS });
});

test("startProviderOAuth rejects an invalid payload or a non-https verification url", async () => {
  for (const payload of [
    { userCode: "ABCD-1234" },
    { verificationUrl: "https://auth.openai.com/device" },
    { verificationUrl: "https://auth.openai.com/device", userCode: "" },
    { verificationUrl: "http://auth.openai.com/device", userCode: "ABCD-1234" },
  ]) {
    await assert.rejects(
      startProviderOAuth("openai", signal, jsonOf(payload), bridge),
      (e: unknown) => e instanceof ApiError && e.status === 502,
      JSON.stringify(payload),
    );
  }
});

test("pollProviderOAuth reports pending and connected states", async () => {
  const pending = await pollProviderOAuth("openai", false, signal, async (_input, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { action: "poll", select: false });
    return Response.json({ pending: true });
  }, bridge);
  assert.deepEqual(pending, { status: "pending" });

  const connected = await pollProviderOAuth("openai", true, signal, async (_input, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { action: "poll", select: true });
    return Response.json({ ok: true, slug: "openai-codex", model: "gpt-5", selected: true });
  }, bridge);
  assert.deepEqual(connected, { status: "connected", slug: "openai-codex", model: "gpt-5", selected: true });
});

test("pollProviderOAuth defaults slug and model without inventing a model literal", async () => {
  const connected = await pollProviderOAuth("openai", false, signal, jsonOf({ ok: true, selected: false }), bridge);
  assert.deepEqual(connected, { status: "connected", slug: "openai-codex", model: "", selected: false });
});

test("pollProviderOAuth explains an expired flow and rejects a malformed success", async () => {
  await assert.rejects(
    pollProviderOAuth("openai", false, signal, jsonOf({ error: "no_flow" }, 400), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 400 && /expired/.test(e.message),
  );
  await assert.rejects(
    pollProviderOAuth("openai", false, signal, jsonOf({ selected: true }), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 502,
  );
  await assert.rejects(
    pollProviderOAuth("openai", false, signal, jsonOf({ ok: true }, 502), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 502,
  );
});

test("startProviderOAuth maps an unsupported provider error and a 403", async () => {
  await assert.rejects(
    startProviderOAuth("openai", signal, jsonOf({ error: "openai OAuth is not supported yet" }, 400), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 400 && /not supported yet/.test(e.message),
  );
  await assert.rejects(
    startProviderOAuth("openai", signal, jsonOf({ error: "Unauthorized" }, 403), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 403 && /Owner role/.test(e.message),
  );
});
