import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { apiError } from "@/lib/host/request-api";
import { fileReadLimited, readFile } from "@/lib/host/fs-api";

export async function handleGetFsRead(req: Request): Promise<Response> {
  if (!(await verifyAuth(req)))
    return MsoResponse.json({ error: "unauthorized" }, { status: 401 });

  if (fileReadLimited(await getSessionActor())) {
    return MsoResponse.json({ error: "Too many read requests, slow down" }, { status: 429 });
  }

  const path = new URL(req.url).searchParams.get("path") ?? "~";
  try {
    return MsoResponse.json(await readFile(path));
  } catch (e) {
    return apiError("fs/read", e);
  }
}
