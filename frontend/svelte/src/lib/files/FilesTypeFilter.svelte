<script lang="ts">
  import type { FileTypeFilter } from "./files-entry-meta.ts";
  let { fileType = $bindable() }: { fileType: FileTypeFilter } = $props();
</script>

<select class="folder-type" aria-label="Filter by file type" bind:value={fileType}>
  <option value="all">All types</option>
  <option value="dir">Folders</option>
  <option value="file">Files</option>
  <option value="documents">Documents</option>
  <option value="image">Images</option>
  <option value="video">Videos</option>
  <option value="audio">Audio</option>
  <option value="code">Code</option>
  <option value="archive">Archives</option>
</select>
