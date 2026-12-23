<script lang="ts">
  let { size = 32 }: { size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
  <path d="M20 11V6" stroke="currentColor" stroke-width="2.4" />
  <circle cx="20" cy="5" r="3" fill="var(--accent)" />
  <rect x="4" y="10" width="32" height="26" rx="12" fill="var(--accent)" />
  <path d="M4 20v6m32-6v6" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
  <rect x="8" y="15" width="24" height="15" rx="7.5" fill="var(--panel-solid)"/>
  <path d="M15 21v3m10-3v3" stroke="var(--text)" stroke-width="3.2" stroke-linecap="round" />
</svg>
