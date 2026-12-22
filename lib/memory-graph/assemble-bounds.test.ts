import { describe, expect, it } from "vitest";
import { assembleMemoryGraph, extractNoteLinks, GHOST_CAP } from "./assemble";
import type { GraphInputNode } from "./types";

const note = (id: string, text: string): GraphInputNode => ({ id: `note:${id}`, title: id, kind: "note", group: "g", text });

describe("memory graph cost bounds", () => {
  it.each([
    ["bracket runs", "["],
    ["unclosed wikilinks", "[[a"],
    ["unclosed aliases", "[[a|b"],
    ["unclosed hrefs", "[a](b"],
  ])("scans a full-size note of %s without stalling the server", (_name, unit) => {
    const text = unit.repeat(Math.floor((48 * 1024) / unit.length));
    const started = performance.now();
    extractNoteLinks(text);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("caps unresolved nodes, reports truncation and keeps links to known ones", () => {
    const many = Array.from({ length: GHOST_CAP + 50 }, (_, index) => `[[missing ${index}]]`).join(" ");
    const graph = assembleMemoryGraph([note("one", many), note("two", "[[missing 0]] [[one]] [[brand new]]")], []);
    expect(graph.counts.ghosts).toBe(GHOST_CAP);
    expect(graph.truncated).toBe(true);
    const targets = graph.edges.filter((edge) => edge.source === "note:two").map((edge) => edge.target);
    expect(targets).toEqual(["ghost:missing-0", "note:one"]);
  });

  it("still extracts aliased links, nested brackets and image links", () => {
    expect(extractNoteLinks("[[Beta|the beta]] [[[Gamma]]] [![alt](pic.md)](target.md)")).toMatchObject({
      wikilinks: ["Beta", "Gamma"], hrefs: ["pic.md"],
    });
    expect(assembleMemoryGraph([note("one", "[[missing]]")], []).truncated).toBe(false);
  });
});
