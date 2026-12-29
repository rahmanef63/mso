import assert from "node:assert/strict";
import * as fc from "fast-check";
import { it } from "vitest";
import { TOOLS } from "./tools";
import { V3_TOOLS } from "./v3/catalog";
import { visibleV3Actions } from "./v3/descriptor";
import { toolDescriptor, visibleToolsForProfile } from "./tool-contract";
import { createVectorIndex } from "@/lib/skills/search-index";
import { scoringPartition, searchTools, workflowSearch } from "./skill-routing";

const opts = { seed: 52405, numRuns: 140 };
type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema };

function checkFields(full: Schema, compact: Schema) {
  assert.deepEqual(Object.keys(compact.properties ?? {}).sort(), Object.keys(full.properties ?? {}).sort());
  assert.deepEqual(compact.required ?? [], full.required ?? []);
  for (const field of full.required ?? []) assert.ok(Object.hasOwn(compact.properties ?? {}, field), field);
  for (const [k, schema] of Object.entries(full.properties ?? {})) checkFields(schema, compact.properties![k]);
  if (full.items) checkFields(full.items, compact.items!);
}

it("preserves required user fields that resemble schema keywords at any object level", async () => {
  const names = fc.uniqueArray(fc.constantFrom("title", "description", "required", "type", "items", "properties", "additionalProperties"), { minLength: 1 });
  await fc.assert(fc.property(names, fc.nat(4), (fields, depth) => {
    let schema: Schema = { properties: Object.fromEntries(fields.map(k => [k, { type: "string" }])), required: fields };
    for (let i = 0; i < depth; i++) schema = { properties: { rows: { items: schema } }, required: ["rows"] };
    const inputSchema = { type: "object" as const, properties: schema.properties!, required: schema.required };
    const descriptor = toolDescriptor({ ...TOOLS[0], inputSchema }, "chatgpt");
    checkFields(inputSchema, descriptor.inputSchema as Schema);
  }), opts);
});

it("checks every legacy descriptor and all three V3 action projections against the current registry", () => {
  const descriptors = TOOLS.map(t => toolDescriptor(t, "chatgpt"));
  assert.ok(Buffer.byteLength(JSON.stringify(descriptors)) < 100 * 1024);
  for (const tool of TOOLS) {
    const short = toolDescriptor(tool, "chatgpt");
    checkFields(tool.inputSchema as Schema, short.inputSchema as Schema);
    if (tool.outputSchema) checkFields(tool.outputSchema, short.outputSchema as Schema);
  }
  for (const [name, key] of [["project_mcp_tools", "query"], ["integration_setup_open", "environment"],
    ["skills_read", "cursor"], ["skills_search", "cursor"]]) {
    assert.ok(Object.hasOwn((descriptors.find(t => t.name === name)!.inputSchema as Schema).properties!, key));
  }
  for (const scope of ["read", "write", "exec"] as const) {
    const published = visibleToolsForProfile(V3_TOOLS, scope, "chatgpt");
    const tools = published.map(t => toolDescriptor(t, "chatgpt", scope));
    assert.ok(Buffer.byteLength(JSON.stringify({ tools })) < 30 * 1024);
    for (const t of published) {
      if (!t.actions) continue;
      const actions = visibleV3Actions(t, scope);
      const schema = toolDescriptor(t, "chatgpt", scope).inputSchema as Schema;
      assert.deepEqual((schema.properties?.action as { enum: string[] }).enum, actions.map(a => a.action));
      for (const a of actions) for (const key of a.required ?? []) assert.ok(Object.hasOwn(schema.properties!, key), a.id + "/" + key);
    }
  }
});

it("does not leak capabilities through fallback or re-enable a negated mutation", async () => {
  const scope = fc.constantFrom("read" as const, "write" as const, "exec" as const);
  const allowed = fc.subarray(TOOLS.map(t => t.name), { maxLength: 50 });
  await fc.assert(fc.property(scope, allowed, (scope, allowedTools) => {
    const c = { scope, allowedTools, toolProfile: "chatgpt" as const };
    const safe = searchTools(TOOLS, c, true);
    assert.ok(safe.every(t => t.scope === "read" && t.annotations?.readOnlyHint && allowedTools.includes(t.name)));
    const route = workflowSearch([...TOOLS], c, "deploy", "jangan mengubah apa pun", { catalogMatched: true, tools: ["apps_power"] });
    assert.equal(route.readOnly, true);
    assert.deepEqual(route.routedTools, safe);
    assert.equal(route.catalogMatched, false);
    const visible = searchTools(TOOLS, c, false);
    assert.ok(visible.every(t => allowedTools.includes(t.name) && (scope !== "read" || t.scope === "read")));
  }), opts);
});

it("invalidates vectors on account, project, visibility, document, identity, TTL and eviction", async () => {
  await fc.assert(fc.property(fc.string({ maxLength: 70 }), fc.string({ minLength: 1, maxLength: 25 }), (body, user) => {
    let now = 0;
    const index = createVectorIndex(8, () => now);
    const ctx = { actor: user, scope: "read" as const, allowedTools: ["skills_search"] };
    const base = scoringPartition(ctx, "demo"), first = index(base, "guide", body);
    assert.equal(first, index(base, "guide", body));
    for (const key of [scoringPartition({ ...ctx, actor: user + "2" }, "demo"),
      scoringPartition({ ...ctx, allowedTools: [] }, "demo"), scoringPartition(ctx, "another")]) {
      assert.notEqual(index(key, "guide", body), first);
    }
    assert.notEqual(index(base, "guide", body + "!"), first);
    assert.notEqual(index(base, "other", body), first);
    now += 30_000;
    const expired = index(base, "guide", body);
    assert.notEqual(expired, first);
    for (let i = 0; i < 9; i++) index(base, "key" + i, body);
    assert.notEqual(index(base, "guide", body), expired);
  }), opts);
});
