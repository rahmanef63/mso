// Geometry probes for the first-open browser journey. Kept in a module so the journey file
// stays inside the architecture ratchet while the assertions stay readable.

export const windowTitles = (page) => page.evaluate(() =>
  [...document.querySelectorAll("[aria-label$=' title bar']")].map((el) => el.getAttribute("aria-label")));

/** Icon cells vs widget cards, icon column count, and the gap between the icon grid and the
 *  usable right edge (non-zero means a reserved band is still in force). */
export const measureDesktop = (page) => page.evaluate(() => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  const icons = [...document.querySelectorAll(".desktop-icon-cell")].map(box);
  const cards = [...document.querySelectorAll(".desktop-widget-layer .widget-card")].map(box);
  const hits = [];
  for (const i of icons) for (const c of cards) {
    const w = Math.min(i.r, c.r) - Math.max(i.l, c.l);
    const h = Math.min(i.b, c.b) - Math.max(i.t, c.t);
    if (w > 0.5 && h > 0.5) hits.push(Math.round(w * h));
  }
  const grid = document.querySelector(".desktop-icons");
  const layer = document.querySelector(".desktop-backdrop-layer");
  const paddingRight = layer ? parseFloat(getComputedStyle(layer).paddingRight) : 0;
  return {
    icons: icons.length,
    cards: cards.length,
    columns: new Set(icons.map((i) => Math.round(i.l))).size,
    hits,
    gridRight: grid ? Math.round(grid.getBoundingClientRect().right) : 0,
    usableRight: layer ? Math.round(layer.getBoundingClientRect().right - paddingRight) : 0,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  };
});
