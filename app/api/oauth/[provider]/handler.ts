import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { readRequestJson } from "@/lib/security/request-body";
import { requireSession } from "@/lib/auth/require-session";
import { writeConfig, writeOAuthBundle } from "@/lib/config/store";
import { errorMessage } from "@/lib/host/error-message";
import { codexStart, codexPoll, codexModels, CODEX } from "@/lib/ai/oauth/codex";
import { setFlow, getFlow, clearFlow } from "@/lib/ai/oauth/flow-state";

// OAuth "sign in with…" for subscription providers. POST { action:"start"|"poll" }.
// Only OpenAI (Codex device-code) is wired today; others return not-supported.
// Session-gated; the token bundle lands in the 0600 host config file.
// Connecting credentials is intentionally separate from choosing the active runtime:
// callers must send select:true on the successful poll to switch Alfa immediately.

export async function handlePostOAuth(req: MsoRequest, ctx: { params: Promise<{ provider: string }> }): Promise<Response> {
  if (!(await requireSession("owner"))) return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { provider } = await ctx.params;
  let body: { action?: string; select?: boolean };
  try {
    body = await readRequestJson(req, 16 * 1024);
  } catch {
    return MsoResponse.json({ error: "bad_request" }, { status: 400 });
  }

  if (provider !== "openai") {
    return MsoResponse.json({ error: `${provider} OAuth is not supported yet` }, { status: 400 });
  }

  const SLUG = "openai-codex";
  try {
    switch (body.action) {
      case "start": {
        const { deviceAuthId, userCode, intervalMs } = await codexStart();
        setFlow(SLUG, { deviceAuthId, userCode });
        return MsoResponse.json({ verificationUrl: CODEX.verificationUrl, userCode, intervalMs });
      }
      case "poll": {
        const flow = getFlow(SLUG);
        if (!flow?.deviceAuthId || !flow.userCode) return MsoResponse.json({ error: "no_flow" }, { status: 400 });
        const res = await codexPoll(flow.deviceAuthId, flow.userCode);
        if ("pending" in res) return MsoResponse.json({ pending: true });
        clearFlow(SLUG);
        await writeOAuthBundle(SLUG, res.bundle);
        const models = await codexModels(res.bundle);
        // The account's own first model. No literal fallback — account-scoped
        // Codex availability changes over time and stale literals can be rejected.
        const model = models[0] ?? "";
        const selected = body.select === true;
        if (selected) await writeConfig({ provider: SLUG, model });
        return MsoResponse.json({ ok: true, slug: SLUG, model, selected });
      }
      default:
        return MsoResponse.json({ error: "bad_action" }, { status: 400 });
    }
  } catch (e) {
    return MsoResponse.json({ error: errorMessage(e) }, { status: 502 });
  }
}
