import type { ContextMenuItem } from "./context-menu-store.ts";

/** Opens the shell context menu for a native select, so the option list is
 *  the same menu as a right-click instead of the browser popup. */
export function openSelectMenu(select: HTMLSelectElement, apply: (event: Event) => void) {
  if (select.disabled) return;
  const box = select.getBoundingClientRect();
  const items: ContextMenuItem[] = Array.from(select.options).map((option) => ({
    id: `${select.id}-${option.value}`,
    label: option.text,
    checked: option.value === select.value,
    disabled: option.disabled,
    onSelect: () => {
      select.value = option.value;
      apply({ currentTarget: select } as unknown as Event);
    },
  }));
  window.dispatchEvent(new CustomEvent("mso-context-menu", {
    detail: { x: box.left, y: box.bottom + 4, items },
  }));
}
