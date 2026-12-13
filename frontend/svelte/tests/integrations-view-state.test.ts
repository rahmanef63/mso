import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canNavBack, canNavForward, clearIntegrationsWinState, createNavHistory, currentNavRoute,
  loadIntegrationsWinState, navBack, navForward, pushNavRoute, resetNavOnOwnerSwitch,
  saveIntegrationsWinState, validateWorkspaceId, type IntegrationsWindowState,
} from "../src/lib/integrations/integrations-view-state.ts";
import { createIntegrationUser } from "../src/lib/integrations/integrations-setup-api.ts";
import { ApiError } from "../src/lib/host-api.ts";

const APPS = { kind: "section", section: "apps" } as const;
const SIGNAL = new AbortController().signal;

function jsonFetcher(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status, headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

describe("navigation history", () => {
  it("starts on apps with no back or forward entry", () => {
    const history = createNavHistory();
    assert.deepEqual(currentNavRoute(history), APPS);
    assert.equal(canNavBack(history), false);
    assert.equal(canNavForward(history), false);
  });

  it("deduplicates identical consecutive routes", () => {
    const history = createNavHistory();
    assert.equal(pushNavRoute(history, { kind: "section", section: "apps" }), history);
    const pushed = pushNavRoute(history, { kind: "section", section: "connected" });
    assert.equal(pushNavRoute(pushed, { kind: "section", section: "connected" }), pushed);
    assert.equal(pushed.entries.length, 2);
    assert.equal(pushed.index, 1);
  });

  it("walks back and forward across pushed routes", () => {
    const pushed = pushNavRoute(
      pushNavRoute(createNavHistory(), { kind: "section", section: "connected" }),
      { kind: "provider", providerId: "stripe" },
    );
    assert.deepEqual(currentNavRoute(pushed), { kind: "provider", providerId: "stripe" });
    const back = navBack(pushed);
    assert.deepEqual(currentNavRoute(back), { kind: "section", section: "connected" });
    assert.equal(canNavForward(back), true);
    assert.equal(navForward(back).index, pushed.index);
    assert.equal(navBack(createNavHistory()).index, 0, "back at the first entry is a no-op");
    assert.equal(navForward(pushed).index, pushed.index, "forward at the last entry is a no-op");
  });

  it("truncates forward entries when pushing from mid-history", () => {
    const walked = pushNavRoute(
      pushNavRoute(createNavHistory(), { kind: "section", section: "transfer" }),
      { kind: "section", section: "snapshots" },
    );
    const branch = pushNavRoute(navBack(walked), { kind: "provider", providerId: "github" });
    assert.deepEqual(branch.entries, [
      APPS,
      { kind: "section", section: "transfer" },
      { kind: "provider", providerId: "github" },
    ]);
    assert.equal(canNavForward(branch), false);
  });

  it("caps the stack at 30 entries while keeping the newest routes", () => {
    let history = createNavHistory();
    for (let index = 0; index < 35; index += 1) {
      history = pushNavRoute(history, { kind: "provider", providerId: `provider-${index}` });
    }
    assert.equal(history.entries.length, 30);
    assert.equal(history.index, 29);
    assert.deepEqual(history.entries[0], { kind: "provider", providerId: "provider-5" });
    assert.deepEqual(currentNavRoute(history), { kind: "provider", providerId: "provider-34" });
  });
});

describe("resetNavOnOwnerSwitch", () => {
  it("closes an open provider route and clears back history", () => {
    const open = pushNavRoute(
      pushNavRoute(createNavHistory(), { kind: "section", section: "connected" }),
      { kind: "provider", providerId: "stripe" },
    );
    const reset = resetNavOnOwnerSwitch(open);
    assert.deepEqual(currentNavRoute(reset), APPS);
    assert.equal(reset.entries.length, 1);
    assert.equal(canNavBack(reset), false);
  });

  it("closes the composio session back to apps", () => {
    const reset = resetNavOnOwnerSwitch(createNavHistory({ kind: "section", section: "composio" }));
    assert.deepEqual(currentNavRoute(reset), APPS);
    assert.equal(canNavBack(reset), false);
  });

  it("keeps the snapshots section while dropping back history", () => {
    const walked = pushNavRoute(createNavHistory(), { kind: "section", section: "snapshots" });
    const reset = resetNavOnOwnerSwitch(walked);
    assert.deepEqual(currentNavRoute(reset), { kind: "section", section: "snapshots" });
    assert.equal(canNavBack(reset), false);
    assert.equal(canNavForward(reset), false);
  });
});

describe("exact-window persistence", () => {
  const STATE: IntegrationsWindowState = {
    route: { kind: "provider", providerId: "stripe" }, category: "payments", userFilter: "alice",
  };

  it("round-trips one window and stays isolated from another", () => {
    saveIntegrationsWinState("win-a", STATE);
    assert.deepEqual(loadIntegrationsWinState("win-a"), STATE);
    assert.deepEqual(loadIntegrationsWinState("win-b"), {
      route: APPS, category: "all", userFilter: null,
    });
  });

  it("clears a window back to defaults", () => {
    saveIntegrationsWinState("win-a", STATE);
    clearIntegrationsWinState("win-a");
    assert.deepEqual(loadIntegrationsWinState("win-a"), {
      route: APPS, category: "all", userFilter: null,
    });
  });
});

describe("validateWorkspaceId", () => {
  it("accepts ids the backend accepts", () => {
    for (const id of ["team-ops", "alice_2", "ops.1"]) {
      assert.equal(validateWorkspaceId(id, []), null, id);
    }
  });

  it("rejects empty, malformed, reserved and duplicate ids", () => {
    for (const id of ["", "   ", "-bad", "has space", "a".repeat(65), "__proto__"]) {
      assert.notEqual(validateWorkspaceId(id, []), null, JSON.stringify(id));
    }
    assert.match(String(validateWorkspaceId("alice", ["alice"])), /already exists/);
    assert.equal(validateWorkspaceId("alice", ["bob"]), null);
  });
});

describe("createIntegrationUser", () => {
  it("rejects an invalid id before any request", async () => {
    const { calls, fetcher } = jsonFetcher({ ok: true });
    await assert.rejects(
      createIntegrationUser({ user: "-bad" }, SIGNAL, fetcher),
      (error: unknown) => error instanceof ApiError && error.status === 400,
    );
    assert.equal(calls.length, 0, "validation must fail before the network call");
  });

  it("posts the confirmed user.create payload", async () => {
    const { calls, fetcher } = jsonFetcher({ ok: true, user: "team-ops" });
    const result = await createIntegrationUser({ user: "team-ops", label: "Team Ops" }, SIGNAL, fetcher);
    assert.deepEqual(result, { user: "team-ops" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/v1/integrations");
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
      mode: "manage", action: "user.create", confirm: true, user: "team-ops", label: "Team Ops",
    });
  });

  it("propagates a 409 conflict as an ApiError", async () => {
    const { fetcher } = jsonFetcher({ error: "conflict" }, 409);
    await assert.rejects(
      createIntegrationUser({ user: "team-ops", label: "Team Ops" }, SIGNAL, fetcher),
      (error: unknown) => error instanceof ApiError && error.status === 409,
    );
  });
});
