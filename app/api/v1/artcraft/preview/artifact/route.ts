import { promises as fs } from "node:fs";
import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { ArtCraftPathError, normalizeScope } from "@/lib/artcraft/paths";
import { resolveArtCraftPreviewArtifact } from "@/lib/artcraft/preview-service";

export async function GET(req: Request) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const key = sp.get("key")?.trim() ?? "";
  const file = sp.get("file")?.trim() ?? "";
  if (!key || !file) return MsoResponse.json({ error: "key and file are required" }, { status: 400 });
  try {
    const scope = normalizeScope(sp.get("tenantId") ?? undefined, sp.get("projectId") ?? undefined);
    const resolved = await resolveArtCraftPreviewArtifact(scope, key, file);
    if (!resolved) return MsoResponse.json({ error: "artifact not found or unauthorized" }, { status: 404 });
    const data = await fs.readFile(resolved.fullPath);
    const headers: Record<string, string> = {
      "content-type": resolved.mimeType,
      "content-length": String(data.byteLength),
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
    };
    if (resolved.mimeType.includes("svg") || resolved.mimeType.includes("html")) {
      headers["content-security-policy"] = "sandbox";
    }
    return new Response(new Uint8Array(data), { status: 200, headers });
  } catch (err) {
    if (err instanceof ArtCraftPathError) return MsoResponse.json({ error: err.message }, { status: 400 });
    return MsoResponse.json({ error: "artifact read failed" }, { status: 500 });
  }
}
