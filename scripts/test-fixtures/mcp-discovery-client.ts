import { strict as assert } from "node:assert";
import { primary, type DiscoveryProvider } from "./mcp-discovery";

type Args = Record<string, unknown>;
type Target = typeof primary;
type Descriptor = { name: string; description: string; inputSchema: { type: string } };
type Page = {
  project: { id: string }; server: { name: string }; tools: Descriptor[];
  nextCursor?: string; cached: boolean; complete: boolean;
  selection?: { status: string; name?: string };
};
type Post = (req: Request) => Promise<Response>;
type Sample = { modelCalls: number; upstream: number; elapsed: number; selected: number };
const version = "2026-07-28";
export const resource = "https://mso.example.test/mcp";

/** Drive the same authenticated ChatGPT route with either published tool schema. */
export function discoveryClient(post: Post, provider: DiscoveryProvider, rootId: string, token: string, reader: string) {
  let modelCalls = 0, selected = 0;
  async function rpc(args?: Args, bearer = token) {
    const method = args ? "tools/call" : "tools/list";
    if (args) modelCalls++;
    const id = modelCalls;
    const params = {
      ...(args ? { name: "mso_mcp", arguments: args } : {}),
      _meta: { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {} },
    };
    const response = await post(new Request(resource, {
      method: "POST", body: JSON.stringify({ id, jsonrpc: "2.0", method, params }),
      headers: {
        "content-type": "application/json", authorization: "Bearer " + bearer,
        "MCP-Protocol-Version": version, "Mcp-Method": method, ...(args ? { "Mcp-Name": "mso_mcp" } : {}),
      },
    }));
    assert.equal(response.status, 200);
    const reply = await response.json();
    assert.equal(reply.id, id);
    assert.equal(reply.result?.resultType, "complete");
    return reply.result;
  }
  async function supportsQuery() {
    const { tools } = await rpc();
    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, "mso_mcp");
    return Object.hasOwn(tools[0].inputSchema.properties, "query");
  }
  async function list(args: Args = {}, target = primary): Promise<Page> {
    const result = await rpc({ ...target, action: "tools", ...args });
    assert.ok(!result.isError, "discovery failed");
    const envelope = result.structuredContent.result;
    assert.equal(envelope.ok, true);
    const page: Page = envelope.data;
    assert.equal(page.project.id, rootId + "/" + target.project);
    assert.equal(page.server.name, target.server);
    assert.equal(page.complete, !page.nextCursor);
    for (const tool of page.tools) {
      assert.ok(provider.allowed.includes(tool.name), "ungranted descriptor");
      assert.equal(tool.inputSchema.type, "object");
    }
    return page;
  }
  async function discover(query: string, supported: boolean) {
    const matches: Descriptor[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 4; i++) {
      const page = await list({ ...(supported ? { query } : {}), cursor });
      const visible = page.tools.filter(row => query.split(" ").every(word => row.name.split("_").includes(word)));
      matches.push(...visible);
      if (supported) {
        assert.equal(page.tools.length, visible.length);
        const status = page.nextCursor ? "incomplete" : !matches.length ? "none" : matches.length === 1 ? "unique" : "ambiguous";
        assert.equal(page.selection?.status, status);
        assert.equal(page.selection?.name, status === "unique" ? matches[0].name : undefined);
      }
      cursor = page.nextCursor;
      if (!cursor) return matches.map(row => row.name).sort();
    }
    throw new Error("incomplete fixture discovery");
  }
  async function read(name: string, target: Target = primary) {
    const result = await rpc({ action: "call", ...target, tool: name, arguments: {} });
    assert.ok(!result.isError, "read failed");
    const value = result.structuredContent.result;
    assert.equal(value.project, rootId + "/" + target.project);
    assert.equal(value.server, target.server);
    assert.equal(value.tool, name);
    const expected = { account: provider.account, connector: target.server, name, amount: provider.account === "east" ? 41 : 83 };
    assert.deepEqual(value.output.structuredContent, expected);
    selected++;
  }
  async function denied(args: Args, reason: RegExp, readOnly = false) {
    const result = await rpc({ ...primary, ...args }, readOnly ? reader : token);
    assert.equal(result.isError, true);
    assert.ok(reason.test(result.content[0].text), "wrong refusal");
  }
  async function measure(scenario: () => Promise<void>): Promise<Sample> {
    provider.reset();
    modelCalls = 0;
    selected = 0;
    const start = performance.now();
    await scenario();
    const elapsed = performance.now() - start;
    assert.equal(provider.invalid, false);
    assert.equal(provider.wire.length, provider.arrivals);
    return { modelCalls, upstream: provider.arrivals, elapsed, selected };
  }
  return { supportsQuery, list, discover, read, denied, measure };
}

export function summarize(samples: Sample[]) {
  const times = samples.map(s => s.elapsed).sort((a, b) => a - b);
  const pct = (p: number) => Number(times[Math.ceil(times.length * p) - 1].toFixed(3));
  const sum = (key: keyof Sample) => samples.reduce((n, s) => n + s[key], 0);
  return {
    trials: samples.length, modelCalls: sum("modelCalls"), upstream: sum("upstream"), verifiedReads: sum("selected"),
    p50_ms: pct(0.50), p95_ms: pct(0.95),
  };
}
