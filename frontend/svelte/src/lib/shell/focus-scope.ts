// Keyboard focus rules shared by the shell's modal surfaces and window frames.

const TABBABLE = [
  "a[href]", "button:not([disabled])", "input:not([disabled])", "select:not([disabled])",
  "textarea:not([disabled])", '[tabindex]:not([tabindex="-1"])',
].join(",");

type Scope = { node: HTMLElement; trigger: HTMLElement | null };
const scopes: Scope[] = [];
let lastTrigger: HTMLElement | null = null;

/** Index to focus when Tab must wrap, or null to let the browser move focus itself. */
export function wrapIndex(count: number, active: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (active < 0) return backwards ? count - 1 : 0;
  if (backwards) return active === 0 ? count - 1 : null;
  return active === count - 1 ? 0 : null;
}

function tabbable(node: HTMLElement): HTMLElement[] {
  return [...node.querySelectorAll<HTMLElement>(TABBABLE)]
    .filter((item) => item.tabIndex >= 0 && !item.matches(":disabled")
      && !item.closest("[inert], [hidden]") && item.getClientRects().length > 0);
}

/**
 * Attachment for an element with `aria-modal`: keeps Tab inside it and returns focus to
 * the control that opened it. Each surface still chooses its own initial focus and Escape.
 */
export function trapFocus(node: HTMLElement) {
  const active = document.activeElement;
  // One modal can open the next one (palette to shortcuts). Return to the first opener then.
  const nested = active instanceof HTMLElement && active.closest('[aria-modal="true"]');
  const trigger = nested || active === document.body ? lastTrigger : active as HTMLElement | null;
  const scope: Scope = { node, trigger };
  scopes.push(scope);
  lastTrigger = trigger;

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.defaultPrevented || scopes[scopes.length - 1] !== scope) return;
    const current = document.activeElement;
    if (current?.closest("dialog[open]")) return;
    const other = current?.closest('[aria-modal="true"]');
    if (other && other !== node && !node.contains(current)) return;
    const items = tabbable(node);
    const index = items.indexOf(current as HTMLElement);
    // A sheet can take initial focus to avoid opening the software keyboard.
    // Only its non-tabbable descendants should keep native Tab behavior.
    if (index < 0 && current !== node && node.contains(current)) return;
    const next = wrapIndex(items.length, index, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    items[next].focus();
  };
  window.addEventListener("keydown", onKeydown);

  return () => {
    window.removeEventListener("keydown", onKeydown);
    scopes.splice(scopes.indexOf(scope), 1);
    const current = document.activeElement;
    if (current && current !== document.body && !node.contains(current)) return;
    if (scopes.length === 0 && trigger?.isConnected &&
        !trigger.closest('[data-focused="false"], [hidden], [inert]')) {
      trigger.focus({ preventScroll: true });
    }
  };
}

/** After a window closes or hides, focus the next window (or the desktop) instead of <body>. */
export function recoverWindowFocus(focusedId: string | null) {
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest("[hidden]")) return;
  const frame = focusedId ? document.querySelector<HTMLElement>(`[data-win-id="${CSS.escape(focusedId)}"]`) : null;
  (frame ?? document.getElementById("main-content"))?.focus({ preventScroll: true });
}

/** Preserve keyboard position when rotation or the software keyboard shortens a dialog. */
export function revealFocusOnResize(node: HTMLElement) {
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const focused = node.ownerDocument.activeElement;
      if (!(focused instanceof HTMLElement) || !node.contains(focused)) return;
      const box = focused.getBoundingClientRect();
      const panel = node.getBoundingClientRect();
      if (box.bottom > panel.bottom || box.top < panel.top) {
        focused.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      }
    });
  });
  observer.observe(node);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}
