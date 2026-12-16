import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { readRootList } from "@/lib/host/paths";
import { measureMemoryBudget } from "@/lib/artcraft/memory-budget";
import { ArtCraftPathError } from "@/lib/artcraft/paths";
import { executeArtCraftJob, listArtCraftJobs } from "@/lib/artcraft/service";

export async function GET(req: Request) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const jobs = await listArtCraftJobs({
    tenantId: sp.get("tenantId") ?? undefined,
    projectId: sp.get("projectId") ?? undefined,
  });
  const memory = await measureMemoryBudget();
  return MsoResponse.json({ jobs, memory });
}

export async function POST(req: Request) {
  if (!(await verifyAuth(req))) return MsoResponse.json({ error: "unauthorized" }, { status: 401 });
  const actor = (await getSessionActor()) ?? "operator";
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string" || !body.action.trim()) {
    return MsoResponse.json({ error: "action is required" }, { status: 400 });
  }
  try {
    const job = await executeArtCraftJob(
      {
        action: body.action.trim(),
        appId: typeof body.appId === "string" ? body.appId : undefined,
        inputPath: typeof body.inputPath === "string" ? body.inputPath : undefined,
        outputPath: typeof body.outputPath === "string" ? body.outputPath : undefined,
        params: body.params && typeof body.params === "object" && !Array.isArray(body.params)
          ? (body.params as Record<string, unknown>) : undefined,
        preferEngine: body.preferEngine === "pure-code" || body.preferEngine === "artcraft" ? body.preferEngine : undefined,
        fidelity: body.fidelity === "high" ? "high" : "standard",
        idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
        tenantId: typeof body.tenantId === "string" ? body.tenantId : undefined,
        projectId: typeof body.projectId === "string" ? body.projectId : undefined,
        timeoutMs: typeof body.timeoutMs === "number" ? Math.min(180_000, Math.max(1000, body.timeoutMs)) : undefined,
        actor,
      },
      { allowedRoots: readRootList() },
    );
    await audit({ action: "artcraft.execute", actor, target: `${job.appId ?? "pure-code"}:${job.action}`, ok: job.status === "completed" });
    return MsoResponse.json(job, { status: job.status === "blocked" ? 429 : 200 });
  } catch (err) {
    if (err instanceof ArtCraftPathError) {
      return MsoResponse.json({ error: err.message, code: err.code }, { status: err.code === "NOT_FOUND" ? 404 : 400 });
    }
    return MsoResponse.json({ error: err instanceof Error ? err.message : "ArtCraft execution failed" }, { status: 400 });
  }
}
