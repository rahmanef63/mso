<script lang="ts">
  import MediaViewerApp from "../../src/lib/media/MediaViewerApp.svelte";

  // Two real viewers in shell-like frames plus a third frame standing in for
  // another app. Exactly one frame carries data-focused="true", matching
  // WindowFrame's contract. The file listing is stubbed in main.ts.
  let focusTarget = $state<"left" | "right" | "other">("left");
  let leftMinimized = $state(false);

  function minimizeLeft() {
    leftMinimized = true;
    focusTarget = "other";
  }
  function restoreLeft() {
    leftMinimized = false;
    focusTarget = "left";
  }
</script>

<div class="fixture">
  <button type="button" data-testid="focus-left" onclick={() => (focusTarget = "left")}>Focus left</button>
  <button type="button" data-testid="focus-right" onclick={() => (focusTarget = "right")}>Focus right</button>
  <button type="button" data-testid="focus-other" onclick={() => (focusTarget = "other")}>Focus other app</button>
  <button type="button" data-testid="minimize-left" onclick={minimizeLeft}>Minimize left</button>
  <button type="button" data-testid="restore-left" onclick={restoreLeft}>Restore left</button>

  <div class="win-frame" data-testid="frame-left" hidden={leftMinimized} data-focused={focusTarget === "left" ? "true" : "false"}>
    <MediaViewerApp initialPath="/media/one.png" />
  </div>
  <div class="win-frame" data-testid="frame-right" data-focused={focusTarget === "right" ? "true" : "false"}>
    <MediaViewerApp initialPath="/media/three.png" />
  </div>
  <div class="win-frame" data-testid="frame-other" data-focused={focusTarget === "other" ? "true" : "false"}>
    <p>Other app</p>
  </div>
</div>
