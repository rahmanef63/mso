import { REGISTRY } from "./registry-data";
import { sliceResourceEnforcementEnabled } from "./policy";
import { beginSliceCall, recordSliceUsage, serializedBytes, sliceConcurrency } from "./ledger";

// Telemetry counts all calls, even denied requests. Only work that passed validation
// competes for execution slots. Both counters are process-local.
const limits = new Map(REGISTRY.map(row => [row.slice, row.budget.concurrentTasks]));
const active = new Map<string, number>();
const unrestricted = () => {};

export function tryAdmitSlice(slice: string | null): (() => void) | null {
  if (!slice) return unrestricted;
  const ceiling = limits.get(slice);
  if (ceiling == null) return unrestricted;
  const running = active.get(slice) ?? 0;
  if (sliceResourceEnforcementEnabled() && running >= ceiling) return null;
  active.set(slice, running + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (active.get(slice) ?? 1) - 1;
    if (remaining) active.set(slice, remaining);
    else active.delete(slice);
  };
}

export async function measureCapability<T extends { kind: string; result?: unknown }>(
  slice: string | null, tool: string, actor: string | undefined, run: () => Promise<T>,
): Promise<T> {
  const release = beginSliceCall(slice), concurrent = sliceConcurrency(slice);
  const cpuStart = process.cpuUsage(), startedAt = Date.now();
  let outcome: T | undefined;
  try {
    outcome = await run();
    return outcome;
  } finally {
    release();
    const cpu = process.cpuUsage(cpuStart);
    recordSliceUsage({
      slice, tool, actor, concurrent, at: startedAt, wallMs: Date.now() - startedAt,
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      resultBytes: outcome?.kind === "success" ? serializedBytes(outcome.result) : 0,
    });
  }
}
