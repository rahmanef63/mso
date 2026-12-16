<script lang="ts">
  // Terminal workspace: multi-tab PTY sessions. Each pane keeps its own
  // controller and scrollback, so switching tabs never restarts a shell.
  import { addTab, closeTab, createTab, renameTab, type Tab, type TabStatus } from "./term-tabs";
  import TerminalTabs from "./TerminalTabs.svelte";
  import TerminalPane from "./TerminalPane.svelte";

  let {
    initialCwd,
    initialCommand,
    autoConnect = true,
    tabbed = true,
  }: {
    initialCwd?: string;
    initialCommand?: string;
    autoConnect?: boolean;
    /** Set false for single-purpose shells such as an embedded agent console. */
    tabbed?: boolean;
  } = $props();

  const uid = $props.id();
  let minimumId = 2;
  let tabs = $state<Tab[]>([createTab(1)]);
  let activeId = $state(1);
  let statuses = $state<Record<number, TabStatus>>({});

  function add() {
    const next = addTab(tabs, initialCwd, minimumId);
    if (next.activeId === null) return;
    minimumId = next.activeId + 1;
    tabs = next.tabs;
    activeId = next.activeId;
  }

  function close(id: number) {
    const next = tabs.length === 1 && tabs[0].id === id
      ? addTab([], initialCwd, minimumId++)
      : closeTab(tabs, id);
    tabs = next.tabs;
    if (activeId === id && next.activeId !== null) activeId = next.activeId;
    const { [id]: _dropped, ...rest } = statuses;
    statuses = rest;
  }

  function rename(id: number, title: string) {
    tabs = renameTab(tabs, id, title);
  }

  function setStatus(id: number, status: TabStatus) {
    if (statuses[id] === status) return;
    statuses = { ...statuses, [id]: status };
  }
</script>

<section
  class="terminal-shell"
  aria-label="Terminal"
  data-terminal-state={statuses[activeId] ?? "disconnected"}
>


  {#if tabbed}
    <TerminalTabs {uid} {tabs} {activeId} {statuses} onselect={(id) => (activeId = id)} onadd={add} onclose={close} onrename={rename} />
  {/if}

  <div class="panes">
    {#each tabs as tab (tab.id)}
      {#if tabbed || tab.id === activeId}
        <TerminalPane
          tabId={tab.id}
          tabGroup={tabbed ? uid : undefined}
          initialCwd={tab.cwd ?? initialCwd}
          {autoConnect}
          initialCommand={tab.id === 1 ? initialCommand : undefined}
          active={tab.id === activeId}
          onstatus={setStatus}
          sessionTitle={tab.title}
          tabCount={tabs.length}
        />
      {/if}
    {/each}
  </div>
</section>

<style>
  :global(.win-body:has(> .terminal-shell)) {
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .terminal-shell {
    position: relative;
    display: flex; flex-direction: column; gap: 0; min-width: 0; max-width: 100%;
    flex: 1 1 auto; height: 100%; min-height: 0; overflow: hidden;
  }
  .panes { flex: 1 1 auto; min-height: 0; min-width: 0; }

  /* Keep tab switching and tools reachable without hover, even on a touch laptop. */
  :global(.workspace[data-chrome="macos"]) .terminal-shell :global(.tabstrip),
  :global(.workspace[data-chrome="windows"]) .terminal-shell :global(.tabstrip) {
    border-bottom: var(--feature-rule);
    background: var(--feature-panel);
  }
  .terminal-shell :global(.pane > .dock:has(.reconnect)) { flex-wrap: wrap; }
  @container feature (max-width: 34rem) {
    .terminal-shell :global(.pane > .dock) { flex-wrap: wrap; }
  }
</style>
