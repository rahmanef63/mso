import { MsoRequest } from "@/lib/http/mso-fetch";
import { handleWorkflowWebhook } from "./route-handler";

type HookContext = { params: Promise<{ hook: string[] }> };
// Next requires the handler to be exported under its HTTP verb name, so the five
// verbs are declared explicitly rather than generated: a computed export would
// satisfy the type checker but Next's route manifest reads the module statically.
export const GET = (req: MsoRequest, ctx: HookContext) => handleWorkflowWebhook(req, ctx);
export const POST = (req: MsoRequest, ctx: HookContext) => handleWorkflowWebhook(req, ctx);
export const PUT = (req: MsoRequest, ctx: HookContext) => handleWorkflowWebhook(req, ctx);
export const PATCH = (req: MsoRequest, ctx: HookContext) => handleWorkflowWebhook(req, ctx);
export const DELETE = (req: MsoRequest, ctx: HookContext) => handleWorkflowWebhook(req, ctx);
