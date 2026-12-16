<script lang="ts">
  import { cornerAction, type CornerAction } from "./desktop-actions.ts";

  let { onTrigger, top }: { onTrigger: (action: CornerAction) => void; top: number } = $props();
  let pending: ReturnType<typeof setTimeout> | undefined;
  let current: CornerAction | null = null;

  function cancel() {
    clearTimeout(pending);
    current = null;
  }

  function track(event: PointerEvent) {
    if (event.pointerType !== "mouse" || event.buttons || event.isPrimary === false) return cancel();
    const corner = cornerAction(event.clientX, event.clientY - top, window.innerWidth, window.innerHeight - top);
    if (corner === current) return;
    cancel();
    if (!corner || document.querySelector('dialog[open], [aria-modal="true"], [role="menu"]')) return;
    current = corner;
    pending = setTimeout(() => onTrigger(corner), 320);
  }

  $effect(() => cancel);
</script>

<svelte:window onpointermove={track} onpointerdown={cancel} onblur={cancel} onkeydown={cancel} onresize={cancel} />
<svelte:document onpointerleave={cancel} onvisibilitychange={cancel} />
