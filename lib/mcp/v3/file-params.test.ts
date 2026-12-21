import { describe, expect, it } from "vitest";

const { dispatch } = await import("../dispatch");

describe("V3 catalog keeps the ChatGPT file upload bridge", () => {
  it.each(["full", "chatgpt"] as const)("publishes openai/fileParams on mso_terminal for the %s profile", async (toolProfile) => {
    const listed = await dispatch({ id: 1, method: "tools/list" }, "write", "mcp:file-params", { toolProfile });
    const tools = (listed.result as { tools: Array<{ name: string; inputSchema: { properties: Record<string, { enum?: string[] }> }; _meta?: Record<string, unknown> }> }).tools;
    const terminal = tools.find((tool) => tool.name === "mso_terminal");
    expect(terminal?._meta?.["openai/fileParams"]).toEqual(["file"]);
    expect(terminal?.inputSchema.properties.action.enum).toContain("upload");
    expect(terminal?.inputSchema.properties).toHaveProperty("file");
  });
});
