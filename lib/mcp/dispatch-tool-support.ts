import { capabilityPrivateMeta } from "@/lib/capabilities/tool";
export { sessionDetail, recordAgentEvent, flowFields, workflowFromResult } from "@/lib/capabilities/execution-support";
import { isMcpDirectResult } from "./tool-kit";
import { boundedResultText } from "./result-budget";
import { TOOLS_BY_NAME } from "./tools";
import type { McpTool } from "./tool-kit";
import type { McpToolProfile } from "./tool-contract";

function boundedStructuredValue(result: unknown, policy?: { maxTextBytes?: number; overflowHint?: string }): unknown {
  const text = boundedResultText(result, policy);
  try { return JSON.parse(text); } catch { return text; }
}

/** MCP/profile serialization only. Execution policy lives in lib/capabilities. */
export function structuredResult(toolName: string, result: unknown, profile: McpToolProfile = "full", resolvedTool?: McpTool) {
  const tool = resolvedTool ?? TOOLS_BY_NAME.get(toolName);
  if (isMcpDirectResult(result)) {
    // Private setup and hosted authorization use a direct result, not a V3
    // success envelope. Their UI payload is public, the grant stays in _meta.
    const integration = tool?.v3 && toolName === "mso_integration";
    const meta = capabilityPrivateMeta(result);
    const setup = integration && meta?.integrationSetup;
    const page = setup ? TOOLS_BY_NAME.get("integration_setup_open")?.meta?.["ui/resourceUri"] : undefined;
    const pageMeta = typeof page === "string" ? { ui: { resourceUri: page }, "ui/resourceUri": page } : {};
    const payload = setup && profile === "chatgpt" ? { result: result.structuredContent } : result.structuredContent;
    return {
      content: result.content,
      ...(meta ? { _meta: { ...pageMeta, ...meta } } : {}),
      ...((profile === "chatgpt" || tool?.outputSchema || integration) && payload ? { structuredContent: payload } : {}),
      ...(result.isError ? { isError: true } : {}),
    };
  }

  const text = boundedResultText(result, tool?.result);
  // Select the resource on the rendering action only. Binding the whole
  // consolidated tool would mount a Page for unrelated UI actions.
  const envelope = result as { ok?: unknown; action?: unknown } | null;
  const renderPage = tool?.v3 && toolName === "mso_ui" && envelope?.ok === true && envelope.action === "render_page";
  const page = renderPage ? TOOLS_BY_NAME.get("render_mso_page")?.meta?.["ui/resourceUri"] : undefined;
  const pageMeta = typeof page === "string" ? { _meta: { ui: { resourceUri: page }, "ui/resourceUri": page } } : {};
  if (tool?.outputSchema) {
    const structured = tool.toStructuredContent
      ? tool.toStructuredContent(result)
      : result !== null && typeof result === "object" && !Array.isArray(result)
        ? result as Record<string, unknown>
        : undefined;
    return structured ? { structuredContent: structured, content: [{ type: "text" as const, text }] } : { content: [{ type: "text" as const, text }] };
  }

  if (profile === "chatgpt") {
    return {
      ...pageMeta,
      structuredContent: { result: boundedStructuredValue(result, tool?.result) },
      // Avoid duplicating the same bounded JSON in the ChatGPT transcript.
      content: [{ type: "text" as const, text: `Structured result returned by ${toolName}.` }],
    };
  }
  return { ...pageMeta, content: [{ type: "text" as const, text }] };
}
