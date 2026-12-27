<script lang="ts">
  import type { Snippet } from "svelte";
  import { buildRawFileUrl, buildThumbnailUrl } from "./files-extended-api.ts";
  import { joinFsPath } from "./files-path-utils.ts";

  // The list needs only a small preview. Only the grid falls back to full originals.
  let { dirPath, name, allowOriginal = false, children }: {
    dirPath: string;
    name: string;
    allowOriginal?: boolean;
    children: Snippet;
  } = $props();

  const sources = $derived.by(() => {
    try {
      const path = joinFsPath(dirPath, name);
      const preview = buildThumbnailUrl(path, allowOriginal ? undefined : 32);
      const original = allowOriginal ? buildRawFileUrl(path) : "";
      return original && original !== preview ? [preview, original] : [preview];
    } catch {
      return [];
    }
  });
  let failed = $state.raw<{ sources: string[]; index: number } | null>(null);
  let index = $derived(failed?.sources === sources ? failed.index : 0);
</script>

{#if sources[index]}
  <img class={allowOriginal ? "apple-img-thumb" : "list-img-thumb"}
    draggable="false" src={sources[index]} alt="" loading="lazy" decoding="async"
    onerror={() => { failed = { sources, index: index + 1 }; }}
  />
{:else}
  {@render children()}
{/if}
