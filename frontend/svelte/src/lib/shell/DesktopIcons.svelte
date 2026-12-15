<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import {
    orderDesktopIcons,
    readDesktopIconOrder,
    visibleDesktopIcons,
    type DesktopIconDef,
  } from "./desktop-icons-data.ts";
  import {
    clampIconPoint,
    placeShortcuts,
    dragRect,
    gridPoint,
    ICON_CELL_H,
    ICON_CELL_W,
    ICON_ROWS,
    readSavedIconPositions,
    rectsOverlap,
    writeDesktopIconPositions,
    type IconPoint,
    type ScreenRect,
  } from "./desktop-icon-pos.ts";
  import type { ContextMenuItem } from "./context-menu-store.ts";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import { resolveAppIcon } from "./app-icons.ts";
  import type { ChromeProfile } from "./chrome-profile.ts";

  let {
    role = null,
    chrome = "macos",
    onOpenApp,
    onContextMenu,
  }: {
    role?: "viewer" | "operator" | "owner" | null;
    chrome?: ChromeProfile;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onContextMenu?: (event: MouseEvent, items: ContextMenuItem[]) => void;
  } = $props();

  // The shell is client-only (`ssr = false`); the guarded store accessor keeps this
  // safe even if that changes, and reading here avoids a default-order flash on reload.
  let order = $state<readonly string[]>(readDesktopIconOrder());
  let positions = $state<Record<string, IconPoint>>(readSavedIconPositions(visibleDesktopIcons(untrack(() => role)).map((icon) => icon.app)));
  let draggingApp = $state<string | null>(null);
  let selected = $state<string[]>([]);
  let band = $state<ScreenRect | null>(null);
  let status = $state("");
  let storageBlocked = $state(false);
  let gridEl = $state<HTMLUListElement | null>(null);
  let gridWidth = $state(0);
  let floorH = $state(ICON_ROWS * ICON_CELL_H);

  // A drop leaves a click behind in some browsers. Suppress only the apps involved in
  // that drop, and only for a moment: every other icon stays clickable.
  const SUPPRESS_OPEN_MS = 250;
  const suppressedApps = new Set<string>();
  let suppressTimer: ReturnType<typeof setTimeout> | undefined;

  let icons = $derived<DesktopIconDef[]>(orderDesktopIcons(visibleDesktopIcons(role), order));

  function openIcon(icon: DesktopIconDef) {
    if (suppressedApps.has(icon.app)) return;
    onOpenApp(icon.app, icon.title, icon.payload, icon.multi);
  }

  function suppressOpen(...apps: readonly string[]) {
    for (const app of apps) suppressedApps.add(app);
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(() => {
      suppressedApps.clear();
      suppressTimer = undefined;
    }, SUPPRESS_OPEN_MS);
  }

  function clearOpenSuppression() {
    if (suppressedApps.size === 0) return;
    suppressedApps.clear();
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = undefined;
  }

  onDestroy(() => {
    if (suppressTimer) clearTimeout(suppressTimer);
  });

  // Restore the saved layout as a unit so a clipped column cannot land on its neighbour.
  let visiblePositions = $derived(
    Object.values(positions).every(({ x, y }) => x >= 0 && x + ICON_CELL_W <= gridWidth && y >= 0)
      ? positions : {} as Record<string, IconPoint>,
  );

  function pointFor(app: string, index: number): IconPoint {
    const saved = visiblePositions[app];
    if (saved) return saved;
    const availableCols = Math.max(1, Math.floor(gridWidth / ICON_CELL_W));
    const rows = Math.max(ICON_ROWS, Math.ceil(icons.length / availableCols));
    const base = gridPoint(index, ICON_CELL_W, ICON_CELL_H, rows);
    const originX = chrome === "windows" ? 0 : Math.max(0, gridWidth - Math.ceil(icons.length / rows) * ICON_CELL_W);
    return { x: originX + base.x, y: base.y + 8 };
  }

  let layerH = $derived.by(() => {
    let max = floorH;
    icons.forEach((icon, index) => {
      max = Math.max(max, pointFor(icon.app, index).y + ICON_CELL_H);
    });
    return max;
  });

  function persistPositions(next: Record<string, IconPoint>, message: string) {
    positions = next;
    storageBlocked = !writeDesktopIconPositions(next);
    status = storageBlocked ? `${message} Place saved for this session only.` : message;
  }

  function placedMap(overrides?: Record<string, IconPoint>): Record<string, IconPoint> {
    const next: Record<string, IconPoint> = { ...visiblePositions, ...overrides };
    icons.forEach((icon, index) => {
      if (!next[icon.app]) next[icon.app] = pointFor(icon.app, index);
    });
    return next;
  }

  function focusTile(app: string) {
    const tiles = gridEl?.querySelectorAll<HTMLButtonElement>(".desktop-icon-tile");
    if (!tiles) return;
    for (const tile of tiles) {
      if (tile.dataset.app === app) {
        tile.focus();
        return;
      }
    }
  }

  function boundsFor(): { w: number; h: number } {
    const box = gridEl?.getBoundingClientRect();
    return {
      w: Math.max(box?.width ?? ICON_CELL_W, ICON_CELL_W),
      h: Math.max(floorH, box?.height ?? floorH),
    };
  }

  function startPlace(event: PointerEvent, icon: DesktopIconDef, index: number) {
    if (event.button !== 0) return;
    clearOpenSuppression();
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    if (!additive && !selected.includes(icon.app)) selected = [icon.app];
    const group = !additive && selected.includes(icon.app) ? selected.slice() : [icon.app];
    const origins: Record<string, IconPoint> = {};
    for (const app of group) {
      const at = icons.findIndex((item) => item.app === app);
      origins[app] = pointFor(app, at >= 0 ? at : index);
    }
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    const tile = event.currentTarget as HTMLElement;
    tile.setPointerCapture(event.pointerId);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      draggingApp = icon.app;
      const next = { ...visiblePositions };
      for (const app of group) {
        const raw = { x: origins[app].x + dx, y: origins[app].y + dy };
        if (raw.y + ICON_CELL_H + 24 > floorH) floorH = Math.round(raw.y + ICON_CELL_H + 24);
        next[app] = clampIconPoint(raw, boundsFor());
      }
      positions = next;
    };

    const onUp = () => {
      tile.removeEventListener("pointermove", onMove);
      tile.removeEventListener("pointerup", onUp);
      tile.removeEventListener("pointercancel", onUp);
      draggingApp = null;
      if (moved) {
        suppressOpen(icon.app);
        persistPositions(placeShortcuts(placedMap(), origins), group.length > 1 ? `Moved ${group.length} items.` : `Moved ${icon.title}.`);
        return;
      }
      if (additive) {
        selected = selected.includes(icon.app)
          ? selected.filter((app) => app !== icon.app)
          : [...selected, icon.app];
        return;
      }
      selected = [icon.app];
    };

    tile.addEventListener("pointermove", onMove);
    tile.addEventListener("pointerup", onUp);
    tile.addEventListener("pointercancel", onUp);
  }

  function iconsInside(rect: ScreenRect): string[] {
    const hits: string[] = [];
    const cells = gridEl?.querySelectorAll<HTMLElement>(".desktop-icon-cell") ?? [];
    cells.forEach((cell) => {
      const app = cell.querySelector<HTMLElement>("[data-app]")?.dataset.app;
      if (!app) return;
      const box = cell.getBoundingClientRect();
      if (rectsOverlap(rect, { x: box.left, y: box.top, w: box.width, h: box.height })) hits.push(app);
    });
    return hits;
  }

  function cleanUp(apps: readonly string[]) {
    const next = { ...visiblePositions };
    for (const app of apps) delete next[app];
    persistPositions(next, "Cleaned up.");
  }

  function openIconMenu(event: MouseEvent, icon: DesktopIconDef) {
    event.preventDefault();
    event.stopPropagation();
    if (!selected.includes(icon.app)) selected = [icon.app];
    const picked = icons.filter((item) => selected.includes(item.app));
    const rows = picked.length > 0 ? picked : [icon];
    const openLabel = rows.length > 1 ? `Open ${rows.length} items` : "Open";
    const items: ContextMenuItem[] = [
      { id: "icon-open", label: openLabel, onSelect: () => { for (const row of rows) openIcon(row); } },
    ];
    if (rows.length === 1 && icon.multi) {
      items.push({
        id: "icon-new",
        label: chrome === "windows" ? "New window" : "New Window",
        onSelect: () => onOpenApp(icon.app, icon.title, icon.payload, true),
      });
    }
    items.push({ type: "sep" });
    items.push({
      id: "icon-clean",
      label: chrome === "windows" ? "Align to grid" : "Clean Up",
      onSelect: () => cleanUp(rows.map((row) => row.app)),
    });
    onContextMenu?.(event, items);
  }

  onMount(() => {
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".os-desktop-stage")) return;
      if (target.closest(".desktop-icon-tile, .win-frame, .app-dock, .macos-menubar, .win-taskbar, .desktop-widget-layer, .desktop-top-widgets, .ctx-menu, input, textarea, select, button, a")) return;
      const sx = event.clientX;
      const sy = event.clientY;
      const additive = event.shiftKey;
      const base = additive ? selected.slice() : [];
      let moved = false;
      const onMove = (ev: PointerEvent) => {
        const rect = dragRect(sx, sy, ev.clientX, ev.clientY);
        if (rect.w + rect.h < 6) return;
        moved = true;
        band = rect;
        const hits = iconsInside(rect);
        selected = additive ? [...new Set([...base, ...hits])] : hits;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        band = null;
        if (!moved) selected = [];
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  });

  /** Shift plus the arrow keys nudges the selected icon. Alt is not used because
   *  Alt plus Left is the browser Back shortcut. */
  async function handleTileKeydown(event: KeyboardEvent, icon: DesktopIconDef, index: number) {
    clearOpenSuppression();
    if (!event.shiftKey) return;
    const stepX = event.key === "ArrowLeft" ? -ICON_CELL_W : event.key === "ArrowRight" ? ICON_CELL_W : 0;
    const stepY = event.key === "ArrowUp" ? -ICON_CELL_H : event.key === "ArrowDown" ? ICON_CELL_H : 0;
    if (stepX === 0 && stepY === 0) return;
    event.preventDefault();
    selected = [icon.app];
    const origin = pointFor(icon.app, index);
    const box = gridEl?.getBoundingClientRect();
    const next = clampIconPoint(
      { x: origin.x + stepX, y: origin.y + stepY },
      { w: Math.max(box?.width ?? ICON_CELL_W * 3, ICON_CELL_W), h: Math.max(floorH, box?.height ?? floorH) },
    );
    if (next.x === origin.x && next.y === origin.y) {
      status = "Already at the edge.";
      return;
    }
    persistPositions(placeShortcuts(placedMap({ [icon.app]: next }), { [icon.app]: origin }), `Moved ${icon.title}.`);
    await tick();
    focusTile(icon.app);
  }
