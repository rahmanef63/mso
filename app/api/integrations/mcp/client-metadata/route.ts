import { MsoResponse } from "@/lib/http/mso-fetch";
import { mcpClientDocument } from "@/lib/infra/mcp-oauth-flow";

/** Public on purpose: an authorization server reads this address to learn who is asking to sign in. */
export async function GET() {
  try { return MsoResponse.json(mcpClientDocument(), { headers: { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } }); }
  catch { return MsoResponse.json({ error: "public_https_origin_required" }, { status: 404, headers: { "Cache-Control": "no-store" } }); }
}
