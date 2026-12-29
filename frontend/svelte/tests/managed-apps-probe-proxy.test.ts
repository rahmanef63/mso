// Remote/SSH probe and embedded proxied-view parity for the AppDeck surface.
// Payload shapes asserted against app/api/v1/managed-apps/probe/route.ts and the
// session route in app/api/v1/managed-apps/[id]/session/handler.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_BRANDS } from "../src/lib/managed-apps/appdeck-catalog.ts";
import { buildProbeRequest, initialProbeDraft, parseProbeResult } from "../src/lib/managed-apps/appdeck-probe.ts";
import { parseProxyFrame, proxyFrameUrl, requestProxyFrame } from "../src/lib/managed-apps/appdeck-proxy.ts";
import { signal } from "./managed-apps-refactor-fixtures.ts";

const TICKET = "a".repeat(32);

test("probe draft builds exactly the ssh-tunnel body the route parses", () => {
  const draft = { ...initialProbeDraft(), sshUser: " ubuntu ", sshHost: "192.168.1.50", remotePort: "5678", identityFile: " ~/.ssh/id_ed25519 " };
  const built = buildProbeRequest(draft);
  assert.equal(built.ok, true);
  assert.deepEqual(built.ok && built.request, {
    mode: "ssh-tunnel", sshUser: "ubuntu", sshHost: "192.168.1.50", sshPort: 22, remotePort: 5678,
    localPort: 15678, identityFile: "~/.ssh/id_ed25519", testSsh: true,
  });
  const bare = buildProbeRequest({ ...initialProbeDraft(), sshUser: "u", sshHost: "h", remotePort: "80", testSsh: false });
  assert.deepEqual(bare.ok && bare.request, {
    mode: "ssh-tunnel", sshUser: "u", sshHost: "h", sshPort: 22, remotePort: 80, localPort: 15678, testSsh: false,
  });
});

test("probe draft refuses what the route would 400 on, with an operator reason", () => {
  const base = { ...initialProbeDraft(), sshUser: "u", sshHost: "h", remotePort: "80" };
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ sshUser: "" }, /user and host are both required/],
    [{ sshHost: "   " }, /user and host are both required/],
    [{ sshUser: "bad user" }, /letters, digits/],
    [{ sshHost: "-leading" }, /hostname or address/],
    [{ remotePort: "" }, /Ports must be numbers/],
    [{ remotePort: "0" }, /Ports must be numbers/],
    [{ remotePort: "70000" }, /Ports must be numbers/],
    [{ localPort: "80" }, /Ports must be numbers/],
    [{ localPort: "1.5" }, /Ports must be numbers/],
  ];
  for (const [patch, pattern] of cases) {
    const built = buildProbeRequest({ ...base, ...patch } as ReturnType<typeof initialProbeDraft>);
    assert.equal(built.ok, false, JSON.stringify(patch));
    assert.match(built.ok ? "" : built.error, pattern);
  }
  const https = buildProbeRequest({ ...initialProbeDraft(), mode: "https-url", url: " http://n8n.example.com " });
  assert.equal(https.ok, false);
  assert.match(https.ok ? "" : https.error, /plain HTTPS URL/);
  const good = buildProbeRequest({ ...initialProbeDraft(), mode: "https-url", url: " https://n8n.example.com " });
  assert.deepEqual(good.ok && good.request, { mode: "https-url", url: "https://n8n.example.com" });
});

test("probe parser keeps typed checks and the tunnel recommendation", () => {
  const parsed = parseProbeResult({
    ok: false, mode: "ssh-tunnel", summary: "Fix the highlighted SSH items.",
    checks: [
      { label: "Local SSH client", status: "ok", detail: "OpenSSH client is available." },
      { label: "SSH login test", status: "error", detail: "Permission denied." },
    ],
    recommendation: { embedMode: "remote", suggestedUrl: "http://127.0.0.1:15678", tunnelCommand: "ssh -N -L 127.0.0.1:15678:127.0.0.1:5678 -p 22 u@h" },
  });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.mode, "ssh-tunnel");
  assert.equal(parsed.checks.length, 2);
  assert.equal(parsed.checks[1]!.status, "error");
  assert.equal(parsed.recommendation?.embedMode, "remote");
  assert.match(String(parsed.recommendation?.tunnelCommand), /^ssh -N -L/);
  assert.equal(parseProbeResult({ ok: true, mode: "https-url", summary: "Fine", checks: [] }).recommendation, null);
});

