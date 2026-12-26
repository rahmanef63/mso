import assert from "node:assert/strict";
import test from "node:test";
import { createInfraWorkspaceController, type InfraWorkspaceState } from "../src/lib/infra/infra-workspace-controller.ts";

const providers = "/api/v1/infra/providers";
const projects = "/api/v1/infra/dokploy/projects";
const zones = "/api/v1/infra/cloudflare/zones";
const project = { projectId: "demo-project", name: "Demo project" };
const zone = { id: "demo-zone", name: "demo.example.test" };

function workspace() {
  const states: InfraWorkspaceState[] = [];
  const calls: string[] = [];
  const handlers = new Map<string, () => Response | Promise<Response>>([
    [providers, () => Response.json({ providers: [{ id: "dokploy", configured: true }, { id: "cloudflare", configured: true }] })],
    [projects, () => Response.json({ projects: [project] })],
    [zones, () => Response.json({ zones: [zone] })],
    [providers + "/doctor", () => Response.json({ results: [] })],
  ]);
  const controller = createInfraWorkspaceController((state) => states.push(state), async (input) => {
    const path = String(input);
    calls.push(path);
    const handler = handlers.get(path);
    assert.ok(handler, path);
    return handler();
  });
  function ready() {
    const state = states.at(-1);
    assert.ok(state?.kind === "ready");
    return state;
  }
  return { controller, calls, handlers, states, ready };
}

for (const failed of [projects, zones]) {
  test("a failed read clears its old data and preserves the other inventory: " + failed, async () => {
    const { controller, handlers, ready } = workspace();
    await controller.refresh();
    const original = handlers.get(failed)!;
    handlers.set(failed, () => Response.json({ error: "unavailable" }, { status: 503 }));
    await controller.refresh();
    await controller.runDoctor(null);
    assert.deepEqual(ready().projects, failed === projects ? [] : [project]);
    assert.deepEqual(ready().zones, failed === zones ? [] : [zone]);
    assert.deepEqual(ready().inventoryErrors, failed === projects
      ? { dokploy: "Dokploy projects could not be listed." }
      : { cloudflare: "Cloudflare zones could not be listed." });
    handlers.set(failed, original);
    await controller.refresh();
    assert.deepEqual(ready().inventoryErrors, {});
    assert.deepEqual(ready().projects, [project]);
    assert.deepEqual(ready().zones, [zone]);
    controller.dispose();
  });
}

test("removing one provider clears its inventory and skips its requests", async () => {
  const { controller, handlers, ready, calls } = workspace();
  await controller.refresh();
  handlers.set(providers, () => Response.json({ providers: [{ id: "cloudflare", configured: true }] }));
  calls.length = 0;
  await controller.refresh();
  assert.deepEqual(calls, [providers, zones]);
  assert.deepEqual(ready().projects, []);
  assert.deepEqual(ready().zones, [zone]);
  assert.equal(ready().inventoryError, null);
  controller.dispose();
});

test("late rows from a superseded read cannot resurface during diagnostics", async () => {
  const { controller, handlers, ready } = workspace();
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<Response>();
  handlers.set(projects, () => { started.resolve(); return pending.promise; });
  const first = controller.refresh();
  await started.promise;
  handlers.set(projects, () => Response.json({ projects: [] }));
  await controller.refresh();
  pending.resolve(Response.json({ projects: [project] }));
  await first;
  await controller.runDoctor(null);
  assert.deepEqual(ready().projects, []);
  assert.deepEqual(ready().zones, [zone]);
  assert.equal(ready().inventoryError, null);
  controller.dispose();
});

for (const status of [401, 403]) {
  test("a late diagnostic cannot restore inventory after authorization loss " + status, async () => {
    const { controller, states, handlers } = workspace();
    await controller.refresh();
    const pending = Promise.withResolvers<Response>();
    handlers.set(providers + "/doctor", () => pending.promise);
    const previous = controller.runDoctor(null);
    handlers.set(zones, () => Response.json({ error: "access denied" }, { status }));
    await controller.refresh();
    pending.resolve(Response.json({ results: [] }));
    await previous;
    const view = states.at(-1);
    assert.ok(view?.kind === "error");
    assert.equal(Boolean(view.forbidden), status === 403);
    assert.match(view.message, status === 403 ? /Owner role/ : /session is unavailable/);
    controller.dispose();
  });
}

test("a superseded diagnostic cannot clear a newer diagnostic's busy state", async () => {
  const { controller, handlers, states, ready } = workspace();
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  await controller.refresh();
  handlers.set(providers + "/doctor", () => first.promise);
  const previous = controller.runDoctor(null);
  await controller.refresh();
  handlers.set(providers + "/doctor", () => second.promise);
  const current = controller.runDoctor(null);
  const count = states.length;
  first.resolve(Response.json({ results: [] }));
  await previous;
  assert.equal(states.length, count);
  assert.equal(ready().doctorBusy, true);
  second.resolve(Response.json({ results: [] }));
  await current;
  assert.equal(ready().doctorBusy, false);
  controller.dispose();
});

for (const status of [401, 403]) {
  test("an active diagnostic clears protected inventory on " + status, async () => {
    const { controller, states, handlers, calls, ready } = workspace();
    await controller.refresh();
    assert.deepEqual(ready().projects, [project]);
    handlers.set(providers + "/doctor", () => Response.json({ error: "denied" }, { status }));
    assert.deepEqual(await controller.runDoctor(null), []);
    const rejected = states.at(-1);
    assert.ok(rejected?.kind === "error");
    assert.equal(Boolean(rejected.forbidden), status === 403);
    assert.match(rejected.message, status === 403 ? /Owner role/ : /session is unavailable/);
    assert.ok(!("projects" in rejected || "zones" in rejected || "providers" in rejected));
    const count = calls.length;
    await controller.runDoctor("dokploy");
    assert.equal(calls.length, count);
    assert.equal(states.at(-1), rejected);
    await controller.refresh();
    assert.deepEqual(ready().zones, [zone]);
    assert.equal(ready().doctorBusy, false);
    controller.dispose();
  });
}

test("an unavailable diagnostic preserves valid inventory", async () => {
  const { controller, handlers, ready } = workspace();
  await controller.refresh();
  handlers.set(providers + "/doctor", () => Response.json({}, { status: 503 }));
  await controller.runDoctor("dokploy");
  assert.deepEqual(ready().projects, [project]);
  assert.deepEqual(ready().zones, [zone]);
  assert.equal(ready().doctorBusy, false);
  assert.equal(ready().doctor[0]?.ok, false);
  controller.dispose();
});
