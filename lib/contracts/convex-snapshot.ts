export const CONVEX_SNAPSHOT_OPERATIONS = [
  "convex.snapshot.list", "convex.snapshot.export", "convex.snapshot.prepare",
  "convex.snapshot.status", "convex.snapshot.commit", "convex.snapshot.verify",
] as const;

export type ConvexSnapshotOperation = typeof CONVEX_SNAPSHOT_OPERATIONS[number];

export type SnapshotTable = { name: string; rows: number; idsSha256: string; contentSha256: string };
export type SnapshotInventory = { tables: SnapshotTable[]; files: number; filesSha256: string; rows: number };
export type SnapshotInfo = {
  id: string; connection: string; deploymentName: string; createdAt: string;
  bytes: number; sha256: string; inventory: SnapshotInventory;
};
export type SnapshotJob = {
  id: string; connection: string; deploymentName: string; snapshotId: string;
  destinationBackupId: string; phase: string; createdAt: string;
  verified?: boolean; mismatchedTables?: string[];
};
export type SnapshotList = { snapshots: SnapshotInfo[]; imports: SnapshotJob[] };
