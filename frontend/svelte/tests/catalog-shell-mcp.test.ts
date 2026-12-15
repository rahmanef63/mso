// Catalog shell write path + MCP installer transport. Every assertion here is a
// request/validation fact read from the server route it mirrors:
//   POST /api/v1/shell-apps                     lib/surfaces/shell-apps.ts
//   GET|POST /api/v1/shell-apps/[id]/domain     lib/surfaces/app-domain-provision.ts
//   GET /api/v1/managed-apps/discover          lib/managed-apps/local-discovery.ts
//   POST /api/v1/managed-apps/probe            lib/managed-apps/remote-probe.ts
//   POST /api/v1/project-mcp                   lib/mcp/project-mcp-service.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  connectShellApp, importShellAppManifest, isPlainAppUrl, isValidAppId, mutationMessage,
  slugifyAppId, uninstallShellApp, updateShellApp, validateShellAppDraft,
} from "../src/lib/catalog/catalog-shell-api.ts";
import {
  createShellRegistryController, readShellAppRegistry,
} from "../src/lib/catalog/catalog-registry-api.ts";
import {
  MANIFEST_MAX_BYTES, parseConnectedAppManifest, type ConnectedAppManifest,
} from "../src/lib/catalog/catalog-shell-model.ts";

const signal = new AbortController().signal;

type Recorder = { calls: Array<{ url: string; method: string; body: unknown }> };

function recorder(payload: unknown, status = 200): { fetcher: typeof fetch; seen: Recorder } {
  const seen: Recorder = { calls: [] };
  const fetcher: typeof fetch = async (input, init) => {
    seen.calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return Response.json(payload, { status });
  };
  return { fetcher, seen };
}

const manifest: ConnectedAppManifest = {
  schema: "urn:mso:connected-app:v1", schemaVersion: 1, id: "grafana", version: "1.4.0",
  title: "Grafana", description: "Dashboards", publisher: "Grafana Labs", presentation: "embed",
};

const draft = {
  id: "grafana", title: " Grafana ", description: " Dashboards ",
  url: "https://grafana.example.com/dash", mode: "embed" as const,
};

test("draft validation mirrors the server admission rules before any write", () => {
  assert.equal(validateShellAppDraft(draft), null);
  assert.match(validateShellAppDraft({ ...draft, id: "Grafana" }) ?? "", /lowercase letters/);
  assert.match(validateShellAppDraft({ ...draft, title: "   " }) ?? "", /app title/);
  assert.match(validateShellAppDraft({ ...draft, description: "x".repeat(241) }) ?? "", /240/);
  assert.match(validateShellAppDraft({ ...draft, url: "https://user:pass@x.example" }) ?? "", /credentials/);
  assert.match(validateShellAppDraft({ ...draft, url: "https://x.example/?q=1" }) ?? "", /credentials/);
  assert.match(validateShellAppDraft({ ...draft, url: "ftp://x.example" }) ?? "", /credentials/);
  for (const bad of ["", "  ", "https://x.example/#frag", "javascript:alert(1)"]) assert.equal(isPlainAppUrl(bad), false);
  assert.equal(isPlainAppUrl("http://127.0.0.1:8080"), true);
  assert.equal(isValidAppId("a"), true);
  assert.equal(isValidAppId("-a"), false);
  assert.equal(isValidAppId("a".repeat(65)), false);
  assert.equal(slugifyAppId("My Analytics 2!"), "my-analytics-2");
});

test("connect sends action=add with schemaVersion 1, revision and confirm", async () => {
  const { fetcher, seen } = recorder({ id: "grafana", revision: "rev-2" });
  const result = await connectShellApp(draft, "rev-1", signal, fetcher);
  assert.deepEqual(result, { id: "grafana", revision: "rev-2" });
  const [call] = seen.calls;
  assert.equal(call?.url, "/api/v1/shell-apps");
  assert.equal(call?.method, "POST");
  assert.deepEqual(call?.body, {
    schemaVersion: 1, action: "add", expectedRevision: "rev-1", confirm: true,
    app: {
      id: "grafana", title: "Grafana", description: "Dashboards",
      url: "https://grafana.example.com/dash", mode: "embed",
    },
  });
});

