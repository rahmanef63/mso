import { browserAccess, changeBrowserAccess } from "@/lib/agent/browser-session";
import { AgentProfileError } from "@/lib/agent/profile-schema";
import { liveSessionAuthorized } from "@/lib/auth/live-authorization";
import { getSessionContext } from "@/lib/auth/require-session";
import { rateLimited } from "@/lib/host/limits-api";
import { MsoResponse } from "@/lib/http/mso-fetch";
import { readRequestJson, RequestBodyError } from "@/lib/security/request-body";

const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => MsoResponse.json({ error }, { status, headers });

async function asOwner(work: (principal: string) => Promise<unknown>): Promise<Response> {
  const context = await getSessionContext();
  if (!context?.session.device_id) return fail("unauthorized", 401);
  if (context.role !== "owner" || !(await liveSessionAuthorized(context.session, "owner"))) return fail("profile_owner_required", 403);
  try {
    return MsoResponse.json(await work(`web:${context.session.device_id}`), { headers });
  } catch (error) {
    if (error instanceof AgentProfileError || error instanceof RequestBodyError) return fail(error.message, error.status);
    return fail("browser_access_unavailable", 500);
  }
}

export const handleGetBrowserAccess = () => asOwner(browserAccess);

export const handlePostBrowserAccess = (req: Request) => asOwner(async (principal) => {
  const body = await readRequestJson(req, 16 * 1024);
  // Stopping is never rate limited; only new grants are.
  if ((body as { action?: unknown } | null)?.action === "grant" && rateLimited(`profile-browser:${principal}`, 20, 60_000)) throw new AgentProfileError("rate_limited", 429);
  await changeBrowserAccess(principal, body);
  return browserAccess(principal);
});
