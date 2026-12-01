import { CONVEX_SNAPSHOT_OPERATIONS, type ConvexSnapshotOperation } from "@/lib/contracts/convex-snapshot";
import { listSnapshots, listSnapshotImports } from "./convex-snapshot-store";
import { exportConvexSnapshot } from "./convex-snapshot-export";
import { prepareConvexSnapshot } from "./convex-snapshot-prepare";
import { commitConvexSnapshot, snapshotImportStatus, verifyConvexSnapshot } from "./convex-snapshot-jobs";
import { IntegrationError } from "./identity";

export function isSnapshotOperation(operation: string): operation is ConvexSnapshotOperation {
  return CONVEX_SNAPSHOT_OPERATIONS.includes(operation as ConvexSnapshotOperation);
}

export async function runSnapshotOperation(operation: ConvexSnapshotOperation, args: Record<string, unknown>, owner: string, connection: string) {
  const fields: Record<ConvexSnapshotOperation, string[]> = {
    "convex.snapshot.list": [], "convex.snapshot.export": ["deploymentName"],
    "convex.snapshot.prepare": ["deploymentName", "snapshotId"],
    "convex.snapshot.status": ["jobId"], "convex.snapshot.commit": ["jobId", "confirmation"],
    "convex.snapshot.verify": ["jobId"],
  };
  const required = fields[operation];
  if (Object.keys(args).some(key => !required.includes(key)) || required.some(key => typeof args[key] !== "string" || !args[key] || (args[key] as string).length > 128)) throw new IntegrationError("invalid_tool_arguments");
  const input = { owner, connection, deploymentName: args.deploymentName as string, snapshotId: args.snapshotId as string, jobId: args.jobId as string, confirmation: args.confirmation as string };
  if (operation === "convex.snapshot.list") {
    const [snapshots, imports] = await Promise.all([listSnapshots(owner), listSnapshotImports(owner)]);
    return { snapshots, imports };
  }
  if (operation === "convex.snapshot.export") return exportConvexSnapshot(input);
  if (operation === "convex.snapshot.prepare") return prepareConvexSnapshot(input);
  if (operation === "convex.snapshot.status") return snapshotImportStatus(input);
  if (operation === "convex.snapshot.commit") return commitConvexSnapshot(input);
  return verifyConvexSnapshot(input);
}
