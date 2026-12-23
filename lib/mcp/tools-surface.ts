import { randomUUID } from "node:crypto";
import { isGoogleProvider } from "@/lib/infra/google-native-config";
import { SETUP_METHOD_IDS } from "@/lib/infra/setup-guidance";
import { IntegrationError, metadataOnly } from "@/lib/infra/identity";
import { selectionFrom, safeActionInput } from "@/lib/infra/connection-dispatch";
import { integrationSnapshot } from "@/lib/infra/connection-service";
import { openIntegrationSetup } from "@/lib/infra/setup-capability";
import { INFRA_PROVIDER_IDS } from "@/lib/infra/types";
import { ENVIRONMENT_OPERATIONS, isEnvironmentSetup } from "@/lib/infra/provider-operation-contract";
import { MSO_ORIGIN } from "./ui-config";
import { type McpTool, S, str, opt, READ_ONLY, mcpDirect } from "./tool-kit";
import { MSO_PAGE_URI } from "./ui-surface";
import { publicSurfaceApps, resolveSurfaceRoute, type ResolvedSurface } from "./surface-catalog";

const APP_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string" }, title: { type: "string" }, description: { type: "string" }, origin: { type: "string" },
    startPath: { type: "string" }, renderer: { type: "string", enum: ["iframe", "remote"] },
    presentation: { type: "string", enum: ["inline", "fullscreen", "pip"] },
    environment: { type: "string", enum: ["development", "preview", "production", "other"] }, reason: { type: "string" }, project: { type: "string" },
  },
  required: ["id", "title", "description", "origin", "startPath", "renderer", "presentation", "environment"],
  additionalProperties: false,
} as const;

export const PAGE_OUTPUT = {
  type: "object",
  properties: {
    route: { type: "string" }, kind: { type: "string", enum: ["home", "monitor", "project", "diff", "browser", "app", "integrations", "sessions", "assets"] },
    title: { type: "string" }, openPath: { type: "string" }, project: { type: "string" }, sha: { type: "string" },
    setup: { type: "object" }, integrations: {type:"object"},
    app: { type: "object" }, catalog: { type: "array", items: APP_SCHEMA },
  },
  required: ["route", "kind", "title", "openPath", "catalog"],
  additionalProperties: false,
} as const;

const PAGE_INPUT = S({
  route: { type: "string", minLength: 1, maxLength: 1024, description: "MSO Page route. External URLs are rejected." },
  project: { type: "string", description: "Project id/path/name for project/diff/assets, or exact reviewed project value for /apps/<id>." },
  sha: { type: "string", description: "Optional commit SHA for /diff." },
}, ["route"]);

function publicResolved(resolved: ResolvedSurface): Record<string, unknown> {
  const { app, ...rest } = resolved;
  if (!app) return rest;
  const { sandbox: _sandbox, externalAuthPath: _externalAuthPath, ...safeApp } = app;
  return { ...rest, app: safeApp };
}

const renderPage = async (input:Record<string,unknown>) => {
  const resolved=publicResolved(await resolveSurfaceRoute(str(input,"route"),{project:opt(input,"project"),sha:opt(input,"sha")}));
  return {...resolved,catalog:await publicSurfaceApps(),...(resolved.kind==="integrations"?{integrations:await integrationSnapshot()}: {})};
};

const environmentSchema = {
  type: "object", additionalProperties: false, required: ["operation", "arguments", "confirm"],
  properties: {
    operation: { type: "string", enum: [...ENVIRONMENT_OPERATIONS] },
    confirm: { type: "boolean" },
    arguments: {
      type: "object", additionalProperties: false, required: ["key"],
      properties: {
        key: { type: "string", maxLength: 128 },
        deploymentName: { type: "string", maxLength: 63 },
        project: { type: "string", maxLength: 200 },
        teamId: { type: "string", maxLength: 200 },
        target: { type: "string", enum: ["production", "preview"] },
      },
    },
  },
};

export async function privateSetupPage(input: Record<string, unknown>, principal: string, fromExecute = false) {
  metadataOnly(safeActionInput(input));
  const env = input.environment;
  let purpose;
  if (env !== undefined) {
    if (!env || typeof env !== "object" || Array.isArray(env) || input.method !== undefined ||
        Object.keys(env).some(k => !["operation", "arguments", "confirm"].includes(k))) throw new IntegrationError("invalid_environment_setup");
    const { operation, arguments: args, confirm } = env as Record<string, unknown>;
    if (!isEnvironmentSetup(operation)) throw new IntegrationError("invalid_environment_setup");
    purpose = { operation, arguments: args, confirm };
  }
  const grant = await openIntegrationSetup(str(input, "provider"), principal, opt(input, "method"), selectionFrom(input), purpose);
  // Public correlation only. It cannot authorize a request or identify the credential.
  // The host may deliver the Page and its private metadata in separate events.
  const formId = randomUUID();
  const output = { route: "/integrations", kind: "integrations", title: "Integrations", openPath: "/integrations",
    catalog: await publicSurfaceApps(), setup: { ...grant.setup, formId }, ...(fromExecute ? { result: { privateSetupRequired: true } } : {}) };
  const message = purpose
    ? "Check the destination and enter the environment value only in the private form. If it is unavailable, use integration_setup_open with the same selection and environment { operation, arguments, confirm }."
    : "Secure " + grant.setup.title + " setup opened. Enter the credential in the form, never in chat.";
  return mcpDirect([{ type: "text", text: message }], false, output, {
    ...(fromExecute ? { ui: { resourceUri: MSO_PAGE_URI }, "ui/resourceUri": MSO_PAGE_URI } : {}),
    integrationSetup: { formId, token: grant.token, endpoint: MSO_ORIGIN + "/api/integrations/setup" },
  });
}

