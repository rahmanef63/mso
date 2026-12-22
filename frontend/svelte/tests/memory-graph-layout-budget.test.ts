import assert from "node:assert/strict";
import { test } from "node:test";
import type { MemoryGraphEdge, MemoryGraphNode } from "../src/lib/memory-graph/memory-graph-api.ts";
import { layoutPasses, placeNodes } from "../src/lib/memory-graph/memory-graph-layout.ts";

test("the web layout does bounded work, because it reruns on every filter keystroke", () => {
  assert.equal(layoutPasses(1), 60);
  assert.equal(layoutPasses(200), 60, "ordinary graphs keep the full relaxation");
  for (const count of [450, 700]) assert.ok(layoutPasses(count) * ((count * (count - 1)) / 2) <= 4_000_000);
  assert.ok(layoutPasses(5000) >= 15);
});

test("the web layout stays deterministic and finite on a large graph", () => {
  const nodes = Array.from({ length: 450 }, (_, i) => ({ id: `n${i}`, degree: 1 })) as MemoryGraphNode[];
  const edges = nodes.slice(1).map((node, i) => ({ source: node.id, target: `n${i >> 1}`, kind: "link" })) as unknown as MemoryGraphEdge[];
  const first = placeNodes(nodes, edges, "web"), second = placeNodes(nodes, edges, "web");
  assert.deepEqual([...first], [...second]);
  assert.ok([...first.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  assert.equal(new Set([...first.values()].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)).size, 450, "no two nodes overlap");
});
