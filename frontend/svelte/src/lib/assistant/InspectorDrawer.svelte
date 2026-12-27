<script lang="ts">
  import "./InspectorDrawer.css";
  import { getContext } from "svelte";
  import { BUILTIN_PLAYBOOKS } from "./assistant-presets";
  import type { AssistantState, DrawerTab } from "./assistant-types";
  import InspectorResize from "./InspectorResize.svelte";
  import WorkInspector from "./WorkInspector.svelte";
  import BrowserAccess from "./BrowserAccess.svelte";
  import InspectorLists from "./InspectorLists.svelte";

  let {
    view, messageId, compact, tab = $bindable("summary"),
    onSelectProfile, onSelectPlaybook, onPickStarter, onRefresh, onClose,
  }: {
    view: AssistantState;
    compact: boolean;
    messageId?: string | null;
    tab: DrawerTab;
    onSelectProfile: (id: string | null) => void;
    onSelectPlaybook: (id: string | null) => void;
    onPickStarter: (prompt: string) => void;
    onRefresh: () => void;
    onClose?: () => void;
  } = $props();

  const uid = $props.id();
  const demo = getContext<boolean>("mso-demo");
  let { profiles, profilesStatus, profilesNote, activeProfileId, activePlaybookId, tools, toolsScope,
    toolsStatus, toolsNote, sessions, sessionsStatus, sessionsNote, cockpit } = $derived(view);
  let drawer: HTMLElement;
  let width = $state(338);

  function handleKeys(event: KeyboardEvent) {
    if (!drawer?.contains(event.target as Node)) return;
    if (event.key === "Escape") { event.stopPropagation(); onClose?.(); return; }
    const tabs = Array.from(drawer.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = tabs[(next + tabs.length) % tabs.length];
    target.focus();
    target.click();
  }
</script>

<svelte:window onkeydown={handleKeys} />
{#if !compact}<InspectorResize bind:width />{/if}
<aside bind:this={drawer} role={compact ? "dialog" : undefined} class="drawer-pane" aria-label="Inspector" style:flex-basis={compact ? undefined : width + "px"}>
  <div class="drawer-head">
    <h3>Inspector</h3>
    <div class="drawer-head-actions">
      <button type="button" class="mini-btn" disabled={profilesStatus === "loading"} onclick={onRefresh}>Refresh</button>
      {#if onClose}
        <button type="button" class="mini-btn" onclick={onClose} aria-label="Close inspector">Close</button>
      {/if}
    </div>
  </div>

  {#if cockpit && tab !== "summary"}
    <div class="cockpit-stats" aria-label="Host cockpit summary">
      <span class="stat-chip">Projects: {cockpit.projectCount}</span>
      <span class="stat-chip">Agents: {cockpit.localAgentCount}</span>
      <span class="stat-chip">Sessions: {cockpit.activeSessions}</span>
    </div>
  {/if}

  <div class="drawer-tabs" role="tablist" aria-label="Inspector sections">
    {#each ["summary", "profiles", "playbooks", "tools", "sessions"] as id}
      <button type="button" role="tab" id={`${uid}-${id}`} aria-controls={`${uid}-content`} class="tab-btn" aria-selected={tab === id}
        tabindex={tab === id ? 0 : -1} onclick={() => { tab = id as DrawerTab; }}>
        {id[0].toUpperCase() + id.slice(1)}
      </button>
    {/each}
  </div>

  <div class="drawer-body" role="tabpanel" id={`${uid}-content`} aria-labelledby={`${uid}-${tab}`}>
    {#if tab === "summary"}
      <WorkInspector {view} {messageId} />
    {:else if tab === "profiles"}
      <button
        type="button"
        class="item-card selectable"
        class:selected={!activeProfileId && !activePlaybookId}
        onclick={() => onSelectProfile(null)}
      >
        <div class="item-top">
          <strong>Standard Alfa Chat</strong>
          <span class="badge">{!activeProfileId && !activePlaybookId ? "Active" : "Chat"}</span>
        </div>
        <p class="item-desc">Stream conversation directly with the selected host model.</p>
      </button>

      {#if profilesStatus === "loading" && profiles.length === 0}
        <p class="empty-msg" role="status">Loading saved agent profiles...</p>
      {:else if profiles.length === 0}
        <p class="empty-msg" role="status">
          {#if demo}
            Saved profiles are unavailable in this demo. Open your MSO instance to use them.
          {:else if profilesStatus === "restricted"}
            Sign in as the owner to see saved profiles.
          {:else if profilesStatus === "offline"}
            Couldn’t load saved profiles. Check your MSO connection and select Refresh.
          {:else}
            {profilesNote ?? "No saved profiles yet."}
          {/if}
        </p>
      {:else}
        {#each profiles as prof (prof.id)}
          <button
            type="button"
            class="item-card selectable"
            class:selected={activeProfileId === prof.id}
            disabled={!prof.enabled}
            onclick={() => onSelectProfile(prof.id)}
          >
            <div class="item-top">
              <strong>{prof.avatar ? `${prof.avatar} ` : ""}{prof.name}</strong>
              <span class="badge">r{prof.revision}{prof.isDefault ? " default" : ""}{!prof.enabled ? " disabled" : ""}</span>
            </div>
            <p class="item-meta">{prof.model.provider}/{prof.model.model} · {prof.tools.length} read tools</p>
            {#if prof.instructions}
              <p class="item-desc">{prof.instructions}</p>
            {/if}
          </button>
        {/each}
        {#each profiles.filter((prof) => prof.id === activeProfileId) as prof (prof.id + prof.revision)}<BrowserAccess profile={prof} />{/each}
      {/if}
    {:else if tab === "playbooks"}
      {#each BUILTIN_PLAYBOOKS as pb (pb.id)}
        <div class="item-card" class:selected={activePlaybookId === pb.id}>
          <div class="item-top">
            <strong>{pb.name}</strong>
            <button
              type="button"
              class="mini-btn"
              class:primary={activePlaybookId === pb.id}
              onclick={() => onSelectPlaybook(activePlaybookId === pb.id ? null : pb.id)}
            >
              {activePlaybookId === pb.id ? "Active" : "Use"}
            </button>
          </div>
          <p class="item-desc">{pb.summary}</p>
          <div class="starter-list">
            {#each pb.starters as starter (starter)}
              <button type="button" class="starter-chip" onclick={() => onPickStarter(starter)}>
                {starter}
              </button>
            {/each}
          </div>
        </div>
      {/each}
    {:else}
      <InspectorLists
        mode={tab}
        {tools}
        {toolsScope}
        {toolsStatus}
        {toolsNote}
        {sessions}
        {sessionsStatus}
        {sessionsNote}
      />
    {/if}
  </div>
</aside>
