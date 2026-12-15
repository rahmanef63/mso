import { rateLimited } from "@/lib/host/rate-limit";
import type { CapabilityTool } from "./tool";

export function capabilityRateLimited(
  tool: CapabilityTool,
  args: Record<string, unknown>,
  actor?: string,
  overrideLimit?: CapabilityTool["limit"],
  actionName?: string,
): boolean {
  const limit = overrideLimit ?? tool.limit;
  if (!limit) return false;
  const suffix = limit.keyArg ? String(args[limit.keyArg] ?? "") : (actor ?? "mcp");
  if (actionName !== undefined) {
    // A resolved V3 action carries its own limit identity (key); keep its exact bucket.
    return rateLimited(`${limit.key}:${suffix}`, limit.max, limit.windowMs);
  }
  // Only explicitly declared action budgets are separate. Invalid/unlisted actions
  // keep consuming the base mutation budget, including prototype-shaped names.
  const action = typeof args.action === "string" ? args.action : "";
  const overrides = limit.actionLimits;
  const specific = overrides && Object.hasOwn(overrides, action) ? overrides[action] : undefined;
  const key = `${limit.key}${specific ? ".action." + action : ""}:${suffix}`;
  return rateLimited(key, specific?.max ?? limit.max, specific?.windowMs ?? limit.windowMs);
}
