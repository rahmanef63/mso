import { tick } from "svelte";

export function focusEntryAction(node: HTMLInputElement | HTMLButtonElement, cancel: () => void) {
  const row = node.closest(".entry-item, .icon-cell, .exp-row");
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || node.disabled) return;
    event.stopPropagation();
    event.preventDefault();
    cancel();
  }
  row?.addEventListener("keydown", escape as EventListener);
  node.focus();
  if (node instanceof HTMLInputElement) node.select();
  return {
    destroy() {
      row?.removeEventListener("keydown", escape as EventListener);
      void tick().then(() => {
        if (!row?.isConnected || (document.activeElement !== document.body && !row.contains(document.activeElement))) return;
        row.querySelector<HTMLButtonElement>("[data-entry-menu]")?.focus({ preventScroll: true });
      });
    },
  };
}
