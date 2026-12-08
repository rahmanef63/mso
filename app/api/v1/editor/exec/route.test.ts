import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostError } from "@/lib/host/host-error";

const mocks = vi.hoisted(() => ({
  verifyAuth: vi.fn(async () => true),
  getSessionActor: vi.fn(async () => "device-editor"),
  rateLimited: vi.fn(() => false),
  audit: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}));

vi.mock("@/lib/agent/server", () => ({
  verifyAuth: mocks.verifyAuth,
}));
vi.mock("@/lib/auth/require-session", () => ({
  getSessionActor: mocks.getSessionActor,
}));
vi.mock("@/lib/host/limits-api", () => ({
  rateLimited: mocks.rateLimited,
}));
vi.mock("@/lib/host/audit-api", () => ({
  audit: mocks.audit,
}));
vi.mock("@/lib/host/fs-api", () => ({
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
  statReadable: vi.fn(),
  fileStream: vi.fn(),
}));

import { GET, POST } from "./route";
import { HEADLESS_TOOLS } from "@/lib/image-editor/server";

function makeReq(url: string, method = "GET", body?: unknown): Request {
  return new Request(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: typeof body === "string" ? body : body ? JSON.stringify(body) : undefined,
  });
}

function enoent(): NodeJS.ErrnoException {
  return Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verifyAuth.mockResolvedValue(true);
  mocks.getSessionActor.mockResolvedValue("device-editor");
  mocks.rateLimited.mockReturnValue(false);
  mocks.readFile.mockRejectedValue(enoent());
  mocks.writeFile.mockResolvedValue(undefined);
});

describe("GET /api/v1/editor/exec", () => {
  it("refuses unauthenticated requests", async () => {
    mocks.verifyAuth.mockResolvedValue(false);
    const res = await GET(makeReq("https://mso.example/api/v1/editor/exec"));
    expect(res.status).toBe(401);
  });

  it("returns available headless tools", async () => {
    const res = await GET(makeReq("https://mso.example/api/v1/editor/exec"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tools: HEADLESS_TOOLS });
  });
});

describe("POST /api/v1/editor/exec", () => {
  it("refuses unauthenticated requests", async () => {
    mocks.verifyAuth.mockResolvedValue(false);
    const res = await POST(makeReq("https://mso.example/api/v1/editor/exec", "POST", {}));
    expect(res.status).toBe(401);
  });

  it("returns 429 when rate limited and audits denial", async () => {
    mocks.rateLimited.mockReturnValue(true);
    const res = await POST(makeReq("https://mso.example/api/v1/editor/exec", "POST", { path: "/tmp/doc.json" }));
    expect(res.status).toBe(429);
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "fs.write",
      actor: "device-editor",
      ok: false,
      detail: "editor.exec: rate-limited",
    }));
  });

  it("returns 400 on malformed, non-object, or mistyped json payloads", async () => {
    const res = await POST(makeReq("https://mso.example/api/v1/editor/exec", "POST", "{invalid-json"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid json" });

    const nullRes = await POST(makeReq("https://mso.example/api/v1/editor/exec", "POST", "null"));
    expect(nullRes.status).toBe(400);
    expect(await nullRes.json()).toEqual({ error: "invalid json" });

    const badPathRes = await POST(makeReq("https://mso.example/api/v1/editor/exec", "POST", { path: 123 }));
    expect(badPathRes.status).toBe(400);
    expect(mocks.writeFile).not.toHaveBeenCalled();

    const badCmdsRes = await POST(makeReq("https://mso.example/api/v1/editor/exec", "POST", { commands: "not-array" }));
    expect(badCmdsRes.status).toBe(400);
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it("executes commands on a new blank doc when no doc exists", async () => {
    const res = await POST(
      makeReq("https://mso.example/api/v1/editor/exec", "POST", {
        commands: [{ name: "doc.resize", args: { width: 500, height: 500 } }],
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.doc.width).toBe(500);
    expect(data.doc.height).toBe(500);
    expect(data.results).toHaveLength(1);
    expect(data.results[0]).toEqual({ name: "doc.resize", ok: true, result: "canvas → 500x500" });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "fs.write", actor: "device-editor", ok: true }));
  });

  it("creates a new document when readFile reports ENOENT", async () => {
    mocks.readFile.mockRejectedValue(enoent());
    const res = await POST(
      makeReq("https://mso.example/api/v1/editor/exec", "POST", {
        path: "/tmp/new-doc.json",
        commands: [{ name: "doc.resize", args: { width: 640, height: 480 } }],
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.writeFile).toHaveBeenCalledWith("/tmp/new-doc.json", expect.stringContaining('"width":640'));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "fs.write",
      actor: "device-editor",
      target: "/tmp/new-doc.json",
      ok: true,
    }));
  });

  it("fails closed without overwriting on non-ENOENT read errors (>5 MiB, symlink, roots, EACCES, generic)", async () => {
    const cases: Array<{ err: Error; status: number }> = [
      { err: new HostError("File too large to read (max 5 MiB)"), status: 400 },
      { err: new HostError("Path outside readable roots"), status: 400 },
      { err: new HostError("Refusing symlink file"), status: 400 },
      { err: Object.assign(new Error("EACCES"), { code: "EACCES" }), status: 403 },
      { err: new Error("ENOENT"), status: 500 },
    ];
    for (const { err, status } of cases) {
      mocks.writeFile.mockClear();
      mocks.audit.mockClear();
      mocks.readFile.mockRejectedValueOnce(err);
      const res = await POST(makeReq("https://mso.example/api/v1/editor/exec", "POST", { path: "/tmp/protected.bin" }));
      expect(res.status).toBe(status);
      expect(mocks.writeFile).not.toHaveBeenCalled();
      expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
        action: "fs.write",
        actor: "device-editor",
        target: "/tmp/protected.bin",
        ok: false,
      }));
    }
  });

  it("refuses to overwrite a path containing non-JSON", async () => {
    mocks.readFile.mockResolvedValue("not-json-content");
    const res = await POST(
      makeReq("https://mso.example/api/v1/editor/exec", "POST", { path: "/tmp/not-doc.txt" }),
    );
    expect(res.status).toBe(400);
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({
      error: `"/tmp/not-doc.txt" exists but is not JSON: refusing to overwrite`,
    });
  });

  it("refuses to overwrite a path containing JSON that is not an editor doc", async () => {
    mocks.readFile.mockResolvedValue(JSON.stringify({ someKey: "not an editor doc" }));
    const res = await POST(
      makeReq("https://mso.example/api/v1/editor/exec", "POST", { path: "/tmp/package.json" }),
    );
    expect(res.status).toBe(400);
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({
      error: `"/tmp/package.json" is not an editor document: refusing to overwrite`,
    });
  });

  it("reads, mutates and writes an existing document with audit logging", async () => {
    const { blankDoc } = await import("@/lib/image-editor/server");
    const existingDoc = blankDoc(400, 300);
    mocks.readFile.mockResolvedValue(JSON.stringify(existingDoc));
    const res = await POST(
      makeReq("https://mso.example/api/v1/editor/exec", "POST", {
        path: "/tmp/project.doc.json",
        commands: [{ name: "doc.resize", args: { width: 800, height: 600 } }],
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.writeFile).toHaveBeenCalledWith("/tmp/project.doc.json", expect.stringContaining('"width":800'));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "fs.write",
      actor: "device-editor",
      target: "/tmp/project.doc.json",
      ok: true,
    }));
    const body = await res.json();
    expect(body.written).toBe("/tmp/project.doc.json");
    expect(body.doc.width).toBe(800);
    expect(body.doc.height).toBe(600);
  });
});
