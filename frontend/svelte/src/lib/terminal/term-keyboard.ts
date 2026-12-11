// How much of a terminal pane the soft keyboard covers. Padding the pane by
// this amount keeps the status line and extra keys above the keyboard. The
// border box itself must stay put (border-box, fixed height) or the measurement
// chases its own padding.

export type VisualBox = { height: number; offsetTop: number };

const JITTER_PX = 12;

/** Leave room for the status line and the extra-key row, even when the keyboard is taller than the pane. */
export const KEYBOARD_CHROME_PX = 96;

export function clampKeyboardInset(covered: number, paneHeight: number, reserved = KEYBOARD_CHROME_PX): number {
  if (!Number.isFinite(covered) || covered <= 0) return 0;
  if (!Number.isFinite(paneHeight) || paneHeight <= 0) return 0;
  const room = Math.max(0, Math.round(paneHeight - reserved));
  return Math.min(Math.round(covered), room);
}

export function elementKeyboardInset(elementBottom: number, visual: VisualBox): number {
  if (!Number.isFinite(elementBottom) || !Number.isFinite(visual.height)) return 0;
  const top = Number.isFinite(visual.offsetTop) ? visual.offsetTop : 0;
  const covered = Math.round(elementBottom - (top + visual.height));
  return covered >= JITTER_PX ? covered : 0;
}

export function watchElementKeyboard(el: HTMLElement, onChange: (px: number) => void): () => void {
  if (typeof window === "undefined" || !window.visualViewport) return () => {};
  let last = -1;
  const emit = () => {
    const box = window.visualViewport;
    if (!box) return;
    const next = elementKeyboardInset(el.getBoundingClientRect().bottom, box);
    if (next === last) return;
    last = next;
    onChange(next);
  };
  window.visualViewport.addEventListener("resize", emit);
  window.visualViewport.addEventListener("scroll", emit);
  window.addEventListener("resize", emit);
  emit();
  return () => {
    window.visualViewport?.removeEventListener("resize", emit);
    window.visualViewport?.removeEventListener("scroll", emit);
    window.removeEventListener("resize", emit);
  };
}