</script>

<div
  class="desktop-icons"
  role="region"
  aria-label="Desktop shortcuts"
  aria-describedby="desktop-icons-reorder-hint"
  data-icon-count={icons.length}
>
  <p id="desktop-icons-reorder-hint" class="sr-only">
    Click selects an icon. Shift click adds to the selection. Drag on empty wallpaper draws a selection box. Double-click opens. Drag places the selection. Shift plus an arrow key nudges the focused icon.
    {storageBlocked ? "The place is saved for this session only." : "The place is saved on this device."}
  </p>
  <p class="sr-only" role="status" aria-live="polite">{status}</p>
  <ul
    bind:this={gridEl}
    bind:clientWidth={gridWidth}
    style:visibility={gridWidth > 0 ? undefined : "hidden"}
    class="desktop-icons-grid"
    role="list"
    data-dragging-app={draggingApp ?? undefined}
    style:min-height={`${layerH}px`}
  >
    {#each icons as icon, index (icon.app)}
      {@const visual = resolveAppIcon(icon.app, chrome)}
      {@const artKind = !visual.image ? "monogram" : visual.brandBg ? "brand" : "image"}
      {@const spot = pointFor(icon.app, index)}
      <li class="desktop-icon-cell" style:left={`${spot.x}px`} style:top={`${spot.y}px`}>
        <button
          type="button"
          class="desktop-icon-tile"
          class:is-dragging={draggingApp === icon.app}
          class:is-selected={selected.includes(icon.app)}
          data-app={icon.app}
          data-dragging={draggingApp === icon.app ? "true" : undefined}
          aria-pressed={selected.includes(icon.app)}
          title={icon.title}
          aria-label={`Open ${icon.title}`}
          onpointerdown={(event) => startPlace(event, icon, index)}
          oncontextmenu={(event) => openIconMenu(event, icon)}
          onkeydown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); openIcon(icon); return; }
            handleTileKeydown(event, icon, index);
          }}
          ondblclick={() => openIcon(icon)}
        >
          <span
            class="desktop-icon-art"
            data-art-kind={artKind}
            aria-hidden="true"
          >
            <AppSquircleIcon app={icon.app} {chrome} />
          </span>
          <span class="desktop-icon-label" class:single={!icon.title.includes(" ")}>{icon.title}</span>
        </button>
      </li>
    {/each}
  </ul>
  {#if band}
    <div class="desktop-marquee" style:left={`${band.x}px`} style:top={`${band.y}px`} style:width={`${band.w}px`} style:height={`${band.h}px`}></div>
  {/if}
</div>

<style>
  .desktop-icons {
    min-width: 0;
    pointer-events: none;
  }

  .desktop-icon-cell,
  .desktop-icon-tile {
    pointer-events: auto;
  }

  .desktop-icons-grid {
    list-style: none;
    position: relative;
    margin: 0;
    padding: 0;
    min-width: 0;
    width: 100%;
    min-height: 18rem;
  }

  .desktop-icon-cell {
    position: absolute;
    width: min(5.25rem, 84px);
    min-width: 0;
  }

  .desktop-icon-tile {
    width: 100%;
    /* Keep a common drag center for one- and two-line labels. */
    height: 92px;
    padding: 4px 2px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 4px;
    text-align: center;
    background: transparent;
    color: #ffffff;
    border: 1px solid transparent;
    border-radius: 0.625rem;
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease,
      transform 120ms ease;
  }

  .desktop-icon-tile:hover {
    background: rgba(255, 255, 255, 0.16);
    border-color: rgba(255, 255, 255, 0.28);
    backdrop-filter: blur(8px);
  }

  .desktop-icon-tile:active {
    transform: scale(0.96);
  }

  .desktop-icon-tile.is-dragging {
    opacity: 0.72;
    cursor: grabbing;
    z-index: 2;
  }

  .desktop-marquee {
    position: fixed;
    z-index: 40;
    pointer-events: none;
    border: 1px solid color-mix(in srgb, var(--accent) 80%, white);
    background: color-mix(in srgb, var(--accent) 28%, transparent);
    border-radius: 2px;
  }

  .desktop-icon-tile.is-selected {
    background: color-mix(in srgb, var(--accent) 72%, transparent);
  }

  .desktop-icon-tile.is-selected .desktop-icon-label {
    color: #ffffff;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
  }

  .desktop-icon-art {
    width: min(3rem, 48px);
    height: min(3rem, 48px);
    overflow: hidden;
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  /* OS image artwork already carries its own silhouette, so a plate behind it would
     show as a coloured ring. A brand mark is a transparent logo on a painted plate,
     which needs the same rounded tile and shadow as a monogram. */
  .desktop-icon-cell .desktop-icon-art[data-art-kind="image"] {
    border-radius: 0;
    box-shadow: none;
  }

  .desktop-icon-cell .desktop-icon-art[data-art-kind="brand"],
  .desktop-icon-cell .desktop-icon-art[data-art-kind="monogram"] {
    border-radius: 22%;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.34);
  }

  /* Wallpaper contrast is independent of the window theme. Reserve two
     lines within the 96px grid cell and expose the full label on hover. */
  .desktop-icon-label {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    width: 100%;
    font-size: min(0.8125rem, 13px);
    font-weight: 550;
    line-height: 1.2;
    color: inherit;
    text-shadow: 0 1px 3px rgb(0 0 0 / 90%), 0 0 6px rgb(0 0 0 / 67%);
    overflow: hidden;
    text-wrap: balance;
  }
  .desktop-icon-label.single {
    display: block;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: min(0.75rem, 12px);
    font-weight: 500;
    letter-spacing: -0.015em;
  }
</style>
