import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";

export const primary = { project: "atlas", server: "books" };
export const sibling = { project: "atlas-qa", server: "books-qa" };
const targets = [primary, sibling];
const endpoint = (server: string) => "https://" + server + ".example.test/mcp";
const modern = "2026-07-28";
const filler = Array.from({ length: 73 }, (_, index) => "read_report_" + index);
const names = ["read_invoice_count", ...filler, "read_invoice_total"];
export type Mode = "modern" | "legacy" | "mismatch" | "remote-pages";
type Wire = { method: string; connector: string; account: string; name?: string };

export async function installProjects(root: string) {
  for (const { project, server } of targets) {
    const directory = join(root, project);
    const binding = { type: "http", url: endpoint(server), integration: { user: "fixture", connection: server } };
    await mkdir(directory, { mode: 0o700 });
    await writeFile(join(directory, ".mcp.json"), JSON.stringify({ mcpServers: { [server]: binding } }), { mode: 0o600 });
  }
}

/** Only synthetic bindings can reach this loopback test server. Count requests on arrival. */
export class DiscoveryProvider {
  private listener = createServer((req, res) => {
    this.receive(req, res).catch(() => { this.invalid = true; res.writeHead(400).end(); });
  });
  private origin = "";
  private credentials = new Map<string, string>();
  wire: Wire[] = [];
  mode: Mode = "modern";
  account = "east";
  revision = 1;
  allowed = names;
  invalid = false;
  arrivals = 0;

  async start() {
    this.listener.listen(0, "127.0.0.1");
    await once(this.listener, "listening");
    const address = this.listener.address();
    if (!address || typeof address === "string") throw new Error("missing mock address");
    this.origin = "http://127.0.0.1:" + address.port;
  }

  async close() {
    if (!this.listener.listening) return;
    this.listener.close();
    await once(this.listener, "close");
  }

  reset() {
    this.wire = [];
    this.arrivals = 0;
    this.invalid = false;
    this.mode = "modern";
    this.revision = 1;
    this.account = "east";
    this.allowed = names;
    this.credentials.clear();
    for (const { server } of targets) for (const account of ["east", "west"]) {
      this.credentials.set(server + "/" + account, randomUUID());
    }
  }

  credentialsFor(provider: string, { connection, user }: { connection: string; user: string }) {
    const accessToken = this.credentials.get(connection + "/" + this.account);
    if (provider !== "mcp" || user !== "fixture" || !accessToken) throw new Error("unknown fixture binding");
    return { endpoint: endpoint(connection), accessToken, allowedTools: this.allowed.join(",") };
  }

  post(url: string, init: RequestInit) {
    const target = targets.find(row => endpoint(row.server) === url);
    const auth = new Headers(init.headers).get("authorization");
    if (!target || !this.origin || auth !== "Bearer " + this.credentials.get(target.server + "/" + this.account)) {
      this.invalid = true;
      throw new Error("unexpected MCP destination or account");
    }
    return fetch(this.origin + "/" + target.server, { ...init, redirect: "error" });
  }

  private async receive(req: IncomingMessage, res: ServerResponse) {
    this.arrivals++;
    let body = "";
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    const connector = req.url?.slice(1) ?? "";
    const account = ["east", "west"].find(a => req.headers.authorization === "Bearer " + this.credentials.get(connector + "/" + a));
    if (!account || account !== this.account || req.method !== "POST") throw new Error("wrong binding");
    this.wire.push({ method, connector, account, name: params.name });
    const isModern = this.mode !== "legacy" || method === "server/discover";
    if (isModern && (req.headers["mcp-protocol-version"] !== modern ||
      params._meta?.["io.modelcontextprotocol/protocolVersion"] !== modern || req.headers["mcp-method"] !== method ||
      (method === "tools/call" && req.headers["mcp-name"] !== params.name))) throw new Error("protocol mismatch");
    if (!isModern && req.headers["mcp-protocol-version"] !== "2025-11-25") throw new Error("legacy version mismatch");

    const reply = (data: object, status = 200) => res.writeHead(status, { "content-type": "application/json" })
      .end(JSON.stringify({ jsonrpc: "2.0", id, ...data }));
    const result = (value: object) => reply({ result: isModern ? { resultType: "complete", ...value } : value });
    switch (method) {
      case "server/discover":
        if (this.mode === "legacy") return reply({ error: { code: -32601, message: "unsupported" } });
        if (this.mode === "mismatch") return reply({ error: { code: -32020, message: "header mismatch" } }, 400);
        return result({ supportedVersions: [modern], capabilities: { tools: {} } });
      case "initialize": return result({ protocolVersion: "2025-11-25", capabilities: { tools: {} } });
      case "notifications/initialized": return res.writeHead(202).end();
      case "tools/list": {
        const paged = this.mode === "remote-pages";
        const page = paged ? (params.cursor === "next" ? names.slice(-1) : names.slice(0, 1)) : names;
        const tools = [...page, "delete_invoice", "approve_action", "set_label"].map(name => ({
          name, description: account + "-" + this.revision, inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: name.startsWith("read_") },
        }));
        return result({ tools, ...(paged && !params.cursor ? { nextCursor: "next" } : {}) });
      }
      case "tools/call": {
        if (!this.allowed.includes(params.name) || JSON.stringify(params.arguments) !== "{}") throw new Error("unexpected operation");
        if (params.name === "set_label") return reply({ error: { code: -32601, message: "manual approval required" } });
        const structuredContent = { account, connector, name: params.name, amount: account === "east" ? 41 : 83 };
        return result({ content: [{ type: "text", text: "fixture result" }], structuredContent });
      }
      default: throw new Error("unexpected RPC");
    }
  }
}
