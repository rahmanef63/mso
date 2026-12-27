<script module lang="ts">
  import { SvelteMap } from "svelte/reactivity";

  // The raw endpoint streams the original for types outside its thumbnail allowlist.
  const resizable = new Set(["png", "jpg", "jpeg", "jfif", "gif", "webp", "avif", "tif", "tiff", "heic", "heif"]);

  // A virtual row may unmount and reappear. Retry only after leaving this folder.
  export function thumbnailFolder(path: string) {
    return { path, failures: new SvelteMap<string, number>() };
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { entryExt } from "./files-entry-meta.ts";
  import { buildRawFileUrl, buildThumbnailUrl } from "./files-extended-api.ts";
  import { joinFsPath } from "./files-path-utils.ts";

  // The list needs only a small preview. Only the grid falls back to full originals.
  let { folder, name, allowOriginal = false, children }: {
    folder: ReturnType<typeof thumbnailFolder>;
    name: string;
    allowOriginal?: boolean;
    children: Snippet;
  } = $props();

  const sources = $derived.by(() => {
    if (!allowOriginal && !resizable.has(entryExt({ name }))) return [];
    try {
      const path = joinFsPath(folder.path, name);
      const preview = buildThumbnailUrl(path, allowOriginal ? undefined : 32);
      const original = allowOriginal ? buildRawFileUrl(path) : "";
      return original && original !== preview ? [preview, original] : [preview];
    } catch {
      return [];
    }
  });
  let index = $derived(folder.failures.get(name) ?? 0);
</script>

{#if sources[index]}
  <img class={allowOriginal ? "apple-img-thumb" : "list-img-thumb"}
    draggable="false" src={sources[index]} alt="" loading="lazy" decoding="async"
    onerror={() => folder.failures.set(name, index + 1)}
  />
{:else}
  {@render children()}
{/if}
