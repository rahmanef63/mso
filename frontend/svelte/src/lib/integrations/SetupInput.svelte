<script lang="ts">
  import { onDestroy } from "svelte";
  import CredentialActions from "./CredentialActions.svelte";
  import type { IntegrationSetupField } from "./integrations-setup-api.ts";

  let { field, value, disabled, invalid, describedBy, onChange }: {
    field: IntegrationSetupField;
    value: string;
    disabled: boolean;
    invalid: boolean;
    describedBy: string;
    onChange: (value: string) => void;
  } = $props();

  let visible = $state(false);
  let pending = $state(false);
  let status = $state("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;

  function reset() {
    revision++;
    clearTimeout(timer);
    visible = false;
    pending = false;
    status = "";
  }

  function toggle() {
    if (disabled || pending) return;
    const show = !visible;
    reset();
    if (show) {
      visible = true;
      timer = setTimeout(reset, 30_000);
    }
  }

  async function copy() {
    if (disabled || pending || !value) return;
    reset();
    const request = revision;
    pending = true;
    try {
      await navigator.clipboard.writeText(value);
      if (revision === request) status = "Copied.";
    } catch {
      if (revision === request) status = "Copy failed. Check clipboard permissions.";
    } finally {
      if (revision === request) {
        pending = false;
        timer = setTimeout(reset, 3000);
      }
    }
  }

  $effect(() => { if (disabled) reset(); });
  onDestroy(reset);
</script>

<svelte:document onvisibilitychange={() => { if (document.hidden) reset(); }} />
<svelte:window onblur={reset} onpagehide={reset} onkeydown={event => { if (event.key === "Escape") reset(); }} />

<div class="setup-input">
  <input
    id={`setup-${field.key}`}
    type={field.secret && !visible ? "password" : "text"}
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    maxlength="4096"
    {disabled}
    placeholder={field.secret && field.stored ? "Stored. Leave blank to keep it." : field.placeholder ?? ""}
    aria-invalid={invalid}
    aria-describedby={describedBy}
    {value}
    oninput={event => {
      const next = event.currentTarget.value;
      if (!next || status || pending) reset();
      onChange(next);
    }}
  />
  {#if field.secret}
    <CredentialActions label={field.label} controls={`setup-${field.key}`} {visible} {pending}
      {disabled} copyDisabled={!value} onToggle={toggle} onCopy={copy} />
  {/if}
</div>
{#if field.secret}<span class="copy-status" role="status">{status}</span>{/if}

<style>
  .setup-input { display: flex; gap: 0.375rem; min-width: 0; }
  input { flex: 1; min-width: 0; width: 100%; min-height: var(--ui-control-height); font-family: var(--font-mono); }
  input::placeholder { color: var(--muted); opacity: 1; }
  input[aria-invalid="true"] { border-color: var(--danger); }
  .copy-status { color: var(--text); font-size: 0.8125rem; }
  .copy-status:empty { position: absolute; }
</style>
