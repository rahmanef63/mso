<script lang="ts">
  import { tick } from "svelte";
  import "./ContextMenu.css";
  import ContextMenuItems from "./ContextMenuItems.svelte";
  import { clampMenuPosition, submenuPosition, type ContextMenuAction, type ContextMenuState } from "./context-menu-store";

  let {
    state: menu,
    chrome = "macos",
    onClose,
  }: {
    state: ContextMenuState;
    chrome?: "macos" | "windows" | "dashboard" | "ios" | "android";
    onClose: () => void;
  } = $props();

  let menuEl = $state<HTMLDivElement | null>(null);
  let measuredW = $state(206);
  let measuredH = $state(180);

  let estimatedH = $derived.by(() => {
    let total = 12 + (menu.title ? 26 : 0);
    for (const item of menu.items) {
      total += item.type === "sep" ? 11 : 30;
    }
    return total;
  });

  let position = $derived.by(() => {
    const vw = typeof window === "undefined" ? 1440 : window.innerWidth;
    const vh = typeof window === "undefined" ? 900 : window.innerHeight - 24;
    const w = measuredW > 0 ? measuredW : 206;
    const h = measuredH > 0 ? measuredH : estimatedH;
    return clampMenuPosition(menu.x, menu.y, w, h, vw, vh);
  });

  /** The open submenu. Its position comes from the item that owns it. */
  let submenu = $state.raw<ContextMenuAction | null>(null);
  let subEl = $state<HTMLDivElement | null>(null);
  let subPosition = $state({ x: 0, y: 0 });
  let narrow = $state(false);
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;

  /** Arrow keys stay inside the menu that has focus. */
  const level = () => (subEl?.contains(document.activeElement) ? subEl : menuEl);

  function getFocusableItems(root = level()): HTMLButtonElement[] {
    return root ? Array.from(root.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])')) : [];
  }

  function focusAt(index: number) {
    const list = getFocusableItems();
    if (list.length === 0) return;
    list[((index % list.length) + list.length) % list.length]?.focus();
  }

  // Layout sizes, because both menus open with a scale animation that shrinks their client rects.
  function measure() {
    if (menuEl?.offsetWidth) measuredW = menuEl.offsetWidth;
    if (menuEl?.offsetHeight) measuredH = menuEl.offsetHeight;
  }

  async function openSubmenu(item: ContextMenuAction, owner: HTMLElement, focusFirst: boolean) {
    clearTimeout(hoverTimer);
    submenu = item;
    await tick();
    // In place, the menu grows. Measuring again moves it up so the new items stay on screen.
    if (narrow) measure();
    if (submenu !== item || narrow || !subEl || !menuEl) return;
    const { offsetLeft: left, offsetTop, offsetWidth, scrollTop } = menuEl;
    subPosition = submenuPosition({ left, right: left + offsetWidth, top: offsetTop + owner.offsetTop - scrollTop }, subEl.offsetWidth, subEl.offsetHeight, window.innerWidth, window.innerHeight - 24);
    if (focusFirst) getFocusableItems(subEl)[0]?.focus({ preventScroll: true });
  }

  function closeSubmenu() {
    clearTimeout(hoverTimer);
    const id = submenu?.id;
    submenu = null;
    if (id) menuEl?.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }

  // The delay lets the pointer cross other items on its way to the submenu.
  function hoverItem(item: ContextMenuAction, element: HTMLElement) {
    clearTimeout(hoverTimer);
    if (narrow || item.id === submenu?.id) return;
    if (item.children || submenu) hoverTimer = setTimeout(() => { if (item.children) void openSubmenu(item, element, false); else submenu = null; }, submenu ? 220 : 120);
  }

  function selectItem(item: ContextMenuAction, element: HTMLElement) {
    if (item.disabled) return;
    if (item.children) {
      if (narrow && submenu?.id === item.id) submenu = null;
      // A keyboard press reaches click with no pointer, and moves focus into the submenu.
      else void openSubmenu(item, element, element.matches(":focus-visible"));
      return;
    }
    onClose();
    item.onSelect?.();
  }

  $effect(() => {
    if (!menu.open || menu.items.length === 0) return;
    const prevFocus =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

    let cancelled = false;
    submenu = null;
    narrow = window.matchMedia("(max-width: 640px)").matches;
    void tick().then(() => {
      if (cancelled || !menuEl) return;
      measure();
      const first = getFocusableItems(menuEl)[0];
      first?.focus({ preventScroll: true });
    });

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (menuEl?.contains(target) || subEl?.contains(target))) return;
      onClose();
    };

    const onScroll = (event: Event) => {
      if (event.target instanceof Node && (menuEl?.contains(event.target) || subEl?.contains(event.target))) return;
      onClose();
    };

    const onResize = () => {
      onClose();
    };

    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        if (event.key === "Escape" && submenu) { closeSubmenu(); return; }
        onClose();
        return;
      }

      const list = getFocusableItems();
      if (list.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      const currentIndex = list.indexOf(active as HTMLButtonElement);

      if (event.key === "ArrowDown") {
        event.preventDefault();
        focusAt(currentIndex === -1 ? 0 : currentIndex + 1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        focusAt(currentIndex === -1 ? list.length - 1 : currentIndex - 1);
      } else if (event.key === "Home") {
        event.preventDefault();
        focusAt(0);
      } else if (event.key === "End") {
        event.preventDefault();
        focusAt(list.length - 1);
      } else if (event.key === "ArrowLeft" && submenu) {
        event.preventDefault();
        closeSubmenu();
      } else if (event.key === "ArrowRight" && active?.getAttribute("aria-haspopup") === "menu") {
        event.preventDefault();
        const owner = menu.items.find((item) => item.type !== "sep" && item.id === active.dataset.menuItemId);
        if (owner && owner.type !== "sep") void openSubmenu(owner, active, true);
      } else if (event.key === "Enter" && active && level()?.contains(active)) {
        if (active instanceof HTMLButtonElement && !active.disabled) {
          event.preventDefault();
          active.click();
        }
      }
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeydown, true);

    return () => {
      cancelled = true;
      clearTimeout(hoverTimer);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeydown, true);
      if (prevFocus && typeof prevFocus.focus === "function" && document.contains(prevFocus)) {
        prevFocus.focus({ preventScroll: true });
      }
    };
  });
