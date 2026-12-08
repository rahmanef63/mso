<script lang="ts">
  import {
    canApplyBatchRename,
    computeBatchRenamePlan,
    defaultBatchRenameSpec,
    type BatchRenameMode,
    type BatchRenameRow,
  } from "./files-batch-rename.ts";

  let {
    uid,
    selectedNames,
    allDirectoryNames,
    busy,
    onApply,
    onClose,
  }: {
    uid: string;
    selectedNames: readonly string[];
    allDirectoryNames: readonly string[];
    busy: boolean;
    onApply: (rows: readonly BatchRenameRow[]) => void;
    onClose: () => void;
  } = $props();

  let spec = $state(defaultBatchRenameSpec());
  const MODES: Array<{ id: BatchRenameMode; label: string }> = [
    { id: "find", label: "Find & Replace" },
    { id: "prefix", label: "Prefix" },
    { id: "suffix", label: "Suffix" },
    { id: "number", label: "Number" },
  ];

  let rows = $derived(computeBatchRenamePlan(selectedNames, allDirectoryNames, spec));
  let changedCount = $derived(rows.filter((r) => r.changed).length);
  let issueCount = $derived(rows.filter((r) => r.issue !== "ok").length);
  let canApply = $derived(!busy && canApplyBatchRename(rows));

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!canApply) return;
    onApply(rows);
  }
</script>

<form class="batch-rename-panel" aria-label="Batch rename" data-batch-rename onsubmit={handleSubmit}>
  <header class="batch-rename-head">
    <strong>Batch rename ({selectedNames.length} items)</strong>
    <div class="batch-rename-modes" role="tablist" aria-label="Rename mode">
      {#each MODES as item (item.id)}
        <button
          type="button"
          role="tab"
          class="compact-btn"
          class:active={spec.mode === item.id}
          aria-selected={spec.mode === item.id}
          onclick={() => { spec.mode = item.id; }}
        >
          {item.label}
        </button>
      {/each}
    </div>
    <button type="button" class="compact-btn" onclick={onClose}>Close</button>
  </header>

  <div class="batch-rename-fields">
    {#if spec.mode === "find"}
      <div class="field">
        <label for={`${uid}-br-find`}>Find text</label>
        <input id={`${uid}-br-find`} type="text" bind:value={spec.findText} placeholder="e.g. IMG_" autocomplete="off" />
      </div>
      <div class="field">
        <label for={`${uid}-br-replace`}>Replace with</label>
        <input id={`${uid}-br-replace`} type="text" bind:value={spec.replaceText} placeholder="e.g. photo-" autocomplete="off" />
      </div>
      <label class="batch-check">
        <input type="checkbox" bind:checked={spec.caseSensitive} />
        <span>Case sensitive</span>
      </label>
    {:else if spec.mode === "prefix"}
      <div class="field">
        <label for={`${uid}-br-prefix`}>Prefix text</label>
        <input id={`${uid}-br-prefix`} type="text" bind:value={spec.affix} placeholder="e.g. 2026-" autocomplete="off" />
      </div>
    {:else if spec.mode === "suffix"}
      <div class="field">
        <label for={`${uid}-br-suffix`}>Suffix text</label>
        <input id={`${uid}-br-suffix`} type="text" bind:value={spec.affix} placeholder="e.g. -final" autocomplete="off" />
      </div>
      <label class="batch-check">
        <input type="checkbox" bind:checked={spec.keepExtension} />
        <span>Insert before extension</span>
      </label>
    {:else}
      <div class="field">
        <label for={`${uid}-br-base`}>Base name</label>
        <input id={`${uid}-br-base`} type="text" bind:value={spec.baseName} placeholder="item" autocomplete="off" />
      </div>
      <div class="field">
        <label for={`${uid}-br-start`}>Start</label>
        <input id={`${uid}-br-start`} type="number" min="0" bind:value={spec.startIndex} />
      </div>
      <div class="field">
        <label for={`${uid}-br-pad`}>Digits</label>
        <input id={`${uid}-br-pad`} type="number" min="1" max="6" bind:value={spec.padWidth} />
      </div>
      <div class="field">
        <label for={`${uid}-br-sep`}>Separator</label>
        <input id={`${uid}-br-sep`} type="text" bind:value={spec.separator} maxlength="4" />
      </div>
      <label class="batch-check">
        <input type="checkbox" bind:checked={spec.keepExtension} />
        <span>Keep extension</span>
      </label>
    {/if}
  </div>

  <div class="batch-rename-preview" aria-live="polite">
    <ul class="batch-preview-list">
      {#each rows as row (row.from)}
        <li class="batch-preview-row" class:has-issue={row.issue !== "ok"} class:is-changed={row.changed && row.issue === "ok"}>
          <span class="br-from" title={row.from}>{row.from}</span>
          <span class="br-arrow" aria-hidden="true">-&gt;</span>
          <span class="br-to" title={row.to}>{row.to}</span>
          {#if row.issue !== "ok"}
            <span class="br-status is-error" title={row.reason}>{row.issue === "collision" ? "Collision" : "Invalid"}</span>
          {:else if row.changed}
            <span class="br-status is-ok">Ready</span>
          {:else}
            <span class="br-status">Same</span>
          {/if}
        </li>
      {/each}
    </ul>
  </div>

  <footer class="batch-rename-foot">
    <span class="batch-summary">
      {#if issueCount > 0}
        Resolve {issueCount} {issueCount === 1 ? "conflict" : "conflicts"} before applying.
      {:else}
        {changedCount} of {rows.length} {rows.length === 1 ? "item" : "items"} will be renamed.
      {/if}
    </span>
    <div class="actions">
      <button type="submit" class="compact-btn primary" disabled={!canApply}>
        {busy ? "Renaming..." : `Apply rename (${changedCount})`}
      </button>
      <button type="button" class="compact-btn" disabled={busy} onclick={onClose}>
        Cancel
      </button>
    </div>
  </footer>
</form>
