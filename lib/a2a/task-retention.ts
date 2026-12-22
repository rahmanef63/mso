import { isA2ATaskActive } from "./task-active";
import type { A2ATaskRecord, A2ATaskState } from "./task-types";

const TERMINAL: ReadonlySet<A2ATaskState> = new Set([
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
]);
export const isTerminalA2ATaskState = (state: A2ATaskState): boolean => TERMINAL.has(state);

/** Oldest finished work goes first, by count and then by bytes. A running task is
 * never evicted: its result would have nowhere to land. */
export function retainedA2ATasks(tasks: A2ATaskRecord[], maxTasks: number, maxBytes: number): A2ATaskRecord[] {
  const rows = [...tasks]
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .map((task) => ({ task, bytes: Buffer.byteLength(JSON.stringify(task), "utf8") + 1 }));
  let bytes = rows.reduce((sum, row) => sum + row.bytes, 64);
  let count = rows.length;
  const newest = rows.at(-1);
  return rows.filter((row) => {
    if ((count <= maxTasks && bytes <= maxBytes) || row === newest || isA2ATaskActive(row.task.id)) return true;
    count -= 1;
    bytes -= row.bytes;
    return false;
  }).map((row) => row.task);
}
