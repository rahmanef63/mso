import { defineV3Tool } from "@/lib/capabilities/registry";
import { V3ActionError, v3Ok } from "@/lib/capabilities/response";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import type { CapabilityActionSpec, CapabilityRunContext } from "@/lib/capabilities/v3-types";
import { collectSystemSnapshot, SnapshotTargetError } from "@/lib/host/sys-snapshot";
import { fromLegacyTool, requireLegacyTool } from "./legacy-delegate";

const propsOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.properties;
const reqOf = (legacyName: string) => requireLegacyTool(legacyName).inputSchema.required ?? [];
const READ_ONLY = { readOnlyHint: true, idempotentHint: true };

const snapshotProperties = {
  target: { type: "string", description: "Target selector. Defaults to local; must match this host environment." },
  detail: { type: "string", enum: ["summary", "full"], description: "Process list preset: summary (5) or full (15). Default summary." },
  top_n: { type: "integer", minimum: 1, maximum: 50, description: "Override number of top processes per list. Default 5 (summary) or 15 (full)." },
};

const systemActions: CapabilityActionSpec[] = [
  {
    id: "system.snapshot",
    action: "snapshot",
    description: "Collect host CPU, RAM, swap, disks, GPU, top CPU and memory processes, and health warnings in one read-only call. Unavailable values are null, never fake zeros.",
    scope: "read",
    risk: "read",
    properties: snapshotProperties,
    annotations: READ_ONLY,
    async run(args: Record<string, unknown>, _context: CapabilityRunContext) {
      const startedAt = Date.now();
      try {
        const data = await collectSystemSnapshot({
          target: typeof args.target === "string" ? args.target : undefined,
          detail: args.detail === "full" ? "full" : args.detail === "summary" ? "summary" : undefined,
          top_n: typeof args.top_n === "number" ? args.top_n : undefined,
        });
        return v3Ok("snapshot", data, { duration_ms: Date.now() - startedAt, truncated: false });
      } catch (error) {
        if (error instanceof SnapshotTargetError) {
          throw new V3ActionError("TARGET_UNAVAILABLE", error.message, { details: { target: error.target, environment: error.environment } });
        }
        if (error instanceof Error && (error as { code?: string }).code === "INVALID_ARGUMENT") {
          throw new V3ActionError("INVALID_ARGUMENT", error.message);
        }
        throw error;
      }
    },
  },
  fromLegacyTool({
    id: "system.stats",
    action: "stats",
    legacyName: "sys_stats",
    description: "Live host CPU load, memory, disk and uptime counts. Prefer snapshot for one complete health view.",
    properties: propsOf("sys_stats"),
    required: reqOf("sys_stats"),
  }),
  fromLegacyTool({
    id: "system.processes",
    action: "processes",
    legacyName: "sys_processes",
    description: "Top processes by CPU with pid, command, cpu and memory usage. Secrets in command lines are redacted.",
    properties: propsOf("sys_processes"),
    required: reqOf("sys_processes"),
  }),
  fromLegacyTool({
    id: "system.vps_status",
    action: "vps_status",
    legacyName: "vps_status",
    description: "Bounded operator overview of this VPS: health, top processes, managed apps, browser state and masked infrastructure readiness.",
    properties: propsOf("vps_status"),
    required: reqOf("vps_status"),
  }),
];

export const V3_SYSTEM_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_system",
  title: "System Snapshot",
  description:
    "Read-only host system overview for CPU, RAM, swap, disks, GPU, top processes, htop/system health, uptime, and VPS status. Use it to diagnose load, memory pressure, disk space, process usage, and overall machine health. The primary snapshot action returns every metric and warning in one call; stats, processes, and vps_status stay available for targeted checks. Read only: never installs software or mutates the host.",
  category: "system",
  defaultAction: "snapshot",
  properties: snapshotProperties,
  actions: systemActions,
});