test("probe parser refuses foreign shapes instead of rendering them", () => {
  const good = { ok: true, mode: "https-url", summary: "Fine", checks: [] };
  for (const bad of [
    null, [], {}, { ...good, ok: "true" }, { ...good, mode: "ftp" }, { ...good, summary: 1 },
    { ...good, checks: [{ label: "", status: "ok", detail: "" }] },
    { ...good, checks: [{ label: "x", status: "fatal", detail: "" }] },
    { ...good, checks: [{ label: "x", status: "ok" }] },
    { ...good, checks: [{ label: "x", status: "ok", detail: "" }], recommendation: "yes" },
  ]) {
    assert.throws(() => parseProbeResult(bad), /probe response is invalid/);
  }
});

test("proxy frame URL is the app host root with the ticket in the fragment", () => {
  assert.equal(
    proxyFrameUrl("https://hermes.mso.example.com", TICKET),
    `https://hermes.mso.example.com/?__mso_app_launch=1#app_ticket=${TICKET}`,
  );
  assert.equal(proxyFrameUrl("https://hermes.mso.example.com:8443", TICKET), `https://hermes.mso.example.com:8443/?__mso_app_launch=1#app_ticket=${TICKET}`);
  assert.equal(proxyFrameUrl("https://hermes.mso.example.com/", TICKET), `https://hermes.mso.example.com/?__mso_app_launch=1#app_ticket=${TICKET}`);
  for (const [origin, ticket] of [
    ["http://hermes.mso.example.com", TICKET],
    ["https://u:p@hermes.mso.example.com", TICKET],
    ["https://hermes.mso.example.com/path", TICKET],
    ["https://hermes.mso.example.com/?x=1", TICKET],
    ["javascript:alert(1)", TICKET],
    ["not a url", TICKET],
    ["https://hermes.mso.example.com", "short"],
    ["https://hermes.mso.example.com", `${TICKET} bad`],
    [null, TICKET],
    ["https://hermes.mso.example.com", undefined],
  ] as [unknown, unknown][]) {
    assert.equal(proxyFrameUrl(origin, ticket), null, String(origin));
  }
  // The cockpit origin itself is the same-origin hole the split host removes.
  assert.equal(proxyFrameUrl("https://mso.example.com", TICKET, "https://mso.example.com"), null);
  assert.notEqual(proxyFrameUrl("https://hermes.mso.example.com", TICKET, "https://mso.example.com"), null);
});

