<script lang="ts">
  let { src, time, playing, fit, filter, video = $bindable(null) }: {
    src: string;
    time: number;
    playing: boolean;
    fit: string;
    filter: string;
    video?: HTMLVideoElement | null;
  } = $props();

  let failed = $state(false);

  function syncPosition() {
    const player = video;
    const desiredTime = time;
    const tolerance = playing ? 0.3 : 0.06;
    if (!player || player.readyState < HTMLMediaElement.HAVE_METADATA || player.seeking) return;
    const target = Math.min(desiredTime, player.duration);
    if (!Number.isFinite(target) || Math.abs(player.currentTime - target) <= tolerance) return;
    for (let index = 0; index < player.seekable.length; index++) {
      if (target >= player.seekable.start(index) && target <= player.seekable.end(index)) {
        player.currentTime = target;
        return;
      }
    }
  }

  $effect(syncPosition);

  $effect(() => {
    const player = video;
    if (!player || !playing) return;
    void player.play().catch((error: unknown) => {
      if (video === player && playing && !(error instanceof DOMException && error.name === "AbortError")) {
        failed = true;
      }
    });
    return () => player.pause();
  });
</script>

<!-- svelte-ignore a11y_media_has_caption -->
<video bind:this={video} class="stage-media" {src} playsinline preload="auto"
  onloadedmetadata={syncPosition} onseeked={syncPosition}
  onplaying={() => { failed = false; }} onerror={() => { failed = true; }}
  style:object-fit={fit} style:filter={filter}
></video>
{#if failed}
  <p role="status">Could not play this clip.</p>
{/if}

<style>
  .stage-media { width: 100%; height: 100%; }
  p { position: absolute; padding: 0.5rem; border-radius: var(--ui-control-radius); background: #11131a; }
</style>
