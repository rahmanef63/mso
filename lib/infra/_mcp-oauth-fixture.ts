import { createHash } from "node:crypto";
import type { IncomingHttpHeaders, ServerResponse } from "node:http";

export type Seen = { host: string; method: string; path: string; headers: IncomingHttpHeaders; body: string };

/** A fake MCP server and its authorization server, answered by one local HTTP server in the tests. */
export function fakeOAuthMcp(mcpHost: string, mcpPath: string, authHost = "auth.example.com") {
  const seen: Seen[] = [];
  const options = { metadataDocument: true, registration: false, s256: true, issuer: `https://${authHost}`, resource: `https://${mcpHost}${mcpPath}`, expiresIn: 3600, refresh: "ok" as "ok" | "revoked" };
  const state = { access: "", refresh: "", challenge: "", client: "", issued: 0, codes: new Set<string>() };
  const issue = () => {
    state.issued += 1; state.access = `access-token-${state.issued}`; state.refresh = `refresh-token-${state.issued}`;
    return { access_token: state.access, refresh_token: state.refresh, token_type: "Bearer", expires_in: options.expiresIn, scope: "voices:read" };
  };
  function token(form: URLSearchParams): [number, unknown] {
    if (form.get("resource") !== options.resource || form.get("client_id") !== state.client) return [400, { error: "invalid_request" }];
    if (form.get("grant_type") === "refresh_token") return options.refresh === "ok" && form.get("refresh_token") === state.refresh ? [200, issue()] : [400, { error: "invalid_grant" }];
    const verified = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") === state.challenge;
    return verified && state.codes.delete(form.get("code") ?? "") ? [200, issue()] : [400, { error: "invalid_grant" }];
  }
  function mcp(row: Seen): [number, unknown, Record<string, string>?] {
    if (row.headers.authorization !== `Bearer ${state.access}` || !state.access) return [401, { error: "unauthorized" }, { "www-authenticate": `Bearer resource_metadata="https://${mcpHost}/.well-known/oauth-protected-resource${mcpPath}", scope="voices:read"` }];
    const call = JSON.parse(row.body) as { id?: number; method: string; params?: { name?: string } };
    if (call.method === "server/discover") return [200, { jsonrpc: "2.0", id: call.id, error: { code: -32601, message: "unknown" } }];
    if (call.id === undefined) return [202, ""];
    const result = call.method === "initialize" ? { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "fake", version: "1" } }
      : call.method === "tools/list" ? { tools: ["list_voices", "text_to_speech"].map((name) => ({ name, inputSchema: { type: "object" } })) }
      : { content: [{ type: "text", text: `ran ${call.params?.name} with ${state.access}` }] };
    return [200, { jsonrpc: "2.0", id: call.id, result }];
  }
  function answer(row: Seen): [number, unknown, Record<string, string>?] {
    if (row.host === mcpHost && row.path === mcpPath) return mcp(row);
    if (row.host === mcpHost && row.path === `/.well-known/oauth-protected-resource${mcpPath}`) return [200, { resource: options.resource, authorization_servers: [`https://${authHost}`] }];
    if (row.host !== authHost) return [404, {}];
    if (row.path === "/.well-known/oauth-authorization-server") return [200, {
      issuer: options.issuer, authorization_endpoint: `https://${authHost}/authorize`, token_endpoint: `https://${authHost}/token`,
      code_challenge_methods_supported: options.s256 ? ["S256"] : ["plain"], scopes_supported: ["voices:read", "offline_access"],
      client_id_metadata_document_supported: options.metadataDocument, authorization_response_iss_parameter_supported: true,
      ...(options.registration ? { registration_endpoint: `https://${authHost}/register` } : {}),
    }];
    if (row.path === "/register") return [201, { client_id: "registered-client" }];
    if (row.path === "/token") return token(new URLSearchParams(row.body));
    return [404, {}];
  }
  return {
    seen, options, state,
    respond(row: Seen, response: ServerResponse) {
      seen.push(row);
      const [status, body, headers] = answer(row);
      response.writeHead(status, { "content-type": "application/json", ...headers }).end(typeof body === "string" ? body : JSON.stringify(body));
    },
    /** What the person does on the sign-in page. */
    approve(authorizationUrl: string) {
      const url = new URL(authorizationUrl), code = `code-${state.issued}-${state.codes.size}`;
      state.challenge = url.searchParams.get("code_challenge") ?? ""; state.client = url.searchParams.get("client_id") ?? ""; state.codes.add(code);
      return new URLSearchParams({ state: url.searchParams.get("state") ?? "", code, iss: options.issuer });
    },
  };
}
