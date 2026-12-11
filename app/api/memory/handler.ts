import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { requireSession } from "@/lib/auth/require-session";
import { listMemories, addMemory, removeMemory } from "@/lib/agent/legacy-owner-memory";

// Alfa's cross-session memory (facts recalled into the system prompt). Session-gated.
//   GET → list · POST { text } → add · DELETE ?id=<id> → remove

export async function handleGetMemory(): Promise<Response> {
  if (!(await requireSession("owner"))) return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  return MsoResponse.json({ memories: await listMemories() });
}

export async function handlePostMemory(req: MsoRequest): Promise<Response> {
  if (!(await requireSession("owner"))) return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: { text?: string };
  try {
    body = await req.json();
  } catch {
    return MsoResponse.json({ error: "bad_request" }, { status: 400 });
  }
  if (!body.text?.trim()) return MsoResponse.json({ error: "text required" }, { status: 400 });
  return MsoResponse.json({ ok: true, memory: await addMemory(body.text) });
}

export async function handleDeleteMemory(req: MsoRequest): Promise<Response> {
  if (!(await requireSession("owner"))) return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = req.msoUrl.searchParams.get("id");
  if (!id) return MsoResponse.json({ error: "id required" }, { status: 400 });
  await removeMemory(id);
  return MsoResponse.json({ ok: true });
}
