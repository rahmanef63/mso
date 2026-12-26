/** Moving the sidebar to the active row must never scroll the workspace. */
export function revealDashboardItem(node: HTMLElement) {
  const nav = node.closest("nav");
  if (!nav) return;
  const item = node.getBoundingClientRect();
  const area = nav.getBoundingClientRect();
  nav.scrollBy({
    top: Math.min(0, item.top - area.top) || Math.max(0, item.bottom - area.bottom),
    left: Math.min(0, item.left - area.left) || Math.max(0, item.right - area.right),
  });
}

/** Keep the selected tile in view without interrupting an active input. */
export function revealDashboardTile(shell: HTMLElement, tile: HTMLElement | null, headerHeight: number) {
  if (!tile) {
    shell.querySelector(".dash-nav")?.scrollTo({ top: 0, left: 0, behavior: "instant" });
    shell.scrollTo({ top: 0, behavior: "instant" });
    return;
  }
  const rect = tile.getBoundingClientRect();
  // A resize can leave the tile's edge visible but its focused input off screen.
  const focused = document.activeElement;
  if (focused && focused !== tile && tile.contains(focused)) {
    const input = focused.getBoundingClientRect();
    if (input.bottom > headerHeight && input.top < window.innerHeight) return;
  }
  if (rect.top < headerHeight || rect.bottom > window.innerHeight) {
    tile.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
  }
  if (document.activeElement?.closest(".dash-nav")) tile.focus({ preventScroll: true });
}