export const SURFACE_TOOLS: McpTool[] = [
  {
    name: "integration_setup_open",
    title: "Private Setup",
    description: "Open the private MSO credential form. For a one-time environment write, supply environment { operation, arguments, confirm:true } with destination metadata only. Requires write scope. The user enters a key directly in the form, which sends it only to the MSO HTTPS server for validation and owner-only storage. Never pass credentials in tool arguments or chat. The provider-bound session expires after ten minutes and is consumed after a successful save. MSO needs no external credential plugin. Composio project and organization keys use different methods. Native Google OAuth app setup stores client configuration only; Google account consent uses the native browser authorization flow.",
    chatgptDescription: "Open private credential setup.",
    scope: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false, idempotentHint: false },
    audit: { action: "infra.write", targetArg: "provider" },
    limit: { key: "integration.setup", max: 10, windowMs: 60_000 },
    inputSchema: S({ environment: environmentSchema, user:{type:"string",maxLength:64},connection:{type:"string",maxLength:64}, provider: { type: "string", enum: INFRA_PROVIDER_IDS.filter(provider => !isGoogleProvider(provider)) }, method: { type: "string", enum: SETUP_METHOD_IDS.filter(method => method !== "oauth2" && method !== "none"), description: "Must match this connection; omitted uses its stored auth method. Omit it for OAuth and open-server connections." } }, ["user","provider","connection"]),
    outputSchema: PAGE_OUTPUT,
    meta: {
      ui: { resourceUri: MSO_PAGE_URI, visibility: ["model", "app"] },
      "ui/resourceUri": MSO_PAGE_URI,
      "openai/widgetAccessible": true,
      "openai/toolInvocation/invoking": "Opening setup…",
      "openai/toolInvocation/invoked": "Setup opened",
    },
    run: async (input, context) => privateSetupPage(input, context.principal ?? context.actor ?? ""),
  },
  {
    name: "mso_surface_apps_list",
    title: "List MSO Page Apps",
    description: "List the server-owned catalog of development or production apps available from the ChatGPT MSO Page. The model cannot add URLs or HTML. Reviewed iframe apps render sandboxed previews; remote apps retain a browser handoff. Use the returned project identity when opening a project demo.",
    chatgptDescription: "List reviewed apps available from the ChatGPT MSO Page. Use renderer, project, origin and startPath to choose a sandboxed demo or remote-browser handoff.",
    scope: "read", annotations: READ_ONLY,
    inputSchema: S({}),
    outputSchema: { type: "object", properties: { apps: { type: "array", items: APP_SCHEMA } }, required: ["apps"], additionalProperties: false },
    run: async () => ({ apps: await publicSurfaceApps() }),
  },
  {
    name: "render_mso_page",
    title: "Render MSO Page",
    description: "Render the full MSO Page MCP App for multi-step native operator views or registry-backed external app handoff. Use an MSO-style route such as /, /integrations, /monitor, /project, /diff, /sessions, /assets, /browser, or /apps/<reviewed-app-id>. For project/diff views pass project separately. This tool never accepts raw HTML or arbitrary external URLs; external apps are resolved from the server-owned registry, embedded only when renderer=iframe, otherwise handed to the browser.",
    chatgptDescription: "Use MSO Page for multi-step tasks. Let the user choose fullscreen. Native routes: /, /integrations, /monitor, /project, /diff, /sessions, /assets, /browser; configured app route: /apps/<configured-app-id>. Raw HTML and arbitrary URLs are rejected.",
    scope: "read", annotations: READ_ONLY,
    inputSchema: PAGE_INPUT,
    outputSchema: PAGE_OUTPUT,
    meta: {
      ui: { resourceUri: MSO_PAGE_URI, visibility: ["model", "app"] },
      "ui/resourceUri": MSO_PAGE_URI,
      "openai/toolInvocation/invoking": "Opening MSO Page…",
      "openai/toolInvocation/invoked": "MSO Page opened",
      "openai/widgetAccessible": true,
    },
    run: renderPage,
  },
  {
    name: "render_mso_surface",
    title: "MSO Surface (Compatibility)",
    description: "Compatibility alias for older MSO Page widgets. New model calls must use render_mso_page.",
    chatgptDescription: "Compatibility-only app bridge for a cached MSO Surface. Use render_mso_page for new user-visible pages.",
    scope: "read", annotations: READ_ONLY,
    inputSchema: PAGE_INPUT,
    outputSchema: PAGE_OUTPUT,
    meta: {
      ui: { visibility: ["app"] },
      "openai/widgetAccessible": true,
    },
    run: renderPage,
  },
];
