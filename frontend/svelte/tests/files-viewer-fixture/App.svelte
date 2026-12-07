<script lang="ts">
  import FilesManager from "../../src/lib/files/FilesManager.svelte";
  import MediaViewerApp from "../../src/lib/media/MediaViewerApp.svelte";

  // Component-level integration: the real Files manager, the real preview pane
  // button, and the real MediaViewerApp. Only the host fetch is synthetic.
  let viewerPath = $state("");
  let viewerGeneration = $state(0);

  function openViewer(path: string) {
    viewerPath = path;
    viewerGeneration += 1;
  }
</script>

<div class="fixture">
  <div class="win-frame" data-testid="files-frame">
    <FilesManager winId="fixture-files" initialPath="/media" onOpenInMediaViewer={openViewer} />
  </div>
  {#if viewerPath}
    <div class="win-frame" data-testid="viewer-frame">
      {#key viewerGeneration}
        <MediaViewerApp initialPath={viewerPath} />
      {/key}
    </div>
  {/if}
</div>
