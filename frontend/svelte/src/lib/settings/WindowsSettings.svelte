<script lang="ts">
  import "./WindowsSettings.css";
  import { onMount, tick, untrack } from "svelte";
  import NoMatches from "../shell/NoMatches.svelte";
  import type { Snippet } from "svelte";
  import AppleSwitch from "../shell/AppleSwitch.svelte";
  import { openSelectMenu } from "../shell/os-choice-menu.ts";
  import { WALLPAPERS, type WallpaperId } from "../shell/wallpaper-store.ts";
  import type { SettingsSectionId } from "./settings-sections.ts";
  import {
    filterWinRows,
    winPageById,
    WIN_PAGES,
    type WinPageId,
    type WinRow,
  } from "./windows-settings-nav.ts";

  let {
    activeSection = null,
    query = $bindable(""),
    navOpen = $bindable(false),
    role = null,
    deviceLabel = null,
    themeMode = "system",
    themeModeLabel = "System",
    updateChannel = null,
    activeWallpaper = "auto",
    reducedMotion = false,
    reduceGlass = false,
    highContrast = false,
    saving = false,
    onTheme,
    onWallpaper,
    onA11y,
    onSelectSection,
    detail,
    preferenceStatus,
  }: {
    activeSection?: SettingsSectionId | null;
    query?: string;
    navOpen?: boolean;
    role?: "viewer" | "operator" | "owner" | null;
    deviceLabel?: string | null;
    themeMode?: "system" | "light" | "dark";
    themeModeLabel?: string;
    updateChannel?: string | null;
    activeWallpaper?: WallpaperId;
    reducedMotion?: boolean;
    reduceGlass?: boolean;
    highContrast?: boolean;
    saving?: boolean;
    onTheme?: (theme: "system" | "light" | "dark") => void;
    onWallpaper?: (id: WallpaperId) => void;
    onA11y?: (key: "reduceGlass" | "highContrast" | "reducedMotion", checked: boolean) => void | Promise<unknown>;
    onSelectSection?: (id: SettingsSectionId | null) => void;
    detail: Snippet<[SettingsSectionId]>;
    preferenceStatus?: Snippet;
  } = $props();

  let pageId = $state<WinPageId>("home");
  let openRow = $state<WinRow | null>(null);

  // Alfa can navigate here after mount. Keep the user's current page when
  // multiple Windows pages link to the same settings section.
  $effect(() => {
    const section = activeSection;
    untrack(() => {
      if (!section || openRow?.section === section) return;
      const destination = WIN_PAGES.find((item) => item.rows.some((row) => row.section === section));
      if (!destination) return;
      pageId = destination.id;
      openRow = destination.rows.find((row) => row.section === section) ?? null;
      query = "";
      navOpen = false;
    });
  });
  let now = $state(new Date());
  let canEdit = $derived(role === "owner" && !saving);
  let root: HTMLDivElement;

  async function toggleNavigation(open: boolean) {
    if (open === navOpen) return;
    navOpen = open;
    await tick();
    root?.querySelector<HTMLElement>(open ? ".win-nav-btn.is-active" : ".win-main .win-sections-toggle")?.focus();
  }

  let page = $derived(winPageById(pageId));
  let hits = $derived(filterWinRows(query));
  let name = $derived(deviceLabel?.trim() || "This browser");
  let initial = $derived(name.slice(0, 1).toUpperCase());
  let roleText = $derived(role ? role[0].toUpperCase() + role.slice(1) : "Signed in");
  let photos = $derived(WALLPAPERS.filter((item) => item.url));
  let clock = $derived(new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(now));
  let clockDate = $derived(new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(now));
  let timeZone = $derived(Intl.DateTimeFormat().resolvedOptions().timeZone || "Local");
  let region = $derived(typeof navigator === "undefined" ? "" : navigator.language);

  onMount(() => {
    const timer = setInterval(() => { now = new Date(); }, 1000);
    return () => clearInterval(timer);
  });

  function showPage(id: WinPageId) {
    query = "";
    pageId = id;
    openRow = null;
    void toggleNavigation(false);
    onSelectSection?.(null);
  }

  function activate(row: WinRow) {
    if (row.page && !row.section) {
      showPage(row.page);
      return;
    }
    if (!row.section) return;
    const containingPage = row.page ?? WIN_PAGES.find((item) => item.rows.includes(row))?.id;
    if (containingPage) pageId = containingPage;
    query = "";
    openRow = row;
    void toggleNavigation(false);
    onSelectSection?.(row.section);
  }

  function onColorHit(event: MouseEvent) {
    const select = (event.currentTarget as HTMLElement).parentElement?.querySelector("select");
    if (!(select instanceof HTMLSelectElement)) return;
    event.preventDefault();
    openSelectMenu(select, (next) => {
      const value = (next.currentTarget as HTMLSelectElement).value;
      if (value === "light" || value === "dark" || value === "system") onTheme?.(value);
    });
  }
