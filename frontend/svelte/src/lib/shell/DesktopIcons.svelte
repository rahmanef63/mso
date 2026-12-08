<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import {
    DESKTOP_ICONS,
    moveDesktopIcon,
    orderDesktopIcons,
    readDesktopIconOrder,
    visibleDesktopIcons,
    writeDesktopIconOrder,
    type DesktopIconDef,
  } from "./desktop-icons-data.ts";
  import { resolveAppIcon } from "./app-icons.ts";
  import type { ChromeProfile } from "./chrome-profile.ts";

  let {
    role = null,
    chrome = "macos",
    onOpenApp,
  }: {
    role?: "viewer" | "operator" | "owner" | null;
    chrome?: ChromeProfile;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
  } = $props();

  // The shell is client-only (`ssr = false`); the guarded store accessor keeps this
  // safe even if that changes, and reading here avoids a default-order flash on reload.
  let order = $state<readonly string[]>(readDesktopIconOrder());
  let draggingApp = $state<string | null>(null);
  let dropTargetApp = $state<string | null>(null);
  let status = $state("");
  let storageBlocked = $state(false);
  let gridEl = $state<HTMLUListElement | null>(null);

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

  /** The arrangement of every known icon, including owner-only icons hidden by the
   *  current role. Moving a visible icon here keeps those hidden slots in place. */
  function fullOrder(): readonly string[] {
    return orderDesktopIcons(DESKTOP_ICONS, order).map((icon) => icon.app);
  }

  /** Persists a reorder and announces the outcome. A blocked store only costs
   *  durability, so the live region says the move lasts for this session. */
  function persistOrder(next: readonly string[], message: string) {
    order = next;
    storageBlocked = !writeDesktopIconOrder(next);
    status = storageBlocked ? `${message} Order saved for this session only.` : message;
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

  function startDrag(event: DragEvent, icon: DesktopIconDef) {
    draggingApp = icon.app;
    dropTargetApp = null;
    if (!event.dataTransfer) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", icon.app);
  }

  function dragOver(event: DragEvent, target: DesktopIconDef) {
    if (!draggingApp) return;
    if (draggingApp === target.app) {
      dropTargetApp = null;
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    dropTargetApp = target.app;
  }

  function dropIcon(event: DragEvent, target: DesktopIconDef) {
    const source = draggingApp;
    if (!source) return;
    event.preventDefault();
    const current = fullOrder();
    const next = moveDesktopIcon(current, source, target.app);
    draggingApp = null;
    dropTargetApp = null;
    // Even a no-op drop can synthesise a click, so suppress both tiles involved.
    suppressOpen(source, target.app);
    if (next === current) return;
    persistOrder(next, "Desktop order updated.");
  }

  /** Shift plus the arrow keys is the keyboard alternative to dragging. Alt is not
   *  used because Alt plus Left is the browser Back shortcut. */
  async function handleTileKeydown(event: KeyboardEvent, icon: DesktopIconDef) {
    clearOpenSuppression();
    if (!event.shiftKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    const visible = icons.map((item) => item.app);
    const from = visible.indexOf(icon.app);
    if (from === -1) return;
    const to = event.key === "ArrowLeft" ? from - 1 : from + 1;
    if (to < 0) {
      status = "Already first.";
      return;
    }
    if (to >= visible.length) {
      status = "Already last.";
      return;
    }
    const current = fullOrder();
    const next = moveDesktopIcon(current, icon.app, visible[to]);
    if (next === current) return;
    persistOrder(next, `Moved ${icon.title} to position ${to + 1} of ${visible.length}.`);
    await tick();
    focusTile(icon.app);
  }

  function endDrag() {
    draggingApp = null;
    dropTargetApp = null;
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
    Drag an icon onto another icon to reorder the desktop, or press Shift plus Arrow Left or
    Arrow Right to move the focused icon.
    {storageBlocked ? "The order is saved for this session only." : "The order is saved on this device."}
  </p>
  <p class="sr-only" role="status" aria-live="polite">{status}</p>
  <ul bind:this={gridEl} class="desktop-icons-grid" role="list" data-dragging-app={draggingApp ?? undefined}>
    {#each icons as icon (icon.app)}
      {@const visual = resolveAppIcon(icon.app, chrome)}
      {@const artKind = !visual.image ? "monogram" : visual.brandBg ? "brand" : "image"}
      <li class="desktop-icon-cell">
        <button
          type="button"
          class="desktop-icon-tile"
          class:is-dragging={draggingApp === icon.app}
          class:is-drop-target={dropTargetApp === icon.app && draggingApp !== icon.app}
          data-app={icon.app}
          data-dragging={draggingApp === icon.app ? "true" : undefined}
          aria-label={`Open ${icon.title}`}
          draggable="true"
          onpointerdown={clearOpenSuppression}
          onkeydown={(event) => handleTileKeydown(event, icon)}
          ondragstart={(event) => startDrag(event, icon)}
          ondragover={(event) => dragOver(event, icon)}
          ondrop={(event) => dropIcon(event, icon)}
          ondragend={endDrag}
          onclick={() => openIcon(icon)}
        >
          <span
            class="desktop-icon-art"
            data-art-kind={artKind}
            style:background={visual.image ? visual.brandBg ?? "transparent" : visual.gradient}
            aria-hidden="true"
          >
            {#if visual.image}
              <img
                class:desktop-icon-brand-mark={Boolean(visual.brandScale)}
                src={visual.image}
                alt=""
                loading="lazy"
                width="48"
                height="48"
                draggable="false"
                style:width={visual.brandScale ?? "100%"}
                style:height={visual.brandScale ?? "100%"}
                style:transform={visual.markScale ? `scale(${visual.markScale})` : undefined}
              />
            {:else}
              <span class="desktop-icon-badge">{icon.badge}</span>
            {/if}
          </span>
          <span class="desktop-icon-label">{icon.title}</span>
        </button>
      </li>
    {/each}
  </ul>
</div>

<style>
  .desktop-icons {
    min-width: 0;
    width: 100%;
  }

  .desktop-icons-grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(5.25rem, 100%), 1fr));
    gap: 0.5rem 0.375rem;
    min-width: 0;
  }

  .desktop-icon-cell {
    min-width: 0;
  }

  .desktop-icon-tile {
    width: 100%;
    min-height: 5.25rem;
    padding: 0.4rem 0.25rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 0.35rem;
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
    opacity: 0.45;
    cursor: grabbing;
  }

  .desktop-icon-tile.is-drop-target {
    background: rgba(255, 255, 255, 0.22);
    border-color: rgba(255, 255, 255, 0.55);
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.45), 0 10px 24px rgba(0, 0, 0, 0.2);
  }

  .desktop-icon-art {
    width: 3rem;
    height: 3rem;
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

  .desktop-icon-art img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transform-origin: center;
    display: block;
  }

  .desktop-icon-art img.desktop-icon-brand-mark {
    object-fit: contain;
  }

  .desktop-icon-badge {
    font-size: 0.875rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: #ffffff;
  }

  .desktop-icon-label {
    display: block;
    width: 100%;
    max-width: 100%;
    font-size: 0.72rem;
    font-weight: 600;
    line-height: 1.25;
    color: var(--label, #1c1c1e);
    text-shadow: 0 1px 2px rgba(255, 255, 255, 0.6);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .desktop-icon-label {
      color: #ffffff;
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85), 0 0 8px rgba(0, 0, 0, 0.55);
    }
  }

  :global(:root[data-theme="dark"]) .desktop-icon-label {
    color: #ffffff;
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85), 0 0 8px rgba(0, 0, 0, 0.55);
  }
</style>
