import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  a2aTaskLabel,
  createA2AInboundToken,
  parseA2AState,
  readA2AState,
  registerA2APeer,
  removeA2AInboundToken,
  removeA2APeer,
  shortA2AId,
} from "../src/lib/settings/settings-a2a-api.ts";

const signal = new AbortController().signal;
const bridge = { surface: "web" as const, apiBaseOrigin: null };

const jsonOf = (body: unknown, status = 200): typeof fetch => async () =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
  }) as Response;

const stateBody = {
  inbound: { enabled: true, origin: "https://mso.example.com", cardUrl: "https://mso.example.com/.well-known/agent-card.json", protocolUrl: "https://mso.example.com/api/a2a", publicOrigin: "https://mso.example.com", loopbackOrigin: "http://127.0.0.1:4005", extra: "dropped" },
  agents: [
    { id: "ag_1", alias: "reviewer", cardUrl: "https://peer.example/card.json", card: { name: "Reviewer", version: "1.2.0", requiresAuthentication: true, securitySchemeNames: ["bearer"], capabilities: { streaming: true, push: false, junk: "no" } }, credentialProfileId: "cred_1", registeredAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
    { alias: "missing id dropped" },
  ],
  credentials: [
    { id: "cred_1", agentId: "ag_1", label: "peer token", kind: "bearer", createdAt: "x", updatedAt: "y" },
    { id: "cred_2", agentId: "ag_1", label: "weird", kind: "kerberos" },
  ],
  inboundTokens: [
    { id: "in_1", label: "peer", scope: "write", createdAt: "2026-01-02T00:00:00.000Z", secretHash: "leak" },
    { id: "in_2", label: "bad scope", scope: "root" },
  ],
  tasks: [
    { id: "task_1", principal: "cli:owner", scope: "exec", status: { state: "TASK_STATE_COMPLETED", timestamp: "t" }, active: false, updatedAt: "2026-01-03T00:00:00.000Z" },
    { id: "task_2", principal: "cli:owner", scope: "read" },
  ],
  activity: [
    { ts: "2026-01-03T00:00:00.000Z", action: "a2a.send", actor: "dev", target: "ag_1", ok: true, detail: "outbound.send" },
    null,
  ],
  unrelated: { secret: "never rendered" },
};

test("readA2AState reads GET ?action=state and projects only known fields", async () => {
  let seenUrl = "";
  let seenInit: RequestInit | undefined;
  const state = await readA2AState(signal, async (input, init) => {
    seenUrl = String(input);
    seenInit = init;
    return Response.json(stateBody);
  }, bridge);
  assert.equal(seenUrl, "/api/v1/a2a?action=state");
  assert.equal(seenInit?.method, "GET");
  assert.equal(seenInit?.credentials, "same-origin");
  assert.equal(seenInit?.cache, "no-store");

  assert.deepEqual(state.inbound, {
    enabled: true,
    origin: "https://mso.example.com",
    cardUrl: "https://mso.example.com/.well-known/agent-card.json",
    protocolUrl: "https://mso.example.com/api/a2a",
  });
  // One malformed agent row is dropped; the valid one keeps only modeled fields.
  assert.equal(state.agents.length, 1);
  assert.deepEqual(state.agents[0], {
    id: "ag_1",
    alias: "reviewer",
    cardName: "Reviewer",
    cardVersion: "1.2.0",
    cardUrl: "https://peer.example/card.json",
    requiresAuthentication: true,
    securitySchemeNames: ["bearer"],
    capabilities: { streaming: true, push: false },
    credentialProfileId: "cred_1",
  });
  // An unknown credential kind is dropped rather than rendered as a fake one.
  assert.deepEqual(state.credentials.map((c) => c.id), ["cred_1"]);
  // A raw inbound token hash must never survive validation.
  assert.deepEqual(state.inboundTokens, [
    { id: "in_1", label: "peer", scope: "write", createdAt: "2026-01-02T00:00:00.000Z" },
    { id: "in_2", label: "bad scope", scope: "read", createdAt: "" },
  ]);
  assert.equal("secretHash" in state.inboundTokens[0], false);
  assert.equal(state.tasks[1].state, "unknown");
  assert.equal(state.activity.length, 1);
  assert.equal("unrelated" in state, false);
});

test("parseA2AState fails closed on a malformed envelope", async () => {
  for (const payload of [null, [], "nope", 7, { inbound: null }, { inbound: { enabled: "yes" } }, { inbound: { enabled: true }, agents: "no" }, { inbound: { enabled: true }, credentials: 5 }, { inbound: { enabled: true }, inboundTokens: {} }, { inbound: { enabled: true }, tasks: 1 }, { inbound: { enabled: true }, activity: "x" }]) {
    assert.throws(() => parseA2AState(payload), (e: unknown) => e instanceof ApiError && e.status === 502, JSON.stringify(payload));
  }
});

test("parseA2AState tolerates a minimal payload with absent collections", () => {
  const state = parseA2AState({ inbound: { enabled: false, reason: "disabled" } });
  assert.deepEqual(state, {
    inbound: { enabled: false, origin: null, cardUrl: null, protocolUrl: null, reason: "disabled" },
    agents: [], credentials: [], inboundTokens: [], tasks: [], activity: [],
  });
});

test("readA2AState maps a 403 to an owner-role message and an HTML body to unavailable", async () => {
  await assert.rejects(
    readA2AState(signal, jsonOf({ error: "owner_role_required" }, 403), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 403 && /Owner role/.test(e.message),
  );
  await assert.rejects(
    readA2AState(signal, async () => new Response("<html>login</html>", { headers: { "Content-Type": "text/html" } }), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 502,
  );
});

test("registerA2APeer posts register with the trimmed url and optional alias", async () => {
  let body: Record<string, unknown> | undefined;
  const result = await registerA2APeer({ url: "  https://peer.example/card.json  ", alias: "  reviewer " }, signal, async (_input, init) => {
    body = JSON.parse(String(init?.body));
    assert.equal(init?.method, "POST");
    return Response.json({ agent: { id: "ag_1" } });
  }, bridge);
  assert.deepEqual(body, { action: "register", url: "https://peer.example/card.json", alias: "reviewer" });
  assert.deepEqual(result, { agent: { id: "ag_1" } });
});

test("registerA2APeer omits a blank alias and rejects non-http urls before any request", async () => {
  const noAlias = await registerA2APeer({ url: "https://peer.example/card.json", alias: "   " }, signal, async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal("alias" in body, false);
    return Response.json({ agent: { id: "ag_1" } });
  }, bridge);
  assert.deepEqual(noAlias, { agent: { id: "ag_1" } });

  for (const url of ["", "   ", "javascript:alert(1)", "file:///etc/passwd", "peer.example/card.json"]) {
    let called = false;
    await assert.rejects(
      registerA2APeer({ url }, signal, async () => { called = true; return Response.json({}); }, bridge),
      (e: unknown) => e instanceof ApiError && e.status === 400,
      url,
    );
    assert.equal(called, false, `no request for ${url}`);
  }
});

test("removeA2APeer and removeA2AInboundToken require a target and post the exact action", async () => {
  const seen: Record<string, unknown>[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    seen.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true });
  };
  await removeA2APeer(" ag_1 ", signal, fetcher, bridge);
  await removeA2AInboundToken(" in_1 ", signal, fetcher, bridge);
  assert.deepEqual(seen, [
    { action: "remove", target: "ag_1" },
    { action: "inbound-token-remove", tokenId: "in_1" },
  ]);
  for (const blank of ["", "   "]) {
    await assert.rejects(removeA2APeer(blank, signal, fetcher, bridge), (e: unknown) => e instanceof ApiError && e.status === 400);
    await assert.rejects(removeA2AInboundToken(blank, signal, fetcher, bridge), (e: unknown) => e instanceof ApiError && e.status === 400);
  }
});

