import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { readRootList } from "@/lib/host/paths";
import { ArtCraftPathError } from "@/lib/artcraft/paths";
import { getOrGenerateUniversalPreview } from "@/lib/artcraft/preview-service";

export async function GET(req: Request) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const targetPath = sp.get("path")?.trim() ?? "";
  if (!targetPath) return MsoResponse.json({ error: "path required" }, { status: 400 });
  const generate = sp.get("generate") === "1" || sp.get("generate") === "true";
  try {
    const payload = await getOrGenerateUniversalPreview({
      path: targetPath,
      tenantId: sp.get("tenantId") ?? undefined,
      projectId: sp.get("projectId") ?? undefined,
      revision: sp.get("revision") ?? undefined,
      generate,
      allowedRoots: readRootList(),
    });
    return MsoResponse.json(payload);
  } catch (err) {
    if (err instanceof ArtCraftPathError) {
      return MsoResponse.json({ error: err.message, code: err.code }, { status: err.code === "NOT_FOUND" ? 404 : 400 });
    }
    return MsoResponse.json({ error: err instanceof Error ? err.message : "Preview failed" }, { status: 400 });
  }
}
