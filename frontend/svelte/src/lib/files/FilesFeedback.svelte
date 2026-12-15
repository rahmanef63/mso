<script lang="ts">
  let { notice, error, onDismiss }: {
    notice: string | null;
    error: string | null;
    onDismiss: () => void;
  } = $props();

  $effect(() => {
    if (!notice || error) return;
    const timer = setTimeout(onDismiss, 5000);
    return () => clearTimeout(timer);
  });
</script>

{#if notice || error}
  <div class="files-feedback">
    <div>
      {#if notice}<p role="status">{notice}</p>{/if}
      {#if error}<p role="alert">{error}</p>{/if}
    </div>
    <button type="button" aria-label="Dismiss message" title="Dismiss message" onclick={onDismiss}>×</button>
  </div>
{/if}

<style>
  .files-feedback {
    position: absolute;
    inset-inline-end: var(--feature-gap);
    bottom: var(--feature-gap);
    z-index: 10;
    max-width: min(28rem, calc(100% - 2 * var(--feature-gap)));
    max-height: 40%;
    overflow: auto;
    display: flex;
    align-items: center;
    gap: var(--feature-gap);
    padding: .25rem .25rem .25rem var(--feature-gap);
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    background: var(--panel-solid);
    box-shadow: var(--shadow-pop);
  }
  p { color: var(--text); margin: 0; overflow-wrap: anywhere; user-select: text; }
  p[role=alert] { color: var(--danger); }
  button { border: 0; min-width: var(--ui-control-height); background: transparent; padding: 0; }
</style>
