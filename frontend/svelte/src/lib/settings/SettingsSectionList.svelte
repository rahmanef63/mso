<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import type { SettingsNavMode } from "../shell/shell-design.ts";
  import { filterSections, type SettingsSectionId } from "./settings-sections.ts";

  type ListMode = Extract<SettingsNavMode, "macos-sidebar" | "ios-stack" | "android-list">;
  let {
    mode, query = $bindable(), current, sectionValues, onSelect,
  }: {
    mode: ListMode;
    query: string;
    current: SettingsSectionId | null;
    sectionValues: Partial<Record<SettingsSectionId, string>>;
    onSelect: (section: SettingsSectionId) => void;
  } = $props();

  const groupTitles: Partial<Record<SettingsSectionId, string>> = {
    appearance: "Personalization",
    models: "Agents and tools",
    system: "System and account",
  };
  const appearance = {
    "macos-sidebar": {
      id: "desktop-settings-search", wrap: "sidebar-search", input: undefined,
      list: "sidebar-nav", row: "sidebar-item", placeholder: "Search",
    },
    "ios-stack": {
      id: "ios-settings-search", wrap: "ios-search-wrap", input: "ios-search-input",
      list: "ios-inset-group", row: "ios-group-row", placeholder: "Search",
    },
    "android-list": {
      id: "m3-settings-search", wrap: "m3-search-wrap", input: "m3-search-input",
      list: "m3-settings-list", row: "m3-list-row", placeholder: "Search settings",
    },
  };
  let ui = $derived(appearance[mode]);
  let filteredSections = $derived(filterSections(query));

  function openSearchResult(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.isComposing || !query.trim()) return;
    const first = filteredSections[0];
    if (first) {
      event.preventDefault();
      onSelect(first.id);
    }
  }
</script>

<div class={ui.wrap}>
  {#if mode === "ios-stack" && current === "models"}
    <svg class="settings-search-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
  {/if}
  <label class="sr-only" for={ui.id}>Search settings</label>
  <input id={ui.id} class={ui.input} type="search" bind:value={query}
    onkeydown={openSearchResult} placeholder={ui.placeholder} />
</div>
<nav class={ui.list} id={mode === "macos-sidebar" ? "settings-narrow-list" : undefined} aria-label="Settings sections">
  {#each filteredSections as sec (sec.id)}
    {#if !query.trim() && groupTitles[sec.id]}
      <p class="settings-group-heading">{groupTitles[sec.id]}</p>
    {/if}
    <button type="button" class={[ui.row, { active: mode === "macos-sidebar" && current === sec.id }]}
      aria-current={current === sec.id ? "page" : undefined} data-settings-section={sec.id} onclick={() => onSelect(sec.id)}>
      {#if mode === "ios-stack"}
        <span class="ios-row-icon" style:background={sec.tint} aria-hidden="true">
          <svg class="ios-row-glyph" viewBox="0 0 24 24"><use href={`#${sec.icon}`} /></svg>
        </span>
        <span class="ios-row-label">{sec.label}</span>
        {#if sectionValues[sec.id]}<span class="settings-current">{sectionValues[sec.id]}</span>{/if}
        <span class="ios-row-chevron" aria-hidden="true">&#8250;</span>
      {:else if mode === "android-list"}
        <span class="m3-tonal-icon" style:--m3-tint={sec.tint} aria-hidden="true">
          <svg class="m3-tonal-glyph" viewBox="0 0 24 24"><use href={`#${sec.icon}`} /></svg>
        </span>
        <span class="m3-row-copy">
          <span class="m3-row-title">{sec.label}</span>
          <span class="m3-row-sub">{sec.subtitle}</span>
        </span>
      {:else}
        <span class="sidebar-glyph" style:--glyph-tint={sec.tint} aria-hidden="true">
          <svg class="sidebar-glyph-svg" viewBox="0 0 24 24"><use href={`#${sec.icon}`} /></svg>
        </span>
        <span class="sidebar-label">{sec.label}</span>
        {#if sectionValues[sec.id]}<span class="sidebar-value">{sectionValues[sec.id]}</span>{/if}
        <svg class="sidebar-chevron" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-right" /></svg>
      {/if}
    </button>
  {:else}
    <NoMatches message="No settings match your search." reset={() => { query = ""; }} />
  {/each}
</nav>