</script>

{#snippet glyph(icon: string, tint: string)}
  <svg class="win-ico" viewBox="0 0 24 24" style:color={tint} aria-hidden="true">
    {#if icon === "home"}
      <path fill="currentColor" d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" />
    {:else}
      <use href={`#${icon}`} />
    {/if}
  </svg>
{/snippet}

{#snippet rowButton(row: WinRow)}
  <button
    type="button"
    class="win-row"
    data-settings-section={row.section}
    onclick={() => activate(row)}
  >
    {@render glyph(row.icon, row.tint)}
    <span class="win-row-copy">
      <span class="win-row-title">{row.title}</span>
      <span class="win-row-sub">{row.subtitle}</span>
    </span>
    <svg class="win-chevron" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-right" /></svg>
  </button>
{/snippet}

<div class="win-settings" bind:this={root} class:nav-open={navOpen}>
  <aside class="win-nav" aria-label="Settings">
    <button type="button" class="win-sections-toggle" onclick={() => toggleNavigation(false)}>Back</button>
    <button type="button" class="win-profile" onclick={() => showPage("account")}>
      <span class="win-avatar" aria-hidden="true">{initial}</span>
      <span>
        <span class="win-profile-name">{name}</span>
        <span class="win-profile-sub">{roleText}</span>
      </span>
    </button>
    <nav class="win-nav-list" aria-label="Settings pages">
      {#each WIN_PAGES as item (item.id)}
        <button
          type="button"
          class="win-nav-btn"
          class:is-active={pageId === item.id && !query}
          aria-current={pageId === item.id && !query ? "page" : undefined}
          onclick={() => showPage(item.id)}
        >
          {@render glyph(item.icon, item.tint)}
          <span>{item.label}</span>
        </button>
      {/each}
    </nav>
  </aside>

  <div class="win-main">
    <button type="button" class="win-sections-toggle" aria-expanded={navOpen} onclick={() => toggleNavigation(true)}>
      Sections
    </button>
    <div class="win-search">
      <div class="win-search-field">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
        <label class="sr-only" for="win-settings-search">Search settings</label>
        <input id="win-settings-search" type="search" bind:value={query}
          onkeydown={(event) => {
            if (event.key === "Enter" && !event.isComposing && hits.length) activate(hits[0]);
          }}
          placeholder={'Try "wallpaper"'} />
      </div>
    </div>

    {#if !openRow && (pageId === "home" || pageId === "personalization")}
      {@render preferenceStatus?.()}
    {/if}
    {#if query.trim()}
      <h1 class="win-settings-title">Search</h1>
      <div class="win-card">
        {#each hits as row (row.id)}
          {@render rowButton(row)}
        {:else}
          <NoMatches message="No settings match your search." reset={() => { query = ""; }} />
        {/each}
      </div>
    {:else if openRow?.section}
      <div class="win-title-row">
        <button type="button" class="win-back" onclick={() => { openRow = null; onSelectSection?.(null); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-left" /></svg>
          {page.label}
        </button>
        <h1 class="win-settings-title">{openRow.title}</h1>
      </div>
      <div class="win-detail">{@render detail(openRow.section)}</div>
    {:else if pageId === "home"}
      <h1 class="win-settings-title">Home</h1>
      <div class="win-hero">
        <div class="win-device">
          <span class="win-device-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><use href="#g-disk" /></svg>
          </span>
          <div>
            <strong>{name}</strong>
            <span>{roleText}</span>
            <button type="button" class="win-device-link" onclick={() => showPage("account")}>Account</button>
          </div>
        </div>
        <div class="win-chips">
          <button type="button" class="win-chip" onclick={() => showPage("personalization")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-moon" /></svg>
            <span><strong>Color mode</strong><span>{themeModeLabel}</span></span>
          </button>
          <button type="button" class="win-chip" onclick={() => showPage("update")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-download" /></svg>
            <span><strong>Software update</strong><span>{updateChannel ?? "Channel"}</span></span>
          </button>
        </div>
      </div>
      <div class="win-home">
        <section class="win-card" aria-label="Recommended settings">
          <h2 class="win-card-title">Recommended settings</h2>
          {#each page.rows as row (row.id)}
            {@render rowButton(row)}
          {/each}
        </section>
        <section class="win-card" aria-label="Personalize">
          <h2 class="win-card-title">Personalize your device</h2>
          <div class="win-thumbs">
            {#each photos as photo (photo.id)}
              <button
                type="button"
                class="win-thumb"
                disabled={!canEdit}
                class:is-on={activeWallpaper === photo.id}
                aria-label={photo.label}
                aria-pressed={activeWallpaper === photo.id}
                onclick={() => onWallpaper?.(photo.id)}
              >
                <img src={photo.url} alt="" />
              </button>
            {/each}
          </div>
          <div class="win-choice">
            <span class="win-row-title">Color mode</span>
            <div class="win-choice-box">
              <label class="sr-only" for="win-color-mode">Color mode</label>
              <select id="win-color-mode" disabled={!canEdit} tabindex="-1" value={themeMode} onchange={(event) => {
                const value = event.currentTarget.value;
                event.currentTarget.value = themeMode;
                if (value === "light" || value === "dark" || value === "system") onTheme?.(value);
              }}>
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
              <button type="button" class="os-choice-hit" disabled={!canEdit} aria-label={"Color mode, " + themeModeLabel} onclick={onColorHit}></button>
            </div>
          </div>
        </section>
      </div>
    {:else if pageId === "time"}
      <h1 class="win-settings-title">Time & language</h1>
      <div class="win-time-head">
        <div>
          <p class="win-clock">{clock}</p>
          <p class="win-clock-date">{clockDate}</p>
        </div>
        <div class="win-time-facts">
          <p><span>Time zone</span>{timeZone}</p>
          <p><span>Region</span>{region || "Browser locale"}</p>
        </div>
      </div>
      <p class="win-note">Date and time follow this browser. MSO does not change the host clock.</p>
    {:else if pageId === "accessibility"}
      <h1 class="win-settings-title">Accessibility</h1>
      <h2 class="win-group">Vision</h2>
      <div class="win-card">
        <div class="win-row">
          {@render glyph("g-accessibility", "#38bdf8")}
          <span class="win-row-copy">
            <span class="win-row-title">Contrast</span>
            <span class="win-row-sub">Stronger borders and text</span>
          </span>
          <AppleSwitch id="win-contrast" checked={highContrast} disabled={!canEdit} ariaLabel="High contrast" onChange={(next) => onA11y?.("highContrast", next)} />
        </div>
        <div class="win-row">
          {@render glyph("g-sun", "#fbbf24")}
          <span class="win-row-copy">
            <span class="win-row-title">Transparency</span>
            <span class="win-row-sub">Reduce glass blur</span>
          </span>
          <AppleSwitch id="win-glass" checked={reduceGlass} disabled={!canEdit} ariaLabel="Reduce glass" onChange={(next) => onA11y?.("reduceGlass", next)} />
        </div>
      </div>
      <h2 class="win-group">Interaction</h2>
      <div class="win-card">
        <div class="win-row">
          {@render glyph("g-hourglass", "#a78bfa")}
          <span class="win-row-copy">
            <span class="win-row-title">Motion</span>
            <span class="win-row-sub">Reduce animation</span>
          </span>
          <AppleSwitch id="win-motion" checked={reducedMotion} disabled={!canEdit} ariaLabel="Reduce motion" onChange={(next) => onA11y?.("reducedMotion", next)} />
        </div>
      </div>
    {:else if pageId === "account"}
      <h1 class="win-settings-title">Account</h1>
      <div class="win-detail">{@render detail("account")}</div>
    {:else if pageId === "update"}
      <h1 class="win-settings-title">Software update</h1>
      <div class="win-detail">{@render detail("updates")}</div>
    {:else}
      <h1 class="win-settings-title">{page.label}</h1>
      {#if pageId === "network"}
        <p class="win-lead">Connections this cockpit can reach. Wi-Fi and adapters stay on the host.</p>
      {:else if pageId === "devices"}
        <div class="win-device win-device-wide">
          <span class="win-device-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><use href="#g-bluetooth" /></svg>
          </span>
          <div>
            <strong>{name}</strong>
            <span>{roleText}</span>
          </div>
        </div>
      {/if}
      <div class="win-card">
        {#each page.rows as row (row.id)}
          {@render rowButton(row)}
        {/each}
      </div>
    {/if}
  </div>
</div>
