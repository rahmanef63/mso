export type TaskbarWindow = {
  id: string;
  app: string;
  title: string;
  minimized: boolean;
};

/** Windows of one app, in the order the shell already tracks them. */
export function windowsForApp(windows: readonly TaskbarWindow[], app: string): TaskbarWindow[] {
  return windows.filter((win) => win.app === app);
}

/** Spoken count for a grouped taskbar button. One window stays unlabeled. */
export function windowCountLabel(count: number): string | null {
  if (count < 2) return null;
  return count === 2 ? "2 windows" : `${count} windows`;
}

/** Give same-titled windows distinct names without exposing file paths or internal IDs. */
export function windowLabels(windows: readonly TaskbarWindow[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const win of windows) counts.set(win.title, (counts.get(win.title) ?? 0) + 1);
  const indexes = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const { title, id } of windows) {
    const index = (indexes.get(title) ?? 0) + 1;
    indexes.set(title, index);
    labels.set(id, counts.get(title) === 1 ? title : title + " (" + index + ")");
  }
  return labels;
}
