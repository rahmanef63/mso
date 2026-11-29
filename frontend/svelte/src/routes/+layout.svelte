<script lang="ts">
  import { onMount } from "svelte";

  let { children } = $props();

  // Matches V1 app/register-sw.tsx: register only. Nothing here posts SKIP_WAITING,
  // calls reg.update(), or reloads on controllerchange, so a deploy never swaps
  // assets under an open session. The in-app update cue is Settings alone.
  function isSecureEnoughForServiceWorker(loc: Location): boolean {
    if (loc.protocol === "https:") return true;
    // Browsers also treat these loopback hosts as secure contexts.
    return ["localhost", "127.0.0.1", "[::1]"].includes(loc.hostname);
  }

  onMount(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (!isSecureEnoughForServiceWorker(window.location)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
</script>

{@render children?.()}
