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
  import { buildRawFileUrl, buildThumbnailUrl, DEFAULT_THUMB_WIDTH } from "./files-extended-api.ts";
  import { joinFsPath } from "./files-path-utils.ts";

  let { folder, name, size, allowOriginal = false, children }: {
    folder: ReturnType<typeof thumbnailFolder>;
    name: string;
    size?: number;
    allowOriginal?: boolean;
    children: Snippet;
  } = $props();

  // Match the raw handler's resize limits. The URL helper accepts larger widths.
  const width = $derived(size !== undefined && Number.isFinite(size)
    ? Math.max(32, Math.min(512, Math.round(size)))
    : allowOriginal ? DEFAULT_THUMB_WIDTH : 32);
  const sources = $derived.by(() => {
    if (!allowOriginal && !resizable.has(entryExt({ name }))) return [];
    try {
      const path = joinFsPath(folder.path, name);
      const preview = buildThumbnailUrl(path, width);
      const original = allowOriginal ? buildRawFileUrl(path) : "";
      return original && original !== preview ? [preview, original] : [preview];
    } catch {
      return [];
    }
  });
  // Capture the request identity so late errors cannot mark another size or folder.
  const image = $derived.by(() => {
    const { failures } = folder;
    const key = `${width}:${name}`;
    const index = failures.get(key) ?? 0;
    const src = sources[index];
    return src ? { src, fail: () => failures.set(key, index + 1) } : null;
  });
</script>

{#if image}
  {#key image.src}
    <img class={allowOriginal ? "apple-img-thumb" : "list-img-thumb"}
      draggable="false" src={image.src} alt="" loading="lazy" decoding="async"
      onerror={image.fail}
    />
  {/key}
{:else}
  {@render children()}
{/if}
