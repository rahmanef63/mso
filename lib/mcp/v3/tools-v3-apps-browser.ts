import { defineV3Tool } from "@/lib/capabilities/registry";
import { V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import { MANAGED_APP_ACTIONS } from "@/lib/managed-apps/types";
import { fromLegacyTool, pickStr, requireLegacyTool } from "./legacy-delegate";
import { ARTCRAFT_V3_ACTIONS } from "./tools-v3-artcraft";

const propsOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.properties;
const reqOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.required ?? [];

function unionProps(specs: readonly CapabilityActionSpec[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const spec of specs) for (const [key, schema] of Object.entries(spec.properties ?? {})) {
    const prev = out[key] as { enum?: unknown } | undefined, next = schema as { enum?: unknown };
    if (!prev || (Array.isArray(next.enum) && !Array.isArray(prev.enum))) out[key] = schema;
  }
  return out;
}

const APP_ID = { type: "string", description: "Managed app id from apps.list, e.g. hermes." };
const APP_ACTION = { type: "string", enum: [...MANAGED_APP_ACTIONS], description: MANAGED_APP_ACTIONS.join(" | ") };

const appsActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "apps.list",
    action: "list",
    legacyName: "apps_list",
    description: "List managed applications with install and running state.",
    properties: propsOf("apps_list"),
    required: reqOf("apps_list"),
  }),
  fromLegacyTool({
    id: "apps.logs",
    action: "logs",
    legacyName: "apps_logs",
    description: "Recent log output for one managed application. Call apps.list first for valid ids.",
    properties: { ...propsOf("apps_logs"), app_id: { ...APP_ID, description: "Alias for id." } },
    mapArgs: (args) => {
      const id = pickStr(args, "id", "app_id");
      if (!id) throw new V3ActionError("MISSING_ARGUMENT", "mso_apps.logs needs { id or app_id }", { protocolError: true });
      return { id };
    },
  }),
  fromLegacyTool({
    id: "apps.power",
    action: "power",
    legacyName: "apps_power",
    description: "Start, stop, restart or back up one managed application. Use operation or power_action for the verb.",
    properties: {
      id: APP_ID,
      app_id: { ...APP_ID, description: "Alias for id." },
      operation: APP_ACTION,
      power_action: { ...APP_ACTION, description: "Alias for operation." },
    },
    mapArgs: (args) => {
      const id = pickStr(args, "id", "app_id");
      if (!id) throw new V3ActionError("MISSING_ARGUMENT", "mso_apps.power needs { id or app_id }", { protocolError: true });
      const operation = pickStr(args, "operation", "power_action");
      if (!operation) throw new V3ActionError("MISSING_ARGUMENT", "mso_apps.power needs { operation }", { protocolError: true });
      return { id, action: operation };
    },
  }),
  ...ARTCRAFT_V3_ACTIONS,
];

export const V3_APPS_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_apps",
  title: "Managed & ArtCraft Apps",
  description:
    "Manage host applications and the 20 local ArtCraft CLIs: list managed apps or ArtCraft catalog, inspect pure-code vs ArtCraft capabilities, install ArtCraft CLIs with exec scope, run typed edits/conversions/previews through the single-job RAM-guarded queue, and check/cancel jobs.",
  category: "apps",
  properties: unionProps(appsActions),
  actions: appsActions,
});

const browserActions: CapabilityActionSpec[] = [
  fromLegacyTool({
    id: "browser.status",
    action: "status",
    legacyName: "browser_status",
    description: "Return installed, running and autostart state of the persistent MSO Browser session. Credentials are never returned.",
    properties: propsOf("browser_status"),
    required: reqOf("browser_status"),
  }),
  fromLegacyTool({
    id: "browser.power",
    action: "power",
    legacyName: "browser_power",
    description: "Start or stop the persistent MSO Browser session. Starting holds a live logged-in profile, so stop it when finished.",
    properties: propsOf("browser_power"),
    required: reqOf("browser_power"),
  }),
  fromLegacyTool({
    id: "browser.capture",
    action: "capture",
    legacyName: "screen_capture",
    description: "Capture the authenticated MSO desktop as an image with a short-lived preview and download link.",
    properties: propsOf("screen_capture"),
    required: reqOf("screen_capture"),
  }),
];

export const V3_BROWSER_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_browser",
  title: "MSO Browser",
  description:
    "Control the human-facing MSO Browser, the persistent Camoufox/noVNC session. Check installed, running and autostart status; start or stop the session; and capture the authenticated MSO desktop as an image with a short-lived preview link. Viewer credentials are never returned. Power requires exec scope.",
  category: "browser",
  properties: unionProps(browserActions),
  actions: browserActions,
});