test("createA2AInboundToken returns the one-time token and validates the profile", async () => {
  const created = await createA2AInboundToken({ label: " peer ", scope: "exec" }, signal, async (_input, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { action: "inbound-token-create", label: "peer", scope: "exec" });
    return Response.json({ token: "mso_a2a_abc", profile: { id: "in_1", label: "peer", scope: "exec", createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" } });
  }, bridge);
  assert.equal(created.token, "mso_a2a_abc");
  assert.deepEqual(created.profile, { id: "in_1", label: "peer", scope: "exec", createdAt: "2026-01-02T00:00:00.000Z" });
});

test("createA2AInboundToken refuses a blank label and a response without a token", async () => {
  await assert.rejects(
    createA2AInboundToken({ label: "   ", scope: "read" }, signal, jsonOf({ token: "x" }), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 400,
  );
  await assert.rejects(
    createA2AInboundToken({ label: "peer", scope: "read" }, signal, jsonOf({ profile: { id: "in_1" } }), bridge),
    (e: unknown) => e instanceof ApiError && e.status === 502,
  );
});

test("a2aTaskLabel and shortA2AId stay readable", () => {
  assert.equal(a2aTaskLabel("TASK_STATE_WORKING"), "working");
  assert.equal(a2aTaskLabel("TASK_STATE_INPUT_REQUIRED"), "input required");
  assert.equal(a2aTaskLabel("completed"), "completed");
  assert.equal(shortA2AId("short"), "short");
  assert.equal(shortA2AId("1234567890123456789012"), "1234567890\u2026789012");
});
