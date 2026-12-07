// The promise the Browser backup confirm box makes before it writes.
//
// A complete file replaces every preference it lists; a v1 file lists two fields
// out of nine, so the rest keep their current values. One sentence has to be true
// for both, which is why it talks about "the preferences in this file" instead of
// claiming the whole set is replaced.

export const IMPORT_PREVIEW_PROMISE =
  "The preferences in this file replace yours, settings it does not include stay as they are, and MSO reloads.";

/** Shown next to the promise so the blast radius stays explicit. */
export const IMPORT_PREVIEW_SCOPE = "Files on disk and server settings are untouched.";
