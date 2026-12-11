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