test("connect refuses an invalid draft without making a request", async () => {
  const { fetcher, seen } = recorder({ id: "x" });
  await assert.rejects(connectShellApp({ ...draft, url: "https://u:p@x.example" }, "rev", signal, fetcher), /credentials/);
  assert.equal(seen.calls.length, 0);
});

test("import sends the reviewed manifest with a binding and never an app", async () => {
  const { fetcher, seen } = recorder({ id: "grafana", revision: "rev-2" });
  await importShellAppManifest(manifest, { id: "grafana", url: "https://grafana.example.com", mode: "embed" }, "rev-1", signal, fetcher);
  const body = seen.calls[0]?.body as Record<string, unknown>;
  assert.equal(body.action, "import");
  assert.equal(body.confirm, true);
  assert.equal(body.expectedRevision, "rev-1");
  assert.equal("app" in body, false);
  assert.deepEqual(body.manifest, manifest);
  assert.deepEqual(body.binding, { id: "grafana", url: "https://grafana.example.com/", mode: "embed" });
  await assert.rejects(importShellAppManifest(manifest, { id: "Bad ID", url: "https://x.example", mode: "tab" }, "rev", signal, fetcher), /lowercase/);
});

test("update and uninstall use the update and remove actions the route accepts", async () => {
  const update = recorder({ id: "grafana", revision: "rev-3" });
  await updateShellApp(draft, "rev-2", signal, update.fetcher);
  const updateBody = update.seen.calls[0]?.body as Record<string, unknown>;
  assert.equal(updateBody.action, "update");
  assert.equal(updateBody.expectedRevision, "rev-2");

  const remove = recorder({ id: "grafana", revision: "rev-4" });
  await uninstallShellApp("grafana", "rev-3", signal, remove.fetcher);
  assert.deepEqual(remove.seen.calls[0]?.body, {
    schemaVersion: 1, action: "remove", expectedRevision: "rev-3", confirm: true, id: "grafana",
  });
  await assert.rejects(uninstallShellApp("Bad ID", "rev", signal, remove.fetcher), /invalid/);
});

test("route error codes map to operator sentences and never leak upstream text", async () => {
  const failing = recorder({ error: "app_id_exists" }, 409);
  await assert.rejects(connectShellApp(draft, "rev", signal, failing.fetcher),
    (error: unknown) => error instanceof Error && /already registered/.test(error.message) && !/app_id_exists/.test(error.message));
  const managed = recorder({ error: "surface_registry_managed_by_environment" }, 409);
  await assert.rejects(connectShellApp(draft, "rev", signal, managed.fetcher), /managed by deployment configuration/);
  const html: typeof fetch = async () => new Response("<html>nope</html>", { headers: { "content-type": "text/html" } });
  await assert.rejects(connectShellApp(draft, "rev", signal, html), /API is unavailable/);
  assert.match(mutationMessage(429), /Too many requests/);
  assert.match(mutationMessage(403), /Owner role/);
});

test("manifest parsing enforces the 8 KiB limit, exact keys and a semver", () => {
  assert.deepEqual(parseConnectedAppManifest(JSON.stringify(manifest)), manifest);
  assert.equal(MANIFEST_MAX_BYTES, 8192);
  const oversized = JSON.stringify({ ...manifest, description: "x".repeat(9000) });
  assert.throws(() => parseConnectedAppManifest(oversized), /8 KiB/);
  assert.throws(() => parseConnectedAppManifest("{}"), /missing or unsupported/);
  assert.throws(() => parseConnectedAppManifest(JSON.stringify({ ...manifest, version: "1.0" })), /semantic version/);
  assert.throws(() => parseConnectedAppManifest(JSON.stringify({ ...manifest, id: "Bad" })), /lowercase/);
  assert.throws(() => parseConnectedAppManifest(JSON.stringify({ ...manifest, title: "<script>" })), /plain text/);
  assert.throws(() => parseConnectedAppManifest(JSON.stringify({ ...manifest, presentation: "pip" })), /embed or tab/);
});

