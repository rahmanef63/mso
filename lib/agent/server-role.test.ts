import { describe, expect, it } from "vitest";
import { requiredRoleForRequest } from "./server";

const req = (method: string, path: string) => new Request(`https://mso.example${path}`, { method });

describe("host API role policy", () => {
  it("allows only explicit viewer reads and fails every unknown route up to owner", () => {
    for (const path of [
      "/api/v1/fs/list",
      "/api/v1/apps",
      "/api/v1/stock/search",
      "/api/v1/sys/stats",
      "/api/v1/sys/processes",
      "/api/v1/temp-share/abc",
    ]) expect(requiredRoleForRequest(req("GET", path)), path).toBe("viewer");
    expect(requiredRoleForRequest(req("GET", "/api/v1/future-feature"))).toBe("owner");
    expect(requiredRoleForRequest(req("GET", "/api/v1/memory-graph"))).toBe("owner");
    expect(requiredRoleForRequest(req("GET", "/api/v1/sys/stats-private"))).toBe("owner");
    expect(requiredRoleForRequest(req("GET", "/api/v1/sys/services-private"))).toBe("owner");
    expect(requiredRoleForRequest(req("POST", "/api/v1/future-feature"))).toBe("owner");
    expect(requiredRoleForRequest(req("DELETE", "/api/v1/fs/delete"))).toBe("owner");
  });

  it("keeps shells, ai-usage, audit, cleanup and self-update owner-only on every verb", () => {
    for (const path of [
      "/api/v1/exec/run",
      "/api/v1/editor/exec",
      "/api/v1/term/stream",
      "/api/v1/sys/ai-usage",
      "/api/v1/sys/audit",
      "/api/v1/sys/cleanup",
      "/api/v1/sys/update",
    ]) expect(requiredRoleForRequest(req("GET", path))).toBe("owner");
  });

  it("gives operators only the bounded operational surfaces", () => {
    expect(requiredRoleForRequest(req("GET", "/api/v1/camoufox/service"))).toBe("operator");
    // Bot desktops are another app's live screen and lifecycle, never a viewer read.
    for (const [method, path] of [
      ["GET", "/api/v1/desktop/containers"],
      ["GET", "/api/v1/desktop/screenshot"],
      ["POST", "/api/v1/desktop/lifecycle"],
    ] as const) expect(requiredRoleForRequest(req(method, path)), path).toBe("operator");
    // The prefix is deliberate: the whole family is operator, and a sibling feature
    // is not swept in by accident.
    expect(requiredRoleForRequest(req("GET", "/api/v1/desktop-adjacent"))).toBe("owner");
    expect(requiredRoleForRequest(req("POST", "/api/v1/managed-apps/openclaw"))).toBe("operator");
    expect(requiredRoleForRequest(req("GET", "/api/v1/managed-apps/openclaw/logs"))).toBe("operator");
    expect(requiredRoleForRequest(req("GET", `/api/v1/managed-apps/openclaw/jobs/${"a".repeat(24)}`))).toBe("operator");
    expect(requiredRoleForRequest(req("DELETE", `/api/v1/managed-apps/openclaw/jobs/${"a".repeat(24)}`))).toBe("owner");
    expect(requiredRoleForRequest(req("DELETE", "/api/v1/managed-apps/openclaw/jobs/not-a-job-id"))).toBe("operator");
    expect(requiredRoleForRequest(req("POST", "/api/v1/managed-apps/openclaw/update"))).toBe("owner");
    expect(requiredRoleForRequest(req("POST", "/api/v1/managed-apps/openclaw/install"))).toBe("owner");
    // Terminal/shell-bearing managed apps require owner for dashboard tickets and proxy routes.
    for (const app of ["t3", "hermes", "orca", "openclaw", "unknown-app"]) {
      expect(requiredRoleForRequest(req("GET", `/api/v1/managed-apps/${app}/session`)), app).toBe("owner");
      expect(requiredRoleForRequest(req("GET", `/api/v1/managed-apps/${app}/proxy`)), app).toBe("owner");
      expect(requiredRoleForRequest(req("GET", `/api/v1/managed-apps/${app}/proxy/terminal`)), app).toBe("owner");
    }
    // Non-terminal managed apps stay accessible to operators.
    for (const app of ["9router", "n8n"]) {
      expect(requiredRoleForRequest(req("GET", `/api/v1/managed-apps/${app}/session`)), app).toBe("operator");
      expect(requiredRoleForRequest(req("GET", `/api/v1/managed-apps/${app}/proxy/workflows`)), app).toBe("operator");
    }
  });

  it("treats service inventory and package visibility as reads, actions/logs as operator", () => {
    expect(requiredRoleForRequest(req("GET", "/api/v1/sys/services"))).toBe("viewer");
    expect(requiredRoleForRequest(req("POST", "/api/v1/sys/services"))).toBe("operator");
    expect(requiredRoleForRequest(req("GET", "/api/v1/sys/services/logs"))).toBe("operator");
    expect(requiredRoleForRequest(req("GET", "/api/v1/sys/packages"))).toBe("viewer");
  });

  // The slice resource report names the owner's own cost profile and has no
  // tenant/org dimension, so it must stay owner. It is intentionally absent from
  // VIEWER_READ_PATHS: adding it there would quietly publish it to every role.
  it("keeps the slice resource report owner-only", () => {
    expect(requiredRoleForRequest(req("GET", "/api/v1/sys/slice-resources"))).toBe("owner");
  });

  it("enforces fail-closed viewer, operator, and owner boundaries for artcraft routes", () => {
    for (const p of [
      "/api/v1/artcraft",
      "/api/v1/artcraft/capabilities",
      "/api/v1/artcraft/jobs",
      "/api/v1/artcraft/jobs/job_123",
      "/api/v1/artcraft/preview?path=/tmp/a.png",
      "/api/v1/artcraft/preview/artifact?key=abc&file=out.png",
    ]) expect(requiredRoleForRequest(req("GET", p)), p).toBe("viewer");
    expect(requiredRoleForRequest(req("GET", "/api/v1/artcraft/preview?path=/tmp/a.psd&generate=1"))).toBe("operator");
    expect(requiredRoleForRequest(req("POST", "/api/v1/artcraft/jobs"))).toBe("operator");
    expect(requiredRoleForRequest(req("DELETE", "/api/v1/artcraft/jobs/job_123"))).toBe("operator");
    expect(requiredRoleForRequest(req("POST", "/api/v1/artcraft/install"))).toBe("owner");
    expect(requiredRoleForRequest(req("POST", "/api/v1/artcraft/unknown"))).toBe("owner");
  });
});
