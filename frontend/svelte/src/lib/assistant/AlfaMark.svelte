<script lang="ts">
  let { size = 32 }: { size?: number } = $props();
</script>

<img src="/icon.svg" alt="" width={size} height={size} decoding="async" />
