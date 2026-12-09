<script lang="ts">
  import { bytes } from "../format.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import type { FsUsageInfo } from "./files-extended-api.ts";
  import { computeFolderStorageSummary } from "./files-storage-breakdown.ts";

  let {
    folderTitle,
    currentPath,
    entries,
    diskUsage = null,
    usageLoading = false,
    onRefreshUsage,
    onPreviewEntry,
    onClose,
  }: {
    folderTitle: string;
    currentPath: string;
    entries: readonly FsEntryMeta[];
    diskUsage?: FsUsageInfo | null;
    usageLoading?: boolean;
    onRefreshUsage: () => void;
    onPreviewEntry: (entry: FsEntryMeta) => void;
    onClose: () => void;
  } = $props();

  let summary = $derived(computeFolderStorageSummary(entries, 8));
  let diskPct = $derived(diskUsage?.kind === "disk" ? Math.round(diskUsage.ratio * 100) : null);
</script>

<section class="storage-panel" aria-label="Storage analyzer" data-files-storage-analyzer>
  <header class="batch-rename-head">
    <div>
      <strong>Storage Analyzer</strong>
      <p class="storage-sub">{folderTitle} · {summary.fileCount} files, {summary.dirCount} folders ({bytes(summary.totalFileBytes)} direct files)</p>
    </div>
    <div class="shelf-actions">
      <button type="button" class="compact-btn" disabled={usageLoading} onclick={onRefreshUsage}>
        {usageLoading ? "Checking..." : "Refresh disk"}
      </button>
      <button type="button" class="compact-btn" onclick={onClose}>Close</button>
    </div>
  </header>

  {#if diskUsage?.kind === "disk" && diskPct !== null}
    <div class="storage-host-card">
      <div class="storage-row-head">
        <span>This VPS ({currentPath})</span>
        <span class="storage-mono">{bytes(diskUsage.used)} / {bytes(diskUsage.total)} ({diskPct}%)</span>
      </div>
      <div class="storage-bar-track" role="progressbar" aria-label="Host disk usage" aria-valuenow={diskPct} aria-valuemin={0} aria-valuemax={100}>
        <span class="storage-bar-seg" style={`width: ${diskPct}%; background: var(--tint);`}></span>
      </div>
    </div>
  {/if}

  {#if summary.buckets.length > 0}
    <div class="storage-section">
      <div class="storage-bar-track is-segmented" aria-label="Folder file type breakdown">
        {#each summary.buckets as bucket (bucket.id)}
          {#if bucket.ratio > 0}
            <span
              class="storage-bar-seg"
              title={`${bucket.label}: ${bytes(bucket.bytes)} (${bucket.count})`}
              style={`width: ${Math.max(2, Math.round(bucket.ratio * 100))}%; background: ${bucket.color};`}
            ></span>
          {/if}
        {/each}
      </div>
      <div class="storage-legend">
        {#each summary.buckets as bucket (bucket.id)}
          <span class="storage-legend-item">
            <span class="storage-dot" style={`background: ${bucket.color};`} aria-hidden="true"></span>
            <span>{bucket.label}</span>
            <span class="storage-mono">{bytes(bucket.bytes)}</span>
          </span>
        {/each}
      </div>
    </div>
  {/if}

  {#if summary.largestFiles.length > 0}
    <div class="storage-section">
      <p class="storage-label">Largest files in this folder</p>
      <ul class="storage-list">
        {#each summary.largestFiles as entry (entry.name)}
          {@const share = summary.totalFileBytes > 0 ? Math.max(2, Math.round(((entry.size || 0) / summary.totalFileBytes) * 100)) : 0}
          <li>
            <button type="button" class="storage-file-row" onclick={() => { onPreviewEntry(entry); onClose(); }}>
              <span class="storage-file-name">{entry.name}</span>
              <span class="storage-mini-bar" aria-hidden="true">
                <span class="storage-mini-fill" style={`width: ${share}%;`}></span>
              </span>
              <span class="storage-mono">{bytes(entry.size)}</span>
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {:else}
    <p class="qj-empty">No direct files to analyze in this folder.</p>
  {/if}
</section>
