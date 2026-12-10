<script lang="ts">
  // Touch key bar for a real PTY. Soft keyboards have no Esc/Tab/Ctrl/arrows, so
  // interactive programs (vim, htop, tmux, agent CLIs) are unusable on a phone.
  // Each button writes a raw VT100 sequence straight into the PTY; sticky Ctrl
  // and Alt arm for exactly one key press (or one soft-keyboard character).
  import { CHORD_KEYS, NAV_KEYS, PRE_KEYS, SYMBOL_KEYS, pressWithMods } from "./term-keybar";

  let {
    disabled = false,
    canPaste = false,
    ctrl = $bindable(false),
    alt = $bindable(false),
    onpress,
    onpaste,
    onrefocus,
  }: {
    disabled?: boolean;
    canPaste?: boolean;
    ctrl?: boolean;
    alt?: boolean;
    onpress: (seq: string) => void;
    onpaste?: () => void;
    onrefocus?: () => void;
  } = $props();

  function press(seq: string) {
    if (disabled) return;
    onpress(pressWithMods(seq, ctrl, alt));
    ctrl = false;
    alt = false;
  }

  function toggleMod(which: "ctrl" | "alt") {
    if (disabled) return;
    if (which === "ctrl") {
      ctrl = !ctrl;
      alt = false;
    } else {
      alt = !alt;
      ctrl = false;
    }
  }

  function paste() {
    if (disabled || !canPaste) return;
    onpaste?.();
  }

  // Pointer/mouse down must not steal focus from xterm: the soft keyboard has to
  // stay up and the emulator stays the input target. Click still fires.
  function hold(event: Event) {
    event.preventDefault();
  }
</script>

<div class="keybar" role="toolbar" aria-label="Terminal keys">
  <button
    type="button"
    class="key mod"
    class:armed={ctrl}
    aria-pressed={ctrl}
    aria-label="Control modifier"
    title="Control: applies to the next key"
    {disabled}
    onpointerdown={hold}
    onmousedown={hold}
    onclick={() => toggleMod("ctrl")}>Ctrl</button
  >
  <button
    type="button"
    class="key mod"
    class:armed={alt}
    aria-pressed={alt}
    aria-label="Alt modifier"
    title="Alt: applies to the next key"
    {disabled}
    onpointerdown={hold}
    onmousedown={hold}
    onclick={() => toggleMod("alt")}>Alt</button
  >
  {#each [...PRE_KEYS, ...NAV_KEYS, ...CHORD_KEYS, ...SYMBOL_KEYS] as key (key.label)}
    <button
      type="button"
      class="key"
      aria-label={key.aria}
      title={key.aria}
      {disabled}
      onpointerdown={hold}
      onmousedown={hold}
      onclick={() => press(key.seq)}>{key.label}</button
    >
  {/each}
  <button
    type="button"
    class="key mod"
    aria-label="Paste from clipboard"
    title="Paste into the terminal"
    disabled={disabled || !canPaste}
    onpointerdown={hold}
    onmousedown={hold}
    onclick={paste}>Paste</button
  >
  <button
    type="button"
    class="key mod"
    aria-label="Focus the terminal"
    title="Focus the terminal"
    {disabled}
    onpointerdown={hold}
    onmousedown={hold}
    onclick={() => onrefocus?.()}>Focus</button
  >
</div>

<style>
  .keybar {
    display: flex; align-items: center; gap: 0.375rem; overflow-x: auto;
    padding: 0.25rem 0; scrollbar-width: none; min-width: 0;
  }
  .keybar::-webkit-scrollbar { display: none; }
  .key {
    flex: 0 0 auto; min-width: 2.75rem; min-height: 2.75rem; padding: 0 0.5rem;
    border: 1px solid var(--border); border-radius: 0.375rem; background: var(--panel-solid);
    color: var(--text); font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600;
    cursor: pointer; user-select: none;
  }
  .key:hover:not(:disabled) { background: var(--surface); border-color: var(--accent); }
  .key:disabled { opacity: 0.5; cursor: not-allowed; }
  .key.mod { font-family: var(--font-sans); }
  .key.armed {
    background: var(--accent); border-color: var(--accent); color: var(--accent-text);
  }
  @media (min-width: 900px) and (pointer: fine) {
    .keybar { display: none; }
  }
  /* Desktop shells keep the phone key row off even when the browser reports a
     coarse pointer. A narrow viewport still shows it. */
  :global(.workspace[data-chrome="macos"]) .keybar,
  :global(.workspace[data-chrome="windows"]) .keybar,
  :global(.workspace[data-chrome="dashboard"]) .keybar {
    display: none;
  }
  @media (max-width: 640px) {
    :global(.workspace[data-chrome="macos"]) .keybar,
    :global(.workspace[data-chrome="windows"]) .keybar,
    :global(.workspace[data-chrome="dashboard"]) .keybar {
      display: flex;
    }
  }
</style>
