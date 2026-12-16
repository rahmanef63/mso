<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    active,
    hidden = false,
    pressed,
    buttonClass,
    labelClass,
    onSelect,
    mark,
    badge,
  }: {
    title: string;
    active: boolean;
    hidden?: boolean;
    pressed?: boolean;
    buttonClass: string;
    labelClass?: string;
    onSelect: () => void;
    mark: Snippet;
    badge?: Snippet;
  } = $props();
</script>

<button
  type="button"
  class={buttonClass}
  aria-current={active ? "page" : undefined}
  aria-pressed={pressed}
  {hidden}
  onclick={onSelect}
>
  {@render mark()}
  <span class={labelClass}>{title}</span>
  {@render badge?.()}
</button>
