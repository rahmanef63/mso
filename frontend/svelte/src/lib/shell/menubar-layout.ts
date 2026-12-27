// Hidden groups remain measurable outside the flex flow. Always start with all
// of them, so fitting a wider bar never depends on its previous hidden set.
const HIDE_ORDER = ["telemetry", "help", "window", "view", "edit", "file", "app"] as const;

export function fitMenuWidths(widths: Map<string, number>, available: number) {
  let needed = [...widths.values()].reduce((sum, width) => sum + width, 0);
  const hidden: string[] = [];
  for (const key of HIDE_ORDER) {
    if (needed <= available) break;
    const width = widths.get(key);
    if (!width) continue;
    hidden.push(key);
    needed -= width;
  }
  return { needed, available, hidden };
}

export function measureMenuBar(bar: HTMLElement, right: HTMLElement) {
  const styles = getComputedStyle(bar);
  const gap = parseFloat(getComputedStyle(right).columnGap) || 0;
  const available = bar.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight)
    - parseFloat(styles.columnGap);
  const widths = new Map<string, number>();
  for (const group of bar.querySelectorAll<HTMLElement>(".menubar-left .menu-group")) {
    widths.set(group.dataset.menu!, group.getBoundingClientRect().width);
  }
  let count = 0;
  for (const el of right.querySelectorAll<HTMLElement>(":scope > :not(.status-select)")) {
    const width = el.getBoundingClientRect().width;
    if (width) widths.set(el.dataset.status ?? `status-${count++}`, width + gap);
  }
  return fitMenuWidths(widths, available + (count ? gap : 0));
}

const EDGE = 5;
const SUBMENU_WIDTH = 228;

export function menuPosition(anchor: number, width: number, viewport: number, hasChoices: boolean) {
  const last = viewport - EDGE - width;
  const left = Math.max(EDGE, Math.min(anchor, last));
  if (!hasChoices) return { left, side: 0 };
  const extra = SUBMENU_WIDTH - EDGE;
  if (left + extra <= last) return { left, side: width - EDGE };
  if (left - extra >= EDGE) return { left, side: -extra };
  // Keep the root stationary while crossing into the child on compact displays.
  return { left: Math.max(EDGE, last - extra), side: width - EDGE };
}

export function canShowChoices(width: number, viewport: number) {
  return width + SUBMENU_WIDTH + EDGE <= viewport;
}

export function positionMenu(bar: HTMLElement, panel: HTMLElement, choicesOpen: boolean) {
  const anchor = panel.parentElement!;
  const trigger = panel.querySelector<HTMLElement>(".shell-choices-trigger");
  const child = choicesOpen ? anchor.querySelector<HTMLElement>(".shell-choices") : null;
  function place() {
    const rect = anchor.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth;
    const canFit = Boolean(trigger) && canShowChoices(panel.offsetWidth, viewport);
    const { left, side } = menuPosition(rect.left, panel.offsetWidth, viewport, canFit);
    const top = bar.getBoundingClientRect().bottom + 1;
    panel.style.left = `${left - rect.left}px`;
    panel.style.top = `${top - rect.top}px`;
    panel.style.maxHeight = `${Math.max(0, window.innerHeight - top - EDGE)}px`;
    if (!child || !trigger) return;
    const childTop = trigger.getBoundingClientRect().top - EDGE;
    child.style.maxHeight = panel.style.maxHeight;
    const y = Math.max(top, Math.min(childTop, window.innerHeight - EDGE - child.offsetHeight));
    child.style.top = `${y - rect.top}px`;
    child.style.left = `${(canFit ? left + side : left) - rect.left}px`;
  }
  const observer = new ResizeObserver(place);
  observer.observe(bar);
  observer.observe(panel);
  if (child) observer.observe(child);
  observer.observe(bar.querySelector(".menubar-left")!);
  window.addEventListener("resize", place);
  panel.addEventListener("scroll", place);
  place();
  return () => {
    window.removeEventListener("resize", place);
    panel.removeEventListener("scroll", place);
    observer.disconnect();
  };
}
