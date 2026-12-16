<script lang="ts">
  import { jellykitCatalogMetadata } from "./jellykit-catalog.ts";

  const meta = jellykitCatalogMetadata();
</script>

<footer class="jk-credit" data-jellykit-credit="true" aria-label="Jellykit developer credit">
  <div class="jk-credit-main">
    <span class="jk-credit-name">{meta.attribution.label}</span>
    <a
      class="jk-credit-link"
      href={meta.attribution.aboutUrl}
      target="_blank"
      rel="noopener noreferrer"
      referrerpolicy="no-referrer"
    >
      About
      <svg class="jk-ext-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <path d="M6 3h7v7M13 3 6.5 9.5M11 9.5V13H3V5h3.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </a>
    <a
      class="jk-credit-link"
      href={meta.attribution.developerUrl}
      target="_blank"
      rel="noopener noreferrer"
      referrerpolicy="no-referrer"
    >
      {meta.attribution.developerHandle}
      <svg class="jk-ext-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <path d="M6 3h7v7M13 3 6.5 9.5M11 9.5V13H3V5h3.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </a>
  </div>
  <span class="jk-credit-note">Opens externally on jellykit.site</span>
</footer>
