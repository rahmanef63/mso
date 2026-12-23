import { test } from "node:test";
import assert from "node:assert/strict";
import { mcpSignInUrl, readMcpSignIn } from "../src/lib/integrations/integrations-mcp-schema.ts";
import { mcpErrorMessage, signOutMcp, startMcpSignIn, verifyConnection } from "../src/lib/integrations/integrations-mcp-sign-in-api.ts";
import { deepLinkKey, parseIntegrationsDeepLink, signInReturnNotice } from "../src/lib/integrations/integrations-deep-link.ts";
import { SIGNAL } from "./_integrations-fixtures.ts";

const REF = { user: "alice", provider: "elevenlabs-mcp", connection: "voice" };
const PAGE = "https://login.example.test/authorize?client_id=x&state=abc&code_challenge=c&code_challenge_method=S256";

function recorder(reply: unknown, status = 200) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Response.json(reply, { status });
  };
  return { calls, fetcher: fetcher as typeof fetch };
}

test("only an HTTPS sign-in address with MSO's own request is offered", () => {
  assert.deepEqual(mcpSignInUrl(PAGE), { href: PAGE, host: "login.example.test" });
  for (const bad of [PAGE.replace("https:", "http:"), PAGE.replace("login.", "user:pw@login."), PAGE.replace("state=abc", "state="),
    PAGE.replace("S256", "plain"), "javascript:alert(1)", "/authorize", null, 7]) assert.equal(mcpSignInUrl(bad), null, String(bad));
});

test("a sign-in snapshot keeps only the fields the panel shows", () => {
  assert.equal(readMcpSignIn(undefined), undefined);
  assert.equal(readMcpSignIn([]), undefined);
  assert.deepEqual(readMcpSignIn({ signedIn: "yes", accessToken: "never-copy" }), { signedIn: false, issuer: null, permissions: [] });
  assert.deepEqual(readMcpSignIn({ signedIn: true, issuer: "https://login.example.test", permissions: ["a", 4] }),
    { signedIn: true, issuer: "https://login.example.test", permissions: ["a"] });
});

test("start, verify and sign-out name one exact connection", async () => {
  const start = recorder({ authorizationUrl: PAGE, issuer: "https://login.example.test", expiresIn: 600 });
  assert.equal((await startMcpSignIn(REF, SIGNAL(), start.fetcher)).host, "login.example.test");
  assert.match(start.calls[0].url, /\/api\/integrations\/mcp\/start$/);
  assert.deepEqual(start.calls[0].body, REF);
  const check = recorder({ id: "elevenlabs-mcp", ok: true, detail: "3 tools" });
  assert.deepEqual(await verifyConnection(REF, SIGNAL(), check.fetcher), { ok: true, detail: "3 tools" });
  const out = recorder({ ok: true });
  await signOutMcp(REF, SIGNAL(), out.fetcher);
  assert.deepEqual(out.calls[0].body, { mode: "execute", ...REF, operation: "mcp.disconnect", arguments: {}, confirm: true });
});

test("a refused or unsafe start explains itself and yields no link", async () => {
  await assert.rejects(startMcpSignIn(REF, SIGNAL(), recorder({ authorizationUrl: "http://login.example.test/" }).fetcher), /not a valid HTTPS address/);
  await assert.rejects(startMcpSignIn(REF, SIGNAL(), recorder({ error: "public_https_origin_required" }, 409).fetcher), /OS_PUBLIC_ORIGIN/);
  assert.equal(mcpErrorMessage("constructor", "Fallback."), "Fallback.");
});

test("the return address carries only a known answer", () => {
  const done = parseIntegrationsDeepLink("?provider=elevenlabs-mcp&user=alice&connection=voice&mcp=authorized")!;
  assert.equal(done.mcp, "authorized");
  assert.match(signInReturnNotice(done), /^Signed in to the MCP server/);
  assert.match(signInReturnNotice(parseIntegrationsDeepLink("?mcp=retry")!), /not completed/);
  assert.equal(parseIntegrationsDeepLink("?mcp=evil"), null);
  assert.notEqual(deepLinkKey(done), deepLinkKey({ ...done, mcp: undefined }));
});
