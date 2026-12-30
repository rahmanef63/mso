<script lang="ts">
  import UtilityIcon from "../shell/UtilityIcon.svelte";

  let { label, visible, pending, disabled = false, copyDisabled = false, controls, onToggle, onCopy }: {
    label: string;
    visible: boolean;
    pending: boolean;
    disabled?: boolean;
    copyDisabled?: boolean;
    controls?: string;
    onToggle: () => void;
    onCopy: () => void;
  } = $props();

  let action = $derived(`${visible ? "Hide" : "Show"} ${label}`);
  let copyLabel = $derived(`Copy ${label}`);
</script>

<div class="controls">
  <button type="button" title={action} aria-label={action} aria-pressed={visible}
    aria-controls={controls} {disabled} aria-disabled={pending || disabled} onclick={onToggle}>
    <UtilityIcon name={visible ? "eye-off" : "eye"} />
  </button>
  <button type="button" title={copyLabel} aria-label={copyLabel} disabled={disabled || copyDisabled}
    aria-disabled={pending || disabled || copyDisabled} onclick={onCopy}>
    <UtilityIcon name="copy" />
  </button>
</div>

<style>
  .controls { display: flex; gap: 0.25rem; }
  button {
    display: grid;
    place-items: center;
    width: max(44px, var(--ui-control-height));
    height: max(44px, var(--ui-control-height));
    padding: 0;
    border: 1px solid var(--sep);
    border-radius: var(--ui-control-radius);
    color: var(--text);
    background: var(--panel-solid);
    cursor: pointer;
  }
  button:enabled:hover, button[aria-pressed="true"] { background: var(--fill); border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button:disabled { cursor: not-allowed; opacity: 0.55; }
  button:enabled[aria-disabled="true"] { cursor: progress; opacity: 0.65; }
</style>
