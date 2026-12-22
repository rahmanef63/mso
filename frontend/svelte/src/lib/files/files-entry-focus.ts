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

/** Moves focus to the row the arrow keys just selected. Focus used to stay on the row clicked before,
 *  so Enter opened that one instead of the highlighted one. */
export async function focusEntryRow(event: KeyboardEvent, name: string): Promise<void> {
  const shell = event.currentTarget, from = event.target;
  if (!shell || !from || !(shell instanceof HTMLElement) || !(from instanceof HTMLElement)) return;
  const pane = shell.querySelector<HTMLElement>(".entry-pane");
  if (!pane || (from !== shell && !pane.contains(from))) return;
  await tick();
  const row = [...pane.querySelectorAll<HTMLElement>("[data-entry-open]")].find((el) => el.dataset.entryOpen === name);
  // A row outside the rendered window has no element; the shell itself then handles Enter.
  (row ?? shell).focus();
}
