<script lang="ts">
  import { onMount } from "svelte";
  import ChatComposer from "../../src/lib/assistant/ChatComposer.svelte";
  import {
    createAssistantController,
    initialAssistantState,
    type AssistantState,
  } from "../../src/lib/assistant/assistant-controller";
  import type { AssistantModel } from "../../src/lib/assistant/assistant-api";

  // Test-only fixture. It drives the real ChatComposer through the real
  // controller with an injected catalog fetcher, so no /api request, credential
  // or provider call leaves the page. Scenario comes from ?scenario=.
  const CATALOG_A: AssistantModel[] = [
    { ref: "anthropic/claude-opus-4-8", provider: "anthropic", id: "claude-opus-4-8", name: "Claude Opus 4.8" },
    { ref: "openai/gpt-4o", provider: "openai", id: "gpt-4o", name: "GPT-4o" },
  ];
  const CATALOG_B: AssistantModel[] = [
    { ref: "google/gemini-2.0-flash", provider: "google", id: "gemini-2.0-flash", name: "Gemini 2.0 Flash" },
  ];
  const CATALOG_AMBIGUOUS: AssistantModel[] = [
    { ref: "openai/gpt-4o", provider: "openai", id: "gpt-4o", name: "GPT-4o" },
    { ref: "azure/gpt-4o", provider: "azure", id: "gpt-4o", name: "GPT-4o" },
  ];

  let scenario = $state("switch");
  let view = $state<AssistantState>(initialAssistantState());
  let draft = $state("");
  let catalog = $state<AssistantModel[]>(CATALOG_A);
  let failNext = $state(false);
  let calls = $state(0);
  let controller: ReturnType<typeof createAssistantController> | undefined;

  const fetcher: typeof fetch = async (input) => {
    // This fixture exercises the legacy catalog path when provider discovery is unavailable.
    if (String(input) === "/api/config") return new Response(null, { status: 404 });
    calls++;
    if (String(input) !== "/api/models") throw new Error(`unexpected fetch ${String(input)}`);
    if (failNext) {
      failNext = false;
      throw new Error("synthetic catalog outage");
    }
    return Response.json({ models: catalog });
  };

  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    scenario = params.get("scenario") ?? "switch";
    const initialModel = scenario === "ambiguous" ? "gpt-4o" : "";
    catalog = scenario === "ambiguous" ? CATALOG_AMBIGUOUS : CATALOG_A;
    failNext = scenario === "error";
    controller = createAssistantController((next) => { view = next; }, { fetcher, initialModel });
    void controller.loadModels();
    return () => controller?.dispose();
  });

  function refresh(next: AssistantModel[]) {
    catalog = next;
    void controller?.loadModels();
  }
</script>

<section data-testid="fixture" data-scenario={scenario}>
  <p data-testid="selected">{view.selectedModel}</p>
  <p data-testid="error">{view.error ?? ""}</p>
  <p data-testid="model-count">{view.models.length}</p>
  <p data-testid="calls">{calls}</p>

  <ChatComposer
    sessionKey="picker-fixture"
    bind:draft
    models={view.models}
    modelsLoading={view.modelsLoading}
    selectedModel={view.selectedModel}
    streaming={view.streaming}
    activeModeLabel={null}
    onSelectModel={(model) => controller?.selectModel(model)}
    onClearMode={() => {}}
    onSubmit={() => false}
    onStop={() => {}}
  />

  <button type="button" data-testid="refresh-b" onclick={() => refresh(CATALOG_B)}>Refresh B</button>
  <button type="button" data-testid="refresh-ambiguous" onclick={() => refresh(CATALOG_AMBIGUOUS)}>Refresh ambiguous</button>
  <button type="button" data-testid="retry" onclick={() => void controller?.loadModels()}>Retry models</button>
</section>
