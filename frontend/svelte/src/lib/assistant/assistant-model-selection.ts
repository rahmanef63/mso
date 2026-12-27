import type { ShellBridge } from "../shell-bridge.ts";
import { ApiError } from "./assistant-api.ts";
import { pickModel, readHostModels } from "./assistant-models.ts";
import type { AssistantState } from "./assistant-types.ts";

type ModelSelectionDeps = {
  fetcher: typeof fetch;
  getBridge: () => ShellBridge;
  getState: () => AssistantState;
  isDisposed: () => boolean;
  emit: (patch: Partial<AssistantState>) => void;
  hasRestoredSelection: boolean;
};

/** Own the listing lifecycle and revision check together for one Alfa window. */
export function createModelSelection(deps: ModelSelectionDeps) {
  const { fetcher, getBridge, getState, isDisposed, emit, hasRestoredSelection } = deps;
  let modelsGen = 0;
  let modelsAbort: AbortController | undefined;
  let expiry: number | undefined;

  async function loadModels(): Promise<void> {
    if (isDisposed()) return;
    if (expiry !== undefined) window.clearTimeout(expiry);
    const run = ++modelsGen;
    modelsAbort?.abort();
    const ctrl = (modelsAbort = new AbortController());
    emit({ modelsLoading: true, models: [] });
    try {
      const host = await readHostModels(ctrl.signal, fetcher, getBridge());
      if (isDisposed() || run !== modelsGen) return;
      const state = getState();
      const ref = pickModel(state.selectedModel.trim(), host);
      const selected = host.models.find(m => m.ref === ref);
      // A restored choice or same-name model on another account needs explicit consent.
      const changed = state.selectedRevision === "" || (selected && state.selectedRevision !== undefined && state.selectedRevision !== selected.revision)
        || (state.selectedRevision === undefined && hasRestoredSelection);
      const deadlines = host.models.map(m => m.expiresAt ?? 0).filter(Boolean);
      if (deadlines.length && typeof window !== "undefined") {
        expiry = window.setTimeout(() => { void loadModels(); }, Math.min(300_000, Math.max(1, Math.min(...deadlines) - Date.now())));
      }
      emit({
        models: host.models, providerReady: host.providerReady, selectedModel: changed ? "" : ref,
        selectedRevision: changed ? "" : (selected?.revision ?? state.selectedRevision),
        modelsLoading: false, error: null,
      });
    } catch (error) {
      if (isDisposed() || run !== modelsGen || ctrl.signal.aborted) return;
      emit({
        modelsLoading: false, providerReady: false, models: [],
        error: error instanceof ApiError ? error.message : "Could not load models. Check the backend and retry.",
      });
    } finally {
      if (modelsAbort === ctrl) modelsAbort = undefined;
    }
  }

  function canUseModel() {
    const state = getState();
    // Model-independent recipients and non-interactive controller clients remain independent.
    if (!modelsGen || (!state.modelsLoading && state.models.some(m =>
      m.ref === state.selectedModel && m.revision === state.selectedRevision && (!m.expiresAt || m.expiresAt > Date.now())))) return true;
    emit({ error: "Choose an available model or open AI Models in Settings." });
    return false;
  }

  const selectModel = (model: string): void => {
    if (isDisposed()) return;
    const selected = getState().models.find(m => m.ref === model);
    emit({ selectedModel: model, selectedRevision: selected?.revision });
  };

  function dispose() {
    modelsGen++;
    if (expiry !== undefined) window.clearTimeout(expiry);
    modelsAbort?.abort();
    modelsAbort = undefined;
  }

  return { loadModels, selectModel, canUseModel, dispose };
}
