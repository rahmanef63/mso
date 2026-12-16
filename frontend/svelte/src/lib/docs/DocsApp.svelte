<script lang="ts">
  import { onMount, tick } from "svelte";
  import { createDocsController, type DocsState } from "./docs-api.ts";
  import { STATIC_SECTIONS, countEntries, filterGroups, type DocsGroup, type DocsSectionId } from "./docs-sections.ts";
  import DocsContent from "./DocsContent.svelte";
  import { getWinState, setWinState } from "../shell/window-feature-state";

  let { winId }: { winId?: string } = $props();
  const uid = $props.id();
  let activeSection = $state<DocsSectionId>("changelog");
  let view = $state<DocsState>({ kind: "loading" });
  let query = $state("");
  let navOpen = $state(false);
  let navToggle: HTMLButtonElement;
  let nav: HTMLElement;
  let search: HTMLInputElement;
  const activeLabel = $derived(STATIC_SECTIONS.find(section => section.id === activeSection)?.label ?? "What's New");
  let controller: ReturnType<typeof createDocsController> | undefined;

  let changelogGroups = $derived.by<DocsGroup[]>(() => {
    if (view.kind !== "ready" || !view.generated) return [];
    return view.sections.map((section): DocsGroup => ({
      title: section.heading,
      entries: section.items.map((item) => ({ title: item, body: "" })),
    }));
  });
  let activeGroups = $derived<DocsGroup[]>(
    activeSection === "changelog"
      ? changelogGroups
      : (STATIC_SECTIONS.find((section) => section.id === activeSection)?.groups ?? []));
  let filtered = $derived(filterGroups(activeGroups, query));
  let totalEntries = $derived(countEntries(activeGroups));

  let emptyMessage = $derived.by(() => {
    if (activeSection === "changelog" && view.kind === "loading") return "Loading changelog...";
    if (activeSection === "changelog" && view.kind === "error") return "";
    if (activeSection === "changelog" && view.kind === "ready" && !view.generated) {
      return "This deployment has no release notes yet.";
    }
    if (query.trim()) return `No entries match "${query.trim()}" in this section.`;
    return "This section has no entries yet.";
  });

  function select(id: DocsSectionId) {
    activeSection = id;
    query = "";
    navOpen = false;
    void tick().then(() => { if (navToggle.getClientRects().length) navToggle.focus(); });
  }

  export function refresh() {
    if (activeSection === "changelog") void controller?.refresh();
  }

  onMount(() => {
    const saved = getWinState<{ section: DocsSectionId; query: string }>(winId, "docs.reader", { section: "changelog", query: "" });
    activeSection = saved.section;
    query = saved.query;
    controller = createDocsController((next) => { view = next; });
    void controller.refresh();
    return () => controller?.dispose();
  });

  $effect(() => setWinState(winId, "docs.reader", { section: activeSection, query }));
</script>

<svelte:window onkeydown={(event) => {
  if (event.key !== "Escape" || !navOpen || !navToggle.getClientRects().length) return;
  if (event.target !== navToggle && !nav.contains(event.target as Node)) return;
  event.stopPropagation();
  navOpen = false;
  navToggle.focus();
}} />
<section
  class="docs"
  aria-labelledby={`${uid}-title`}
  aria-busy={activeSection === "changelog" && view.kind === "loading"}
  data-docs-section={activeSection}
  data-docs-state={view.kind}
>
  <header class="feature-header docs-bar">
    <div class="docs-id">
      <h2 id={`${uid}-title`} class="sr-only">Docs</h2>
      <strong>{activeLabel}</strong>
      {#if totalEntries > 0}<span class="utility-caption">{countEntries(filtered)} of {totalEntries}</span>{/if}
      <button type="button" class="docs-nav-toggle" bind:this={navToggle} aria-expanded={navOpen} aria-controls={`${uid}-nav`}
        onclick={async () => {
          navOpen = !navOpen;
          await tick();
          if (navOpen) nav.querySelector<HTMLButtonElement>("[aria-current]")?.focus();
        }}>{navOpen ? "Hide sections" : "Sections"}</button>
    </div>
    <div class="docs-tools">
      <label class="sr-only" for={`${uid}-search`}>Search documentation</label>
      <input id={`${uid}-search`} type="search" bind:this={search} bind:value={query} placeholder="Search this section"
        disabled={activeSection === "changelog" && (view.kind !== "ready" || !view.generated)} />
      {#if activeSection === "changelog"}
        <button type="button" disabled={view.kind === "loading"} onclick={refresh}>
          {view.kind === "loading" ? "Loading..." : "Refresh"}
        </button>
      {/if}
    </div>
  </header>

  <div class="docs-layout" class:nav-open={navOpen}>
    <nav bind:this={nav} id={`${uid}-nav`} class="docs-nav" aria-label="Documentation sections">
      <button type="button" class:active={activeSection === "changelog"}
        aria-current={activeSection === "changelog" ? "page" : undefined}
        onclick={() => select("changelog")}>
        <span class="nav-label">What's New</span>
        <span class="nav-summary">Generated release notes</span>
      </button>
      {#each STATIC_SECTIONS as section (section.id)}
        <button type="button" class:active={activeSection === section.id}
          aria-current={activeSection === section.id ? "page" : undefined}
          onclick={() => select(section.id)}>
          <span class="nav-label">{section.label}</span>
          <span class="nav-summary">{section.summary}</span>
        </button>
      {/each}
    </nav>

    <div class="docs-body" role="region" aria-label={activeLabel}>
      {#if activeSection === "changelog" && view.kind === "error"}
        <p class="feedback error" role="alert">{view.message}</p>
      {:else}
        <DocsContent groups={filtered} {query} {emptyMessage} changelog={activeSection === "changelog"}
          onChange={(value) => { query = value; search.focus(); }} />
      {/if}
    </div>
  </div>
</section>

<style>
  .docs { display: grid; gap: var(--feature-gap, 0.75rem); min-width: 0; }
  .docs-bar { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .docs-id, .docs-tools { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; min-width: 0; }
  .docs-bar h2 { margin: 0; font-size: 1rem; }
  .docs-tools input { min-height: var(--ui-control-height); width: 13rem; max-width: 100%; }
  .docs-nav-toggle { display: none; font-size: 0.75rem; padding: 0.1875rem 0.5rem; }
  .docs-layout { display: grid; grid-template-columns: minmax(11rem, var(--feature-sidebar-width, 15rem)) minmax(0, 1fr); gap: 0.875rem; min-width: 0; }
  .docs-nav {
    display: grid; gap: 0.25rem; align-content: start; padding: 0.625rem;
    border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.5rem); background: var(--feature-panel, var(--panel));
  }
  .docs-nav button { display: grid; gap: 0.125rem; text-align: left; font-size: var(--feature-command-type); padding: 0.375rem 0.5rem; background: transparent; border-color: transparent; }
  .docs-nav button.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--panel-solid)); color: var(--text); }
  .nav-label { font-weight: 600; }
  .nav-summary { font-size: 0.75rem; color: var(--muted); }
  .docs-body { display: grid; gap: var(--feature-gap, 0.75rem); align-content: start; min-width: 0; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @container feature (max-width: 620px) {
    .docs-layout { grid-template-columns: minmax(0, 1fr); }
    .docs-nav-toggle { display: inline-flex; margin-inline-start: auto; }
    .docs-id { width: 100%; }
    .docs-nav { display: none; }
    .docs-layout.nav-open .docs-nav { display: grid; }
    .docs-tools { flex: 1 1 16rem; }
    .docs-tools input { flex: 1 1 9rem; min-width: 0; }
  }
</style>
