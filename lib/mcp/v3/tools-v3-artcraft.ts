// Typed ArtCraft V3 capability actions mounted on mso_apps (preserves 20-tool public MCP limit).
import { allows } from "@/lib/capabilities/scope";
import { v3Ok, V3ActionError } from "@/lib/capabilities/response";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import { readRootList } from "@/lib/host/paths";
import { getOrGenerateUniversalPreview } from "@/lib/artcraft/preview-service";
import {
  cancelArtCraftJob,
  executeArtCraftJob,
  getArtCraftJob,
  inspectArtCraftCapabilities,
  installArtCraft,
  listArtCraftCatalog,
  listArtCraftJobs,
} from "@/lib/artcraft/service";
import type { ArtCraftPriority } from "@/lib/artcraft/types";

const PRIORITIES = new Set<ArtCraftPriority>(["P0", "P1", "P2", "P3", "P4", "P5"]);
const optStr = (args: Record<string, unknown>, key: string): string | undefined =>
  typeof args[key] === "string" && args[key].trim() ? args[key].trim() : undefined;

export const ARTCRAFT_V3_ACTIONS: readonly CapabilityActionSpec[] = [
  {
    id: "apps.artcraft.list",
    action: "artcraft.list",
    description: "List or search the 20 local ArtCraft CLIs with install state, platform support, and RAM budget without spawning binaries.",
    scope: "read",
    risk: "read",
    annotations: { readOnlyHint: true, idempotentHint: true },
    properties: {
      query: { type: "string", description: "Optional search text across app id, name, category, or format." },
      priority: { type: "string", enum: ["P0", "P1", "P2", "P3", "P4", "P5"] },
      format: { type: "string", description: "File extension filter, e.g. psd, docx, pdf, stl." },
      category: { type: "string", description: "Category filter, e.g. raster, vector, document, cad." },
    },
    async run(args) {
      const p = optStr(args, "priority")?.toUpperCase();
      const priority = p && PRIORITIES.has(p as ArtCraftPriority) ? (p as ArtCraftPriority) : undefined;
      return v3Ok("artcraft.list", await listArtCraftCatalog({
        query: optStr(args, "query"),
        priority,
        format: optStr(args, "format"),
        category: optStr(args, "category"),
      }));
    },
  },
  {
    id: "apps.artcraft.capabilities",
    action: "artcraft.capabilities",
    description: "Inspect deterministic pure-code vs ArtCraft routing, version capabilities, and RAM admissibility without executing binaries.",
    scope: "read",
    risk: "read",
    annotations: { readOnlyHint: true, idempotentHint: true },
    properties: {
      artcraft_action: { type: "string", description: "Intended operation: inspect, preview, edit, convert, build, generate." },
      path: { type: "string", description: "Optional input file path." },
      format: { type: "string", description: "Optional input file extension." },
      output_format: { type: "string", description: "Target extension for image conversion, e.g. webp or psd." },
      app_id: { type: "string", description: "Optional ArtCraft app id." },
      prefer_engine: { type: "string", enum: ["pure-code", "artcraft"] },
      fidelity: { type: "string", enum: ["standard", "high"] },
    },
    async run(args) {
      const prefer = optStr(args, "prefer_engine");
      const fidelity = optStr(args, "fidelity") === "high" ? "high" : "standard";
      return v3Ok("artcraft.capabilities", await inspectArtCraftCapabilities({
        action: optStr(args, "artcraft_action") ?? "preview",
        inputPath: optStr(args, "path"),
        format: optStr(args, "format"),
        outputFormat: optStr(args, "output_format"),
        appId: optStr(args, "app_id"),
        preferEngine: prefer === "pure-code" || prefer === "artcraft" ? prefer : undefined,
        fidelity,
      }));
    },
  },
  {
    id: "apps.artcraft.install",
    action: "artcraft.install",
    description: "Authorized idempotent install or verification of one or all 20 local ArtCraft CLIs with SHA-256 checks.",
    scope: "exec",
    risk: "write",
    audit: { action: "artcraft.install", targetArg: "app_id" },
    limit: { key: "managed-app", max: 12, windowMs: 60_000 },
    properties: {
      app_id: { type: "string", description: "ArtCraft app id to install, or omit with all=true." },
      all: { type: "boolean", description: "Install all 20 Complete apps sequentially." },
      verify_only: { type: "boolean", description: "Verify binary hash and dependencies without reinstalling." },
    },
    async run(args) {
      const appId = optStr(args, "app_id");
      const all = args.all === true;
      if (!appId && !all) throw new V3ActionError("MISSING_ARGUMENT", "mso_apps.artcraft.install needs app_id or all=true", { protocolError: true });
      return v3Ok("artcraft.install", await installArtCraft({ appId, all, verifyOnly: args.verify_only === true }));
    },
  },
  {
    id: "apps.artcraft.execute",
    action: "artcraft.execute",
    description: "Omit app_id and prefer_engine for automatic pure-code first execution. Specialist CLI jobs use the RAM guard and run one at a time. Use artcraft.preview for cached Universal Preview.",
    scope: "write",
    risk: "write",
    audit: { action: "artcraft.execute", targetArg: "path" },
    limit: { key: "managed-app", max: 12, windowMs: 60_000 },
    required: ["artcraft_action"],
    properties: {
      artcraft_action: { type: "string", description: "Typed verb: inspect, edit, convert, build, generate, preview, resize, thumbnail, filter, format." },
      app_id: { type: "string", description: "Optional explicit ArtCraft app id." },
      path: { type: "string", description: "Input file path inside authorized workspace roots." },
      output_path: { type: "string", description: "Optional output file path inside authorized workspace roots." },
      params: { type: "object", description: "Typed adapter parameters (never raw shell or argv)." },
      prefer_engine: { type: "string", enum: ["pure-code", "artcraft"] },
      fidelity: { type: "string", enum: ["standard", "high"] },
      idempotency_key: { type: "string", description: "Optional deduplication key." },
      project_id: { type: "string" },
      tenant_id: { type: "string" },
    },
    async run(args, ctx) {
      const verb = optStr(args, "artcraft_action");
      if (!verb) throw new V3ActionError("MISSING_ARGUMENT", "artcraft_action is required", { protocolError: true });
      const prefer = optStr(args, "prefer_engine");
      const job = await executeArtCraftJob(
        {
          action: verb,
          appId: optStr(args, "app_id"),
          inputPath: optStr(args, "path"),
          outputPath: optStr(args, "output_path"),
          params: args.params && typeof args.params === "object" && !Array.isArray(args.params) ? (args.params as Record<string, unknown>) : undefined,
          preferEngine: prefer === "pure-code" || prefer === "artcraft" ? prefer : undefined,
          fidelity: optStr(args, "fidelity") === "high" ? "high" : "standard",
          idempotencyKey: optStr(args, "idempotency_key"),
          projectId: optStr(args, "project_id"),
          tenantId: optStr(args, "tenant_id"),
          actor: ctx.actor ?? "mcp",
        },
        { allowedRoots: readRootList() },
      );
      return v3Ok("artcraft.execute", job);
    },
  },
  {
    id: "apps.artcraft.status",
    action: "artcraft.status",
    description: "Inspect one ArtCraft job by job_id or list recent jobs for a tenant/project.",
    scope: "read",
    risk: "read",
    annotations: { readOnlyHint: true, idempotentHint: true },
    properties: {
      job_id: { type: "string" },
      project_id: { type: "string" },
      tenant_id: { type: "string" },
    },
    async run(args) {
      const jobId = optStr(args, "job_id");
      if (jobId) {
        const job = await getArtCraftJob(jobId);
        if (!job) throw new V3ActionError("NOT_FOUND", `ArtCraft job not found: ${jobId}`);
        return v3Ok("artcraft.status", job);
      }
      return v3Ok("artcraft.status", { jobs: await listArtCraftJobs({ tenantId: optStr(args, "tenant_id"), projectId: optStr(args, "project_id") }) });
    },
  },
  {
    id: "apps.artcraft.cancel",
    action: "artcraft.cancel",
    description: "Cancel a queued or running ArtCraft job and reap its entire process tree.",
    scope: "write",
    risk: "write",
    audit: { action: "artcraft.cancel", targetArg: "job_id" },
    limit: { key: "managed-app", max: 12, windowMs: 60_000 },
    required: ["job_id"],
    properties: { job_id: { type: "string" } },
    async run(args) {
      const jobId = optStr(args, "job_id");
      if (!jobId) throw new V3ActionError("MISSING_ARGUMENT", "job_id is required", { protocolError: true });
      return v3Ok("artcraft.cancel", await cancelArtCraftJob(jobId));
    },
  },
  {
    id: "apps.artcraft.preview",
    action: "artcraft.preview",
    description: "Read a cached or pure-code Universal Preview, or generate an ArtCraft preview when generate=true with write scope.",
    scope: "read",
    risk: "read",
    required: ["path"],
    properties: {
      path: { type: "string" },
      project_id: { type: "string" },
      tenant_id: { type: "string" },
      revision: { type: "string" },
      generate: { type: "boolean", description: "If true (requires write scope), generate preview via ArtCraft when uncached." },
    },
    async run(args, ctx) {
      const targetPath = optStr(args, "path");
      if (!targetPath) throw new V3ActionError("MISSING_ARGUMENT", "path is required", { protocolError: true });
      const generate = args.generate === true;
      if (generate && !allows(ctx.scope, "write")) {
        throw new V3ActionError("PERMISSION_DENIED", 'mso_apps.artcraft.preview with generate=true needs "write" scope.');
      }
      return v3Ok("artcraft.preview", await getOrGenerateUniversalPreview({
        path: targetPath,
        projectId: optStr(args, "project_id"),
        tenantId: optStr(args, "tenant_id"),
        revision: optStr(args, "revision"),
        generate,
        allowedRoots: readRootList(),
      }));
    },
  },
];
