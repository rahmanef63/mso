<script lang="ts">
  import IconPickerPanel from "./IconPickerPanel.svelte";
  import ImagePickerPanel from "./ImagePickerPanel.svelte";
  import { onDestroy } from "svelte";

  type PickerTab = "icons" | "images";

  let activeTab = $state<PickerTab>("icons");
  let statusNotice = $state<string | null>(null);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(noticeTimer));

  function announce(message: string) {
    statusNotice = message;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { statusNotice = null; }, 4000);
  }
</script>

<section aria-label="Pickers" data-picker-tab={activeTab}>
    <div class="tabs" role="group" aria-label="Picker categories">
      <button type="button" aria-pressed={activeTab === "icons"} onclick={() => { activeTab = "icons"; statusNotice = null; }}>
        Icons
      </button>
      <button type="button" aria-pressed={activeTab === "images"} onclick={() => { activeTab = "images"; statusNotice = null; }}>
        Images
      </button>
    </div>

  <div class="notice-slot" role="status" aria-live="polite">
    {#if statusNotice}<p class="feedback ok">{statusNotice}</p>{/if}
  </div>

  <div class="panel" hidden={activeTab !== "icons"}>
    <IconPickerPanel onNotice={(message) => { if (activeTab === "icons") announce(message); }} />
  </div>
  <div class="panel" hidden={activeTab !== "images"}>
    <ImagePickerPanel onNotice={(message) => { if (activeTab === "images") announce(message); }} />
  </div>
</section>

<style>
  .panel { margin-top: var(--feature-gap); }
  .tabs { display: inline-flex; gap: 0.375rem; flex-wrap: wrap; }
  .tabs button[aria-pressed=true] { background: var(--feature-action); color: var(--accent-text); }
  .notice-slot { min-height: 0; }
  .notice-slot p { margin: 0.75rem 0 0; }
</style>
