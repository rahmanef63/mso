import { trapFocus } from "../shell/focus-scope.ts";

// The compact sidebar shares its state with the folder actions. Keep keyboard
// navigation inside it only while its own trigger and overlay are visible.
export function finderDrawer(trigger: HTMLButtonElement, close: () => void) {
  const root = trigger.closest(".files-shell");
  const panel = root?.querySelector<HTMLElement>(".files-sidebar.open");
  if (!panel || !trigger.offsetWidth) return;
  const release = trapFocus(panel);
  const controller = new AbortController();
  const { signal } = controller;
  const first = panel.querySelector<HTMLButtonElement>('button:enabled[aria-current="location"]')
    ?? panel.querySelector<HTMLButtonElement>("button:enabled");
  first?.focus();
  panel.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
    trigger.focus({ preventScroll: true });
  }, { signal });
  document.addEventListener("pointerdown", event => {
    if (event.target instanceof Node && !panel.contains(event.target) && !trigger.contains(event.target)) close();
  }, { signal, capture: true });
  const observer = new ResizeObserver(() => {
    if (!trigger.offsetWidth) close();
  });
  observer.observe(trigger);
  return () => {
    controller.abort();
    observer.disconnect();
    release();
  };
}
