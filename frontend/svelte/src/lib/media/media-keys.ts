/**
 * Keyboard paging policy for the media viewer.
 *
 * v1 bound the arrows with `useFocusedHotkey(winId, ...)`, so they only paged
 * while the viewer's own window was focused. The v2 viewer listens on the
 * window, which leaked the keys into every other shell window. WindowFrame
 * already publishes the focus contract as `data-focused` on `.win-frame`, so
 * the policy needs only that value plus the event facts.
 */
export type MediaKeyContext = {
  key: string;
  /** metaKey, ctrlKey or altKey held. */
  modified: boolean;
  /** tagName of the event target, when there is one. */
  targetTag?: string | null;
  /** Whether the event target is a contenteditable surface. */
  targetEditable?: boolean;
  /**
   * `data-focused` of the viewer's own `.win-frame`.
   * `undefined` means the viewer is not inside a shell window (tests or a
   * standalone embed), where the old unframed behaviour is preserved.
   */
  frameFocused?: string | null;
};

const FORM_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export function shouldPageMediaKey(ctx: MediaKeyContext): boolean {
  if (ctx.key !== "ArrowLeft" && ctx.key !== "ArrowRight") return false;
  if (ctx.modified) return false;
  if (ctx.targetEditable) return false;
  if (FORM_TAGS.has((ctx.targetTag ?? "").toUpperCase())) return false;
  // Only a known-unfocused frame blocks paging. A missing frame keeps the
  // pre-existing behaviour for standalone renders and fixture tests.
  if (ctx.frameFocused === "false") return false;
  return true;
}

/**
 * The paging step for a key event, or 0 when the viewer must not act.
 *
 * v1 registered the arrows through useFocusedHotkey, whose default is
 * `preventDefault: true`, so paging never also scrolled the page. The step is
 * separate from the boolean so the caller can tell "handled" from "ignored"
 * and call preventDefault only for the former.
 */
export function mediaPageDelta(ctx: MediaKeyContext): -1 | 0 | 1 {
  if (!shouldPageMediaKey(ctx)) return 0;
  return ctx.key === "ArrowLeft" ? -1 : 1;
}