</script>

{#if menu.open && menu.items.length > 0}
  <div
    class="ctx-backdrop"
    aria-hidden="true"
    onpointerdown={(event) => {
      event.stopPropagation();
      onClose();
    }}
    oncontextmenu={(event) => {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}
  ></div>

  <div
    bind:this={menuEl}
    class="ctx-menu"
    data-chrome={chrome === "windows" ? "windows" : "macos"}
    role="menu"
    aria-label={menu.title ?? "Context menu"}
    tabindex="-1"
    style:left={`${position.x}px`}
    style:top={`${position.y}px`}
    oncontextmenu={(event) => event.preventDefault()}
  >
    {#if menu.title}
      <div class="ctx-title" role="presentation">{menu.title}</div>
    {/if}

    <ContextMenuItems items={menu.items} openId={submenu?.id ?? null} inline={narrow} onHover={hoverItem} onSelect={selectItem} />
  </div>

  {#if submenu && !narrow}
    <div
      bind:this={subEl}
      class="ctx-menu"
      data-chrome={chrome === "windows" ? "windows" : "macos"}
      role="menu"
      aria-label={submenu.label}
      tabindex="-1"
      style:left={`${subPosition.x}px`}
      style:top={`${subPosition.y}px`}
      onpointerenter={() => clearTimeout(hoverTimer)}
      oncontextmenu={(event) => event.preventDefault()}
    >
      <ContextMenuItems items={submenu.children ?? []} openId={null} inline={false} onHover={() => clearTimeout(hoverTimer)} onSelect={selectItem} />
    </div>
  {/if}
{/if}
