import assert from "node:assert/strict";
import { test } from "node:test";
import { draftFromDetail, removeNodeFromDraft } from "../src/lib/workflows/workflow-draft.ts";
import { normalizeGraphDetail, updateWorkflowGraphApi } from "../src/lib/workflows/workflow-studio-api.ts";
import { fullServerGraph } from "./workflows-refactor-fixtures.ts";

const serverMetadata = {
  intent: "Check disk", normalizedIntent: "check disk", project: "mso", provenance: "learned-from-session",
  fingerprint: "abc123", sourceDigests: ["d1"], tags: ["ops"],
};

test("saving a workflow keeps the metadata the studio does not edit", async () => {
  const ids = fullServerGraph.nodes.map((node) => node.id);
  const metadata = { ...serverMetadata, customNodes: [{ id: "group-1", name: "Checks", nodeIds: ids.slice(0, 2), collapsed: false }] };
  const detail = normalizeGraphDetail({ ...fullServerGraph, metadata });
  let sent: Record<string, any> = {};
  await updateWorkflowGraphApi(detail.id, detail.revision, draftFromDetail(detail), new AbortController().signal, (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return Response.json({ graph: { ...fullServerGraph, metadata } });
  }) as typeof fetch);
  assert.deepEqual(sent.graph.metadata, metadata);
});

test("deleting a node removes it from custom node groups so the server accepts the save", () => {
  const [first, second] = fullServerGraph.nodes.map((node) => node.id) as [string, string];
  const draft = draftFromDetail(normalizeGraphDetail({
    ...fullServerGraph,
    metadata: { customNodes: [
      { id: "group-1", name: "Pair", nodeIds: [first, second], collapsed: false },
      { id: "group-2", name: "Solo", nodeIds: [fullServerGraph.nodes[2]!.id], collapsed: true },
    ] },
  }));
  const once = removeNodeFromDraft(draft, first);
  assert.deepEqual(once.metadata.customNodes?.map((group) => group.nodeIds), [[second], [fullServerGraph.nodes[2]!.id]]);
  const twice = removeNodeFromDraft(once, second);
  assert.deepEqual(twice.metadata.customNodes?.map((group) => group.id), ["group-2"]);
});
