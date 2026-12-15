<script lang="ts">
  import ShellSettingsApp from "../../src/lib/shell/ShellSettingsApp.svelte";
  import { untrack } from "svelte";
  import {
    resolveBootstrapShellPrefs,
    readLocalShellPrefs,
    writeLocalShellPrefs,
    type ShellPrefs,
  } from "../../src/lib/shell/shell-prefs-store.ts";

  // Test harness for the real shell Settings surface. The parent mirrors
  // WorkspaceRoot's local persistence: a chosen shell is written to the fixture
  // origin's storage, and a reload reads it back before the component fetches
  // the synthetic server prefs.
  const storage = typeof localStorage === "undefined" ? null : localStorage;
  let { initial }: { initial: Parameters<typeof resolveBootstrapShellPrefs>[1] } = $props();
  const local = readLocalShellPrefs(storage);
  let shellPrefs = $state<ShellPrefs>(untrack(() => resolveBootstrapShellPrefs(local.prefs, initial, local.hadStored)));

  function onChange(next: ShellPrefs) {
    shellPrefs = next;
    if (storage) writeLocalShellPrefs(next, storage);
  }
</script>

<div class="win-frame" data-testid="settings-frame">
  <ShellSettingsApp role="owner" chromeChoice="auto" {shellPrefs} onShellPrefsChange={onChange} />
</div>
