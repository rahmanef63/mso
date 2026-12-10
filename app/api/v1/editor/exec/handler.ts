import { MsoResponse } from "@/lib/http/mso-fetch";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionActor } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { fileStream, statReadable, readFile, writeFile } from "@/lib/host/fs-api";
import { rateLimited } from "@/lib/host/limits-api";
import { apiError, HostError } from "@/lib/host/request-api";
import {
  blankDoc,
  buildDocFromImage,
  imageSize,
  isDoc,
  runCommands,
  HEADLESS_TOOLS,
  type Doc,
  type Invocation,
} from "@/lib/image-editor/server";

// In-place file edit, atomic server-side. If the file EXISTS it must be a
// valid doc (never clobber a non-doc file); only a MISSING file (ENOENT) is seeded.

const EDITOR_EXEC_MAX = 60;
const EDITOR_EXEC_WINDOW_MS = 60_000;

type Body = {
  doc?: Doc;
  path?: string;
  image?: string;
  imagePath?: string;
  open?: boolean;
  name?: string;
  commands?: Invocation[];
};

const rawUrl = (path: string) => "/api/v1/fs/raw?path=" + encodeURIComponent(path);
const bad = (error: string, status = 400) => MsoResponse.json({ error }, { status });

async function docFromImagePath(path: string, name?: string): Promise<{ doc: Doc; fallback?: boolean }> {
  const info = await statReadable(path);
  const end = Math.min(info.size - 1, 262143);
  const chunks: Buffer[] = [];
  for await (const c of fileStream(info.handle, 0, Math.max(0, end))) chunks.push(c as Buffer);
  const { width, height, fallback } = imageSize(Buffer.concat(chunks));
  return { doc: buildDocFromImage(rawUrl(info.path), { name, width, height }), fallback };
}

export async function handleGetEditorExec(req: Request): Promise<Response> {
  if (!(await verifyAuth(req))) return bad("unauthorized", 401);
  return MsoResponse.json({ tools: HEADLESS_TOOLS });
}

export async function handlePostEditorExec(req: Request): Promise<Response> {
  if (!(await verifyAuth(req))) return bad("unauthorized", 401);

  const actor = await getSessionActor();
  if (rateLimited(`editor.exec:${actor ?? "anon"}`, EDITOR_EXEC_MAX, EDITOR_EXEC_WINDOW_MS)) {
    audit({ action: "fs.write", actor, ok: false, detail: "editor.exec: rate-limited" });
    return MsoResponse.json({ error: "Too many editor requests, slow down" }, { status: 429 });
  }

  let body: Body;
  try {
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("invalid json");
    body = raw as Body;
  } catch {
    return bad("invalid json");
  }
  if (body.path !== undefined && typeof body.path !== "string") return bad("invalid path");
  if (body.commands !== undefined && !Array.isArray(body.commands)) return bad("commands must be an array");

  try {
    let doc: Doc;
    let fallback: boolean | undefined;

    if (body.path) {
      let existing: string | null = null;
      try {
        existing = await readFile(body.path);
      } catch (err) {
        if (err instanceof HostError || (err as NodeJS.ErrnoException)?.code !== "ENOENT") {
          throw err;
        }
        existing = null;
      }
      if (existing !== null) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(existing);
        } catch {
          audit({ action: "fs.write", actor, target: body.path, ok: false, detail: "editor.exec: non-JSON target" });
          return bad(`"${body.path}" exists but is not JSON: refusing to overwrite`);
        }
        if (!isDoc(parsed)) {
          audit({ action: "fs.write", actor, target: body.path, ok: false, detail: "editor.exec: non-doc target" });
          return bad(`"${body.path}" is not an editor document: refusing to overwrite`);
        }
        doc = parsed;
      } else {
        ({ doc, fallback } = body.imagePath
          ? await docFromImagePath(body.imagePath, body.name)
          : { doc: blankDoc() });
      }
    } else if (body.imagePath && (body.open || !body.doc)) {
      ({ doc, fallback } = await docFromImagePath(body.imagePath, body.name));
    } else if (body.image && (body.open || !body.doc)) {
      doc = buildDocFromImage(body.image, { name: body.name });
    } else if (body.doc) {
      if (!isDoc(body.doc)) return bad("body.doc is not a valid editor document");
      doc = body.doc;
    } else {
      doc = blankDoc();
    }

    const commands = body.commands ?? [];
    const { doc: out, results } = await runCommands(doc, commands);
    if (body.path) await writeFile(body.path, JSON.stringify(out));

    audit({
      action: "fs.write",
      actor,
      target: body.path,
      ok: true,
      detail: body.path ? "editor.exec.write" : "editor.exec",
      meta: { commands: commands.length, written: Boolean(body.path) },
    });

    return MsoResponse.json({
      doc: out,
      results,
      ...(body.path ? { written: body.path } : {}),
      ...(fallback ? { dimsFallback: true } : {}),
    });
  } catch (e) {
    audit({ action: "fs.write", actor, target: body.path, ok: false, detail: `editor.exec: ${String(e)}` });
    return apiError("editor/exec", e);
  }
}
