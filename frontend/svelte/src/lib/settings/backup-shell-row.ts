// The `sv:shell` half of a browser-preference import.
//
// v1 stored `{ desktop, mobile }` under this key; this build stores nine fields.
// Normalizing an imported row fills the missing ones from the defaults, so an old
// backup would reset dock and menu-bar preferences it never described. Everything
// here exists to keep that from happening while still honouring values the file
// does state, including one set deliberately to its default.

import {
  DEFAULT_SHELL_PREFS,
  normalizeShellPrefs,
  readLocalShellPrefs,
  type ShellPrefs,
  type StorageLike,
} from "../shell/shell-prefs-store.ts";

/** Only the fields the file carried AND this build accepts. */
export function shellPrefPatch(rec: Record<string, unknown>): Partial<ShellPrefs> {
  const patch: Record<string, unknown> = {};
  for (const field of Object.keys(DEFAULT_SHELL_PREFS) as (keyof ShellPrefs)[]) {
    if (!Object.hasOwn(rec, field)) continue;
    // Normalizing one field alone returns the value when it is valid and the
    // default when it is not, so an unusable member is dropped per field instead
    // of turning the whole row into a default-looking write.
    const candidate = normalizeShellPrefs({ [field]: rec[field] })[field];
    if (candidate === rec[field]) patch[field] = candidate;
  }
  return patch as Partial<ShellPrefs>;
}

/** A validated patch over the row already in storage. Fields the file did not
 *  carry keep their stored value; an unparsable stored row falls back to the
 *  defaults exactly as `readLocalShellPrefs` would. */
export function mergeShellRow(patchJson: string, storage: StorageLike): string {
  let patch: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(patchJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) patch = parsed as Record<string, unknown>;
  } catch {
    // validateStoredValue already refused unparsable rows; a direct caller gets
    // the stored row back unchanged.
  }
  const current = readLocalShellPrefs(storage).prefs;
  return JSON.stringify(normalizeShellPrefs({ ...current, ...patch }, current));
}
