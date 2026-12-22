import type { FilesState } from "./files-controller.ts";

export type MobileNavSink = (nav: { title: string; backLabel: string; onBack: () => void } | null) => void;

// Single source of truth for the mobile back-navigation contract across the
// five Files shell variants. Called from a component $effect so it stays reactive.
export function syncFilesMobileNav(input: {
  mobile: boolean;
  view: FilesState;
  folderTitle: string;
  parentTitle: string;
  closePreview: () => void;
  goParent: () => void;
  sink: MobileNavSink | undefined;
}): void {
  const { sink } = input;
  if (!sink) return;
  if (!input.mobile || input.view.kind !== "ready") { sink(null); return; }
  if (input.view.preview.kind !== "idle") {
    sink({ title: input.view.preview.name, backLabel: input.folderTitle, onBack: input.closePreview });
    return;
  }
  if (input.view.parent) {
    sink({ title: input.folderTitle, backLabel: input.parentTitle, onBack: input.goParent });
    return;
  }
  sink(null);
}

/** Follows a path the shell sets from outside, which is what browser Back and Forward do.
 *  Files also reports its own folder to the shell and gets it back as the same prop; that echo must
 *  not navigate, or a fast second click would bounce back to the folder just left. */
export function createPathFollower(first: string, open: (path: string) => void) {
  let seen = first, echo: string | null = null;
  return {
    /** Call before reporting `path` to the shell. */
    reported(path: string): void { echo = path === seen ? null : path; },
    changed(next: string, shown: string): void {
      if (next === seen) return;
      seen = next;
      const own = next === echo;
      echo = null;
      // "~" is the address of Files itself. Opening it would push its resolved path and trap Back.
      if (!own && next !== shown && next !== "~") open(next);
    },
  };
}
