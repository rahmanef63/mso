<script lang="ts">
  import { tabLabel, type FilesTab } from "./files-workspace-state.ts";

  let {
    tabs,
    activeTabId,
    closedCount,
    onSelectTab,
    onNewTab,
    onCloseTab,
    onReopenTab,
  }: {
    tabs: readonly FilesTab[];
    activeTabId: string;
    closedCount: number;
    onSelectTab: (id: string) => void;
    onNewTab: () => void;
    onCloseTab: (id: string) => void;
    onReopenTab: () => void;
  } = $props();
</script>

{#if tabs.length > 1 || closedCount > 0}
  <div class="files-tabbar" data-files-tabbar>
    <div class="files-tabs-strip" role="tablist" aria-label="Open folder tabs">
      {#each tabs as tab (tab.id)}
        {@const active = tab.id === activeTabId}
        <div class="files-tab-chip" class:active>
          <button
            type="button"
            role="tab"
            class="files-tab-btn"
            aria-selected={active}
            title={tab.path}
            data-drop-dir={tab.path}
            onclick={() => onSelectTab(tab.id)}
          >
            {tabLabel(tab.path)}
          </button>
          {#if tabs.length > 1}
            <button
              type="button"
              class="files-tab-close"
              aria-label={`Close ${tabLabel(tab.path)} tab`}
              title="Close tab (Alt+W)"
              onclick={() => onCloseTab(tab.id)}
            >
              x
            </button>
          {/if}
        </div>
      {/each}
    </div>
    <div class="files-tab-trailing">
      {#if closedCount > 0}
        <button
          type="button"
          class="files-tab-action"
          aria-label="Reopen closed tab"
          title="Reopen closed tab (Alt+Shift+T)"
          onclick={onReopenTab}
        >
          Reopen
        </button>
      {/if}
      <button
        type="button"
        class="files-tab-action"
        aria-label="Add tab"
        title="New tab (Alt+T)"
        onclick={onNewTab}
      >
        +
      </button>
    </div>
  </div>
{/if}
