import { describe, expect, it } from "vitest";
import { SCOPES } from "@/lib/capabilities/scope";
import { completeToolAnnotations, toolDescriptor } from "../tool-contract";
import { TOOLS_BY_NAME } from "../tools";
import { V3_TOOLS, V3_TOOLS_BY_NAME } from "./catalog";
import { visibleV3Actions } from "./descriptor";

type Prop = { enum?: unknown[] };
const advertised = (name: string, profile: "full" | "chatgpt" = "full") =>
  (toolDescriptor(V3_TOOLS_BY_NAME.get(name)!, profile, "exec").inputSchema as { properties: Record<string, Prop> }).properties;

describe("advertised V3 schema accepts what every action accepts", () => {
  it.each(["full", "chatgpt"] as const)("never narrows an action's own values (%s)", (profile) => {
    const narrowed: string[] = [];
    for (const scope of SCOPES) for (const tool of V3_TOOLS) {
      const props = (toolDescriptor(tool, profile, scope).inputSchema as { properties: Record<string, Prop> }).properties;
      for (const action of visibleV3Actions(tool, scope)) for (const [key, raw] of Object.entries(action.properties ?? {})) {
        const shown = props[key]?.enum, own = (raw as Prop).enum;
        if (key === "action" || !shown) continue;
        if (!own || own.some((value) => !shown.includes(value))) narrowed.push(`${tool.name}.${action.action}.${key}`);
      }
    }
    expect(narrowed).toEqual([]);
  });

  it("lets a client store project memory, name any provider and use the operation alias", () => {
    expect(advertised("mso_memory").kind!.enum).toEqual(expect.arrayContaining(["semantic", "decision", "failure"]));
    expect(advertised("mso_integration").provider!.enum).toBeUndefined();
    expect(advertised("mso_integration").operation!.enum).toEqual(expect.arrayContaining(["connection.create", "vercel.projects.list"]));
    expect(advertised("mso_workflow").operation!.enum).toBeUndefined();
  });
});

describe("V3 behaviour hints", () => {
  it("warn about every action whose capability is destructive or reaches the network", () => {
    const silent = V3_TOOLS.flatMap((tool) => Object.values(tool.actions ?? {}).flatMap((action) => {
      if (!action.canonicalTool) return [];
      const hints = completeToolAnnotations(TOOLS_BY_NAME.get(action.canonicalTool)!);
      return (hints.destructiveHint && action.risk !== "destructive") || (hints.openWorldHint && !action.annotations?.openWorldHint)
        ? [action.id] : [];
    }));
    expect(silent).toEqual([]);
  });

  it("mark a write-scope A2A client as able to delete registry entries", () => {
    const hints = (name: string, scope: "read" | "write") => toolDescriptor(V3_TOOLS_BY_NAME.get(name)!, "full", scope).annotations;
    expect(hints("mso_a2a", "write")).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(hints("mso_agent", "write")).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(hints("mso_a2a", "read")).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });
});
