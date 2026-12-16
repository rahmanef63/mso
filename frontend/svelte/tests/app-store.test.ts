import { test } from "node:test";
import assert from "node:assert/strict";
import { filterCatalogCards } from "../src/lib/catalog/catalog-model.ts";
import { buildStoreApps, matchesStoreSection, registeredLaunchUrl, storeAppAction } from "../src/lib/catalog/store-app-model.ts";
import { readStoreUpdates } from "../src/lib/catalog/store-updates-api.ts";
import type { ShellAppRegistryRow } from "../src/lib/catalog/catalog-registry-api.ts";
import { createAppDeckDetail } from "../src/lib/managed-apps/appdeck-detail.ts";
import { app, job, preflightPayload, signal, updateStatusPayload } from "./managed-apps-refactor-fixtures.ts";
import { snapshot } from "./catalog-refactor-fixtures.ts";

const options = { canRegister: true, demo: false, workspaceLauncher: true };
const registered: ShellAppRegistryRow = {
  id: "grafana", title: "Host metrics", description: "CPU dashboard", origin: "https://metrics.example.com",
  url: "https://metrics.example.com/graphs", renderer: "iframe", sandbox: "allow-scripts",
  definition: { id: "grafana", title: "Host metrics", description: "CPU dashboard", url: "https://metrics.example.com/graphs", mode: "embed" },
};
const n8n = app({ id: "n8n", name: "n8n", publicDashboardUrl: null });

test("the Store joins current host state to remote catalog rows and retains host-only apps", () => {
  const apps = buildStoreApps(snapshot, [n8n, app({ id: "orca", name: "Orca" })], [registered]);
  assert.deepEqual(apps.map((row) => row.key), ["managed:n8n", "managed:hermes", "connected:grafana", "managed:orca"]);
  const metrics = apps[2]!;
  assert.equal(metrics.title, registered.title);
  assert.equal(metrics.manifest, undefined, "a manual registration does not inherit the catalog's publisher claim");
  assert.deepEqual(filterCatalogCards(apps, "dashboard CPU", "all"), [metrics]);
  assert.deepEqual(filterCatalogCards(apps, "1.4.2 automation", "all").map((row) => row.id), ["n8n"]);
  assert.deepEqual(apps.filter((row) => matchesStoreSection(row, "installed")).map((row) => row.id), ["n8n", "grafana", "orca"]);
  assert.deepEqual(buildStoreApps(null, [n8n], [registered]).map((row) => row.key), ["managed:n8n", "connected:grafana"]);
});

test("Store actions use host-backed capability and an admitted registered address", () => {
  const [workflow, remoteOnly] = buildStoreApps(snapshot, [n8n], [registered]);
  assert.deepEqual(storeAppAction(workflow!, options), { label: "Open", kind: "open" });
  assert.equal(storeAppAction(remoteOnly!, options), undefined);
  assert.equal(storeAppAction(workflow!, { ...options, demo: true }), undefined);
  const [available] = buildStoreApps(null, [app({ installed: false, state: "not-installed" })], []);
  assert.deepEqual(storeAppAction(available!, options), { label: "Install", kind: "manage" });
  assert.deepEqual(storeAppAction(workflow!, {
    ...options, update: { ...updateStatusPayload, capabilities: { check: true, apply: false, uninstall: false } },
  }), { label: "Open", kind: "open" });
  assert.deepEqual(storeAppAction(workflow!, { ...options, update: updateStatusPayload }), { label: "Update", kind: "manage" });
  assert.equal(registeredLaunchUrl(registered), registered.url);
  assert.equal(registeredLaunchUrl({ ...registered, blocked: true }), null);
  assert.equal(registeredLaunchUrl({ ...registered, url: "https://other.example.com" }), null);
  assert.equal(registeredLaunchUrl({ ...registered, origin: "http://metrics.example.com", url: "http://metrics.example.com" }), null);
  assert.equal(registeredLaunchUrl({ ...registered, url: "https://username:secret@metrics.example.com" }), null);
  assert.equal(registeredLaunchUrl({ ...registered, url: undefined }), null);
});

test("updates load the GET cache and probe with an explicit POST only where supported", async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const id = String(input).split("/")[4];
    calls.push(`${id} ${init?.method}`);
    if (id === "bad") return Response.json({ error: "private detail" }, { status: 503 });
    const status = { ...updateStatusPayload, capabilities: { check: id !== "fixed", apply: true, uninstall: true } };
    if (init?.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)), { action: "check" });
      return Response.json({ status });
    }
    return Response.json(status);
  };
  const cached = await readStoreUpdates(["hermes", "fixed", "bad"], false, signal, fetcher);
  assert.equal(cached.get("hermes")?.status?.updateAvailable, true);
  assert.match(cached.get("bad")?.error ?? "", /unavailable/);
  assert.ok(calls.every((call) => call.endsWith("GET")));
  calls.length = 0;
  await readStoreUpdates(["hermes", "fixed", "bad"], true, signal, fetcher);
  assert.deepEqual(calls.filter((call) => call.endsWith("POST")), ["hermes POST"]);
});

test("install requires successful preflight and tracks the exact queued job to completion", async () => {
  const calls: string[] = [];
  let ready = false;
  let validJob = false;
  const started = { ...job, kind: "install", status: "queued" };
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method} ${url}`);
    if (url.endsWith("/preflight")) return Response.json({ ...preflightPayload, installed: false, ready });
    if (url.endsWith("/install")) return Response.json({ job: started }, { status: 202 });
    if (url.endsWith(`/jobs/${started.id}`)) return Response.json({ job: {
      ...started, status: "succeeded", applicationId: validJob ? "hermes" : "n8n",
    } });
    if (url.endsWith("/jobs")) return Response.json({ jobs: [] });
    if (url.endsWith("/logs")) return Response.json({ available: true, entries: [] });
    throw new Error("Unexpected API");
  };
  const controller = createAppDeckDetail("hermes", () => {}, { fetcher });
  await controller.install();
  await controller.loadPreflight();
  await controller.install();
  assert.ok(calls.every((call) => call.startsWith("GET")));
  ready = true;
  await controller.loadPreflight();
  await controller.install();
  assert.equal(controller.state.trackedJob?.status, "queued");
  assert.equal(controller.state.revision, 0);
  await controller.refreshJob();
  assert.match(controller.state.trackingError ?? "", /response is invalid/);
  assert.equal(controller.state.revision, 0);
  validJob = true;
  await controller.refreshJob();
  assert.equal(controller.state.trackedJob?.status, "succeeded");
  assert.equal(controller.state.revision, 1);
  controller.dispose();
});
