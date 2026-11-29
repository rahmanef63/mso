// Catalog domain binding, local discovery and address probe.
// Routes mirrored here:
//   GET|POST /api/v1/shell-apps/[id]/domain   app/api/v1/shell-apps/[id]/domain/route.ts
//   GET  /api/v1/managed-apps/discover       app/api/v1/managed-apps/discover/route.ts
//   POST /api/v1/managed-apps/probe          app/api/v1/managed-apps/probe/route.ts
// The domain route exports only GET and POST, so there is no unbind request here.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bindShellAppDomain, discoverLocalHosts, domainMessage, probeAppAddress,
  probeRequestForAddress, readShellAppDomain, sshTunnelRequest,
} from "../src/lib/catalog/catalog-domain-api.ts";
import {
  hostnameFromUrl, parseAppDomainRecord, parseDiscoverySnapshot, parseProbeResult,
  providerBlockReason, targetFor,
} from "../src/lib/catalog/catalog-shell-model.ts";

const signal = new AbortController().signal;

function recorder(payload: unknown) {
  const seen = { calls: [] as Array<{ url: string; method: string; body: unknown }> };
  const fetcher: typeof fetch = async (input, init) => {
    seen.calls.push({
      url: String(input), method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return Response.json(payload);
  };
  return { seen, fetcher };
}

test("domain targets, hostnames and provider capability mirrors agree with the server", () => {
  assert.deepEqual(targetFor("203.0.113.10"), { kind: "ipv4", value: "203.0.113.10" });
  assert.deepEqual(targetFor("Ingress.Example.com"), { kind: "cname", value: "ingress.example.com" });
  assert.deepEqual(targetFor("999.1.1.1"), { kind: "cname", value: "999.1.1.1" });
  assert.equal(targetFor(""), null);
  assert.equal(hostnameFromUrl("https://app.example.com/x"), "app.example.com");
  assert.equal(hostnameFromUrl("http://127.0.0.1:8080"), "");
  assert.equal(providerBlockReason("cloudflare", "A"), null);
  assert.equal(providerBlockReason("custom", "CNAME"), null);
  assert.match(providerBlockReason("dokploy", "CNAME") ?? "", /ingress/);
  assert.match(providerBlockReason("hostinger", "A") ?? "", /^$|cannot/);
});

test("domain records parse, and binding posts provider/hostname/target only", async () => {
  const record = {
    appId: "grafana", hostname: "app.example.com", phase: "ready", provider: "cloudflare",
    dnsAction: "created", routeAction: "created", updatedAt: 1_700_000_000_000,
  };
  assert.deepEqual(parseAppDomainRecord(record), record);
  assert.equal(parseAppDomainRecord(null), null);
  assert.equal(parseAppDomainRecord({ ...record, phase: "exploded" }), null);
  assert.equal(parseAppDomainRecord({ ...record, provider: "route53" }), null);

  const { fetcher, seen } = recorder(record);
  const bound = await bindShellAppDomain("grafana", {
    provider: "cloudflare", hostname: " app.example.com ", target: { kind: "ipv4", value: "203.0.113.10" },
    zoneName: "example.com",
  }, signal, fetcher);
  assert.equal(bound.phase, "ready");
  assert.equal(seen.calls[0]?.url, "/api/v1/shell-apps/grafana/domain");
  assert.equal(seen.calls[0]?.method, "POST");
  assert.deepEqual(seen.calls[0]?.body, {
    provider: "cloudflare", hostname: "app.example.com", target: { kind: "ipv4", value: "203.0.113.10" },
    zoneName: "example.com",
  });

  const unbound = await readShellAppDomain("grafana", signal, recorder(null).fetcher);
  assert.equal(unbound, null);
  assert.equal(domainMessage(409, "domain_conflict"), "That hostname is already bound to another app.");
  assert.match(domainMessage(503), /temporarily unavailable/);
});

test("discovery and probe requests match the route body shapes and reject bad payloads", async () => {
  const snapshot = {
    schemaVersion: 1, checkedAt: "2026-01-01T00:00:00.000Z", dockerAvailable: true,
    apps: [{ id: "n8n", name: "n8n", description: "Workflow runtime", ownership: "detected-local", running: true,
      source: "docker", recommendedAction: "connect", hint: "Detected container", detectedEndpoint: "http://127.0.0.1:5678" }],
  };
  const discover = recorder(snapshot);
  const found = await discoverLocalHosts(signal, discover.fetcher);
  assert.equal(found.apps[0]?.detectedEndpoint, "http://127.0.0.1:5678");
  assert.equal(discover.seen.calls[0]?.url, "/api/v1/managed-apps/discover");
  assert.equal(discover.seen.calls[0]?.method, "GET");
  assert.equal(parseDiscoverySnapshot({ ...snapshot, apps: [{}] }), null);

  const probe = { ok: true, mode: "https-url", summary: "Reachable", checks: [{ label: "HTTPS", status: "ok", detail: "200" }],
    recommendation: { embedMode: "iframe", suggestedUrl: "https://app.example.com" } };
  const probeCall = recorder(probe);
  const result = await probeAppAddress({ mode: "https-url", url: "https://app.example.com" }, signal, probeCall.fetcher);
  assert.equal(result.recommendation?.embedMode, "iframe");
  assert.equal(probeCall.seen.calls[0]?.url, "/api/v1/managed-apps/probe");
  assert.deepEqual(probeCall.seen.calls[0]?.body, { mode: "https-url", url: "https://app.example.com" });
  assert.equal(parseProbeResult({ ...probe, mode: "carrier-pigeon" }), null);
  assert.equal(parseProbeResult({ ...probe, checks: [{ label: "x", status: "meh", detail: "y" }] }), null);

  assert.deepEqual(probeRequestForAddress("https://app.example.com"), { mode: "https-url", url: "https://app.example.com" });
  assert.deepEqual(probeRequestForAddress("http://127.0.0.1:8080"), { mode: "local-existing", endpoint: "http://127.0.0.1:8080" });
  assert.equal(probeRequestForAddress("http://example.com"), null);
  assert.equal(probeRequestForAddress("https://u:p@example.com"), null);

  const ssh = sshTunnelRequest({ sshUser: " ops ", sshHost: "vps.example", remotePort: "4005" });
  assert.deepEqual(ssh, {
    mode: "ssh-tunnel", sshUser: "ops", sshHost: "vps.example", sshPort: 22, remotePort: 4005, testSsh: false,
  });
  assert.equal(sshTunnelRequest({ sshUser: "ops", sshHost: "h", remotePort: "0" }), null);
  assert.equal(sshTunnelRequest({ sshUser: "", sshHost: "h", remotePort: "4005" }), null);
});
