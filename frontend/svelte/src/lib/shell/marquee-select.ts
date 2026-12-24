import { dragRect, rectsOverlap, type ScreenRect } from "./desktop-icon-pos.ts";

/** Selection box for any list or grid: drag from empty space, Shift or Ctrl adds, Escape restores.
 *  Mouse only. A finger drag scrolls, so touch keeps its checkboxes. */
export type MarqueeOptions = {
  /** Selector for one selectable item inside the surface. */
  item: string;
  /** Attribute on that item which holds its key. */
  attr: string;
  selected: () => Iterable<string>;
  onSelect: (keys: string[]) => void;
  /** Parts of an item that start a drag of the item instead of a selection box. */
  handle?: string;
  disabled?: boolean;
};

const START_PX = 5, EDGE_PX = 28, STEP_PX = 14;
const CONTROLS = "a, input, textarea, select, label, summary, [contenteditable], [role=menu], [data-no-marquee]";

/** Union of the previous selection (when adding) and every item the box touches, without repeats. */
export function marqueeKeys(base: readonly string[], boxes: ReadonlyMap<string, ScreenRect>, band: ScreenRect): string[] {
  const out = new Set(base);
  for (const [key, box] of boxes) if (rectsOverlap(band, box)) out.add(key);
  return [...out];
}

function scrollerFor(target: Element, surface: HTMLElement): HTMLElement {
  const scrolls = (el: Element) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY);
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (scrolls(el)) return el as HTMLElement;
    if (el === surface) break;
  }
  const inner = [...surface.querySelectorAll<HTMLElement>("ul, ol, [data-marquee-scroll]")].find(scrolls);
  if (inner) return inner;
  for (let el = surface.parentElement; el; el = el.parentElement) if (scrolls(el)) return el;
  return surface;
}

export function marqueeSelect(surface: HTMLElement, options: MarqueeOptions) {
  let opts = options;
  let stop: ((restore: boolean) => void) | null = null;

  function startsOnItem(target: Element): boolean {
    const item = target.closest(opts.item);
    if (!item || !surface.contains(item)) return Boolean(target.closest("button"));
    // A selected item drags as a whole; an unselected one drags only by its icon and name.
    if (opts.handle && target.closest(opts.handle)) return true;
    return new Set(opts.selected()).has(item.getAttribute(opts.attr) ?? "") || (!opts.handle && Boolean(target.closest("button")));
  }

  function down(event: PointerEvent) {
    const target = event.target as Element;
    if (opts.disabled || stop || event.button !== 0 || event.pointerType !== "mouse") return;
    const control = target.closest(CONTROLS);
    if ((control && control !== surface && surface.contains(control)) || startsOnItem(target)) return;
    const scroller = scrollerFor(target, surface);
    const box = scroller.getBoundingClientRect();
    if (event.clientX > box.left + scroller.clientLeft + scroller.clientWidth && target === scroller) return; // scrollbar
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    const before = [...opts.selected()], base = additive ? before : [];
    const x0 = event.clientX + scroller.scrollLeft, y0 = event.clientY + scroller.scrollTop;
    let x = event.clientX, y = event.clientY, band: HTMLElement | null = null, frame = 0;
    const seen = new Map<string, ScreenRect>();

    const draw = () => {
      const { scrollLeft: sx, scrollTop: sy } = scroller;
      // Windowed lists mount rows as they scroll by, so remember each one in content coordinates.
      for (const el of surface.querySelectorAll<HTMLElement>(opts.item)) {
        const r = el.getBoundingClientRect(), key = el.getAttribute(opts.attr);
        if (key !== null) seen.set(key, { x: r.left + sx, y: r.top + sy, w: r.width, h: r.height });
      }
      opts.onSelect(marqueeKeys(base, seen, dragRect(x0, y0, x + sx, y + sy)));
      const clip = scroller.getBoundingClientRect();
      const left = Math.max(clip.left, Math.min(x0 - sx, x)), right = Math.min(clip.right, Math.max(x0 - sx, x));
      const top = Math.max(clip.top, Math.min(y0 - sy, y)), bottom = Math.min(clip.bottom, Math.max(y0 - sy, y));
      if (band) Object.assign(band.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(0, right - left)}px`, height: `${Math.max(0, bottom - top)}px` });
    };
    const autoScroll = () => {
      const clip = scroller.getBoundingClientRect(), was = scroller.scrollTop;
      if (y > clip.bottom - EDGE_PX) scroller.scrollTop += STEP_PX;
      else if (y < clip.top + EDGE_PX) scroller.scrollTop -= STEP_PX;
      if (scroller.scrollTop !== was) draw();
      frame = requestAnimationFrame(autoScroll);
    };
    const move = (ev: PointerEvent) => {
      x = ev.clientX; y = ev.clientY;
      if (!band) {
        if (Math.hypot(x + scroller.scrollLeft - x0, y + scroller.scrollTop - y0) < START_PX) return;
        band = document.createElement("div");
        band.className = "select-band";
        document.body.append(band);
        frame = requestAnimationFrame(autoScroll);
      }
      draw();
    };
    const block = (ev: Event) => ev.preventDefault();
    const swallow = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
    const up = () => stop?.(false);
    const cancel = () => stop?.(true);
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape" && band) { ev.stopPropagation(); ev.preventDefault(); cancel(); } };
    stop = (restore) => {
      stop = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("dragstart", block, true);
      window.removeEventListener("selectstart", block, true);
      if (band) {
        band.remove();
        if (restore) opts.onSelect(before);
        // The release also fires a click; it must not select or open the row under the pointer.
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, true));
      } else if (!restore && !additive && !target.closest(opts.item) && before.length > 0) opts.onSelect([]);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    window.addEventListener("dragstart", block, true);
    window.addEventListener("selectstart", block, true);
  }

  surface.addEventListener("pointerdown", down);
  return {
    update(next: MarqueeOptions) { opts = next; },
    destroy() { stop?.(true); surface.removeEventListener("pointerdown", down); },
  };
}
