<script lang="ts">
  import { framePolicy, type FramePolicyId } from "./frame-policy.ts";

  // The only `<iframe>` in the Svelte app. Features choose a policy by name; the sandbox and
  // permissions come from frame-policy.ts, the referrer is never sent, and size and edges come
  // from feature tokens so a frame follows the active shell like the rest of the window.
  let {
    src,
    title,
    policy,
    height,
    minHeight,
    grow = false,
    framed = false,
    paper = false,
    lazy = false,
    class: className = "",
    onload,
    onerror,
  }: {
    src: string;
    title: string;
    policy: FramePolicyId;
    /** CSS block size, for example `clamp(18rem, 55dvh, 40rem)`. */
    height?: string;
    /** CSS minimum block size. */
    minHeight?: string;
    /** Fill the remaining space of a flex column. */
    grow?: boolean;
    /** Draw the feature rule and panel radius around the frame. */
    framed?: boolean;
    /** White page behind documents that assume one, such as PDFs. */
    paper?: boolean;
    lazy?: boolean;
    class?: string;
    onload?: (event: Event) => void;
    onerror?: (event: Event) => void;
  } = $props();

  let rules = $derived(framePolicy(policy));
</script>

<iframe
  class={["embedded-frame", className]}
  class:framed
  class:paper
  class:grow
  style:block-size={height}
  style:min-block-size={minHeight}
  {src}
  {title}
  sandbox={rules.sandbox ?? undefined}
  allow={rules.allow}
  referrerpolicy="no-referrer"
  loading={lazy ? "lazy" : undefined}
  data-frame-policy={policy}
  {onload}
  {onerror}
></iframe>

<style>
  .embedded-frame {
    display: block;
    inline-size: 100%;
    border: 0;
  }
  .framed {
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
  }
  .paper {
    border-radius: var(--feature-panel-radius);
    background: #ffffff;
  }
  .grow { flex: 1 0 auto; }
</style>
