/**
 * Draft model for a provider change in Settings -> AI.
 *
 * The provider select edits a DRAFT. Choosing a provider must not write the
 * committed provider/model: canceling or reopening reloads the stored config
 * and calls this again with the original cfg. This helper is pure so that rule
 * is testable without the UI.
 */
export type DraftAiConfig = { provider?: string; model?: string };
export type DraftProvider = { id: string; models?: string[] };
export type DraftCatalogRow = { id: string; recommendedFreeModel?: string | null };

export function draftModelForProvider(
  cfg: DraftAiConfig | null | undefined,
  providers: readonly DraftProvider[],
  catalog: readonly DraftCatalogRow[],
  provider: string,
): string {
  if (!provider) return "";
  if (cfg && cfg.provider === provider) return cfg.model ?? "";
  const custom = providers.find((p) => p.id === provider);
  if (custom?.models?.[0]) return custom.models[0];
  return catalog.find((p) => p.id === provider)?.recommendedFreeModel ?? "";
}