test("only Orca and T3 may frame a pairing document, and only their own canonical one", () => {
  const pairing = "https://orca.mso.example.com/web-index.html#pairing=abc123";
  const framed = new URL(proxyFrameUrl("https://orca.mso.example.com", TICKET, undefined, "orca", pairing)!);
  assert.equal(framed.origin, "https://orca.mso.example.com");
  assert.equal(framed.pathname, "/web-index.html");
  assert.equal(framed.search, "?__mso_app_launch=1");
  // The pairing token survives; the ticket joins it in the same fragment.
  assert.equal(framed.hash, `#pairing=abc123&app_ticket=${TICKET}`);

  const t3 = proxyFrameUrl("https://t3.mso.example.com", TICKET, undefined, "t3", "https://t3.mso.example.com/pair#token=xyz");
  assert.equal(new URL(t3!).hash, `#token=xyz&app_ticket=${TICKET}`);

  const cases: [string, string | undefined, unknown][] = [
    // A non-pairing app may not redirect its own frame.
    ["hermes.mso.example.com", "hermes", "https://hermes.mso.example.com/web-index.html#pairing=abc"],
    ["t3.mso.example.com", "t3", "https://demo@t3.mso.example.com/pair#token=test"],
    // Another origin, another path, a query, an empty token, or no app id.
    ["orca.mso.example.com", "orca", "https://evil.example.com/web-index.html#pairing=abc"],
    ["orca.mso.example.com", "orca", "https://orca.mso.example.com/web-index.html?x=1#pairing=abc"],
    ["orca.mso.example.com", "orca", "https://orca.mso.example.com/web-index.html#pairing="],
    ["orca.mso.example.com", "orca", "https://orca.mso.example.com/web-index.html#app_ticket=x"],
    ["orca.mso.example.com", "orca", "https://orca.mso.example.com/pair#token=abc"],
    ["t3.mso.example.com", "t3", "https://t3.mso.example.com/web-index.html#pairing=abc"],
    ["t3.mso.example.com", undefined, "https://t3.mso.example.com/pair#token=abc"],
    ["t3.mso.example.com", "t3", 42],
  ];
  for (const [host, id, client] of cases) {
    assert.equal(proxyFrameUrl(`https://${host}`, TICKET, undefined, id, client), null, String(client));
  }
});

test("proxy frame parser refuses an origin the route would never have issued", () => {
  assert.deepEqual(parseProxyFrame({ origin: "https://orca.mso.example.com", ticket: TICKET }), {
    origin: "https://orca.mso.example.com", url: `https://orca.mso.example.com/?__mso_app_launch=1#app_ticket=${TICKET}`,
  });
  for (const bad of [
    null, {}, { origin: "https://orca.mso.example.com" }, { ticket: TICKET },
    { origin: "http://orca.mso.example.com", ticket: TICKET },
    { origin: "https://orca.mso.example.com", ticket: TICKET, webClientUrl: "https://evil.example.com/" },
  ]) {
    assert.throws(() => parseProxyFrame(bad), /authorization response is invalid/);
  }
  assert.throws(() => parseProxyFrame({ origin: "https://mso.example.com", ticket: TICKET }, "https://mso.example.com"),
    /authorization response is invalid/);
});

test("requestProxyFrame fetches the session route and maps refusal statuses", async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const ok: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), init });
    return Response.json({ origin: "https://t3.mso.example.com", ticket: TICKET, webClientUrl: "https://t3.mso.example.com/pair#token=xyz" });
  };
  const frame = await requestProxyFrame("t3", signal, ok);
  assert.equal(seen[0]!.url, "/api/v1/managed-apps/t3/session");
  assert.equal(seen[0]!.init?.method, "GET");
  assert.equal(seen[0]!.init?.cache, "no-store");
  assert.equal(frame.url, `https://t3.mso.example.com/pair?__mso_app_launch=1#token=xyz&app_ticket=${TICKET}`);

  const notServed: typeof fetch = async () => Response.json({ error: "unavailable" }, { status: 404 });
  await assert.rejects(requestProxyFrame("hermes", signal, notServed), /does not serve app dashboards on their own host/);
  const denied: typeof fetch = async () => Response.json({ error: "unauthorized" }, { status: 401 });
  await assert.rejects(requestProxyFrame("hermes", signal, denied), { status: 401, message: /session is unavailable/ });
  const forbidden: typeof fetch = async () => Response.json({ error: "forbidden" }, { status: 403 });
  await assert.rejects(requestProxyFrame("hermes", signal, forbidden), { status: 403, message: /owner access/ });
  const notReady: typeof fetch = async () => Response.json({ error: "unavailable", reason: "not installed" }, { status: 503 });
  await assert.rejects(requestProxyFrame("orca", signal, notReady), /runtime is not ready/);
  const broken: typeof fetch = async () => Response.json({ origin: 1 }, { status: 200 });
  await assert.rejects(requestProxyFrame("hermes", signal, broken), /authorization response is invalid/);
});

test("Orca fallback matches the documented local dashboard endpoint", () => {
  assert.equal(APP_BRANDS.orca.port, 6769);
});