test("registry read validates the snapshot shape and rejects a drifted payload", async () => {
  const payload = {
    schemaVersion: 1, revision: "rev-1", configurable: true,
    apps: [{
      id: "grafana", title: "Grafana", description: "Dashboards", origin: "https://grafana.example.com",
      url: "https://grafana.example.com/dash", renderer: "iframe", sandbox: "allow-scripts",
      definition: { id: "grafana", title: "Grafana", description: "Dashboards", url: "https://grafana.example.com/dash", mode: "embed" },
      manifest,
    }],
  };
  const { fetcher, seen } = recorder(payload);
  const registry = await readShellAppRegistry(signal, fetcher);
  assert.equal(seen.calls[0]?.method, "GET");
  assert.equal(seen.calls[0]?.url, "/api/v1/shell-apps");
  assert.equal(registry.apps[0]?.manifest?.id, "grafana");
  assert.equal(registry.configurable, true);

  for (const bad of [null, {}, { schemaVersion: 2, revision: "r", configurable: true, apps: [] },
    { schemaVersion: 1, revision: "r", configurable: true, apps: [{ id: "x" }] }]) {
    await assert.rejects(readShellAppRegistry(signal, recorder(bad).fetcher), /registry response is invalid/);
  }
});

test("registry controller keeps the snapshot and reports a conflict without claiming the write", async () => {
  const states: Array<Record<string, unknown>> = [];
  let revision = "rev-1";
  const installed = new Set<string>();
  const fetcher: typeof fetch = async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { expectedRevision: string; action: string; id?: string };
      if (body.expectedRevision !== revision) return Response.json({ error: "surface_registry_changed_reload" }, { status: 409 });
      revision = `rev-${Number(revision.slice(4)) + 1}`;
      if (body.action === "remove") installed.delete(body.id ?? "grafana");
      else installed.add("grafana");
      return Response.json({ id: body.id ?? "grafana", revision });
    }
    assert.equal(path, "/api/v1/shell-apps");
    return Response.json({
      schemaVersion: 1, revision, configurable: true,
      apps: [...installed].map((id) => ({
        id: "grafana", title: "Grafana", description: "", origin: "https://grafana.example.com",
        renderer: "iframe", sandbox: "allow-scripts",
        definition: { id, title: "Grafana", description: "", url: "https://grafana.example.com/", mode: "embed" },
      })),
    });
  };
  const controller = createShellRegistryController((state) => states.push(state as unknown as Record<string, unknown>), fetcher);
  await controller.refresh();
  const loaded = states.at(-1) as { kind: string; registry?: { apps: unknown[] } };
  assert.equal(loaded.kind, "ready");
  assert.equal(loaded.registry?.apps.length, 0);

  assert.equal(await controller.connect(draft), true);
  revision = "rev-3";
  assert.equal(await controller.connect(draft), false, "a conflict must not open domain setup");
  assert.equal(states.at(-1)?.notice, null);
  assert.ok(states.at(-1)?.error);
  assert.equal(controller.registry?.revision, revision);
  assert.equal(await controller.connect(draft), true);
  const afterConnect = states.at(-1) as { kind: string; registry?: { apps: Array<{ id: string }> }; notice?: string | null };
  assert.equal(afterConnect.registry?.apps[0]?.id, "grafana");
  assert.match(afterConnect.notice ?? "", /Connected grafana/);

  await controller.uninstall("grafana");
  const afterRemove = states.at(-1) as { registry?: { apps: unknown[] } };
  assert.equal(afterRemove.registry?.apps.length, 0);
  controller.dispose();
  const count = states.length;
  await controller.refresh();
  assert.equal(states.length, count);
});
