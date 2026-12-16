<script module lang="ts">
  import type { WorkflowGraphSummary } from "./workflows-api.ts";
  import { computeLayoutPreview, type WorkflowPreviewLayout } from "./workflow-canvas-math.ts";
  export type { PreviewNode, PreviewEdge, WorkflowPreviewLayout } from "./workflow-canvas-math.ts";
  export function layoutWorkflowPreview(graph: Pick<WorkflowGraphSummary, "name" | "status" | "nodeCount" | "edgeCount">): WorkflowPreviewLayout {
    return computeLayoutPreview(graph);
  }
</script>

<script lang="ts">
  import WorkflowPort from "./WorkflowPort.svelte";
  import { graphGestures, scaleCamera } from "../graph-camera.ts";
  import { bezierEdgePath, canAcceptInput, computeFitViewport, inputPortPos, outputPortPos, runStateStroke, STUDIO_NODE_H, STUDIO_NODE_W, statusTokens, synthesizeStudioGraph } from "./workflow-canvas-math.ts";
  import { nodeBadgeOf, sourceHandlesOf, type WorkflowEdge, type WorkflowNode, type WorkflowRunNodeState } from "./workflow-types.ts";

  type Props = {
    graph: WorkflowGraphSummary; nodes?: WorkflowNode[]; edges?: WorkflowEdge[];
    selectedNodeId?: string | null; selectedEdgeId?: string | null;
    runNodeStates?: Record<string, WorkflowRunNodeState>;
    onSelectNode?: (id: string | null) => void; onSelectEdge?: (id: string | null) => void;
    onMoveNode?: (id: string, x: number, y: number) => void;
    onConnect?: (sourceId: string, targetId: string, sourceHandle?: string) => void;
    onDeleteSelection?: () => void; onTidy?: () => void;
  };
  let { graph, nodes, edges, selectedNodeId = null, selectedEdgeId = null, runNodeStates = {}, onSelectNode, onSelectEdge, onMoveNode, onConnect, onDeleteSelection, onTidy }: Props = $props();
  const uid = $props.id();
  let width = $state(860), height = $state(380);
  let VIEW_W = $derived(width || 860), VIEW_H = $derived(height || 380);

  let camera = $state({ x: 0, y: 0, zoom: 1 });
  let { x: panX, y: panY, zoom } = $derived(camera);
  let overview = $derived(zoom < 0.9);
  // A fitted graph shrinks the SVG coordinate system. Grow the hit area into
  // the gap around a node without changing the graph bounds or port positions.
  let hitPadding = $derived(Math.min(12, Math.max(0, (50 / zoom - STUDIO_NODE_H) / 2)));
  let pendingFrom = $state<{ nodeId: string; handle: string } | null>(null);
  let lastViewport = $state("");
  let fallback = $derived(synthesizeStudioGraph(graph));
  let activeNodes = $derived(nodes ?? fallback.nodes);
  let activeEdges = $derived(edges ?? fallback.edges);
  let nodeMap = $derived(new Map(activeNodes.map((n) => [n.id, n])));
  let tokens = $derived(statusTokens(graph.status));
  let svgLabel = $derived(`Workflow topology preview for ${graph.name}: ${activeNodes.length} ${activeNodes.length === 1 ? "node" : "nodes"}, ${activeEdges.length} ${activeEdges.length === 1 ? "edge" : "edges"}, status ${graph.status}`);

  $effect(() => {
    const viewport = JSON.stringify([graph.id, width, height, activeNodes.length]);
    if (width && height && viewport !== lastViewport) {
      lastViewport = viewport; pendingFrom = null;
      fitView();
    }
  });

  function fitView() {
    const result = computeFitViewport(activeNodes, VIEW_W, VIEW_H);
    camera = { x: result.panX, y: result.panY, zoom: result.zoom };
  }
  function stepZoom(factor: number) {
    camera = scaleCamera(camera, { x: VIEW_W / 2, y: VIEW_H / 2 }, factor);
  }
  function drag(id: string) {
    const node = nodeMap.get(id);
    if (!node || !onMoveNode) return;
    const { x, y } = node.position;
    return (dx: number, dy: number) => onMoveNode?.(id, Math.round(x + dx), Math.round(y + dy));
  }
  function clearSelection() { pendingFrom = null; onSelectNode?.(null); onSelectEdge?.(null); }
  function connectOut(nodeId: string, handle: string) { pendingFrom = { nodeId, handle }; }
  function connectIn(targetId: string) { if (!pendingFrom) return; onConnect?.(pendingFrom.nodeId, targetId, pendingFrom.handle); pendingFrom = null; }
  function onKeyActivate(ev: KeyboardEvent, fn: () => void) {
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); fn(); }
    else if (ev.key === "Escape") pendingFrom = null;
    else if ((ev.key === "Delete" || ev.key === "Backspace") && (selectedNodeId || selectedEdgeId)) { ev.preventDefault(); onDeleteSelection?.(); }
  }
</script>

<figure class="wf-canvas-card" data-workflow-canvas={graph.id} data-canvas-tone={tokens.tone}>
  <figcaption class="wf-canvas-header">
    <div class="wf-canvas-title">
      <strong>{graph.name}</strong>
      <span class="wf-canvas-badge" data-tone={tokens.tone}>{graph.status}</span>
      <span class="wf-canvas-count">{activeNodes.length} {activeNodes.length === 1 ? "node" : "nodes"}</span>
    </div>
    <div class="wf-canvas-controls">
      <button type="button" class="wf-tool-btn" aria-label="Zoom out" onclick={() => stepZoom(0.8)}>-</button>
      <button type="button" class="wf-zoom-pct" aria-label={`${Math.round(zoom * 100)}%, reset zoom to actual size`} onclick={() => stepZoom(1 / zoom)}>{Math.round(zoom * 100)}%</button>
      <button type="button" class="wf-tool-btn" aria-label="Zoom in" onclick={() => stepZoom(1.25)}>+</button>
      <button type="button" class="wf-tool-btn" onclick={fitView}>Fit</button>
      {#if onTidy}<button type="button" class="wf-tool-btn" onclick={() => { onTidy?.(); fitView(); }}>Tidy</button>{/if}
      {#if onDeleteSelection && (selectedNodeId || selectedEdgeId)}
        <button type="button" class="wf-tool-btn danger" onclick={onDeleteSelection}>Delete selected</button>
      {/if}
    </div>
  </figcaption>
  {#if pendingFrom}
    <div class="wf-connect-banner" role="status">
      <span>Choose an input port to connect from <strong>{nodeMap.get(pendingFrom.nodeId)?.name ?? pendingFrom.nodeId}</strong> ({pendingFrom.handle}).</span>
      <button type="button" class="wf-tool-btn" onclick={() => { pendingFrom = null; }}>Cancel</button>
    </div>
  {/if}
  <div class="wf-svg-wrap" bind:clientWidth={width} bind:clientHeight={height}>
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="group" aria-label={svgLabel}
      use:graphGestures={{ read: () => camera, write: value => camera = value, fit: fitView, drag }}>
      <title>{svgLabel}</title>
      <defs>
        <pattern id={`${uid}-grid`} width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="var(--border)" /></pattern>
        <marker id={`${uid}-arrow`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill={tokens.strokeToken} /></marker>
        <marker id={`${uid}-arrow-sel`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" /></marker>
      </defs>
      <rect width={VIEW_W} height={VIEW_H} fill={`url(#${uid}-grid)`} class="wf-pan-bg" role="button" tabindex="0" aria-label="Pan canvas or clear selection. Arrow keys pan, plus and minus zoom, F fits the graph." onclick={clearSelection} onkeydown={(e) => onKeyActivate(e, clearSelection)} />
      <g transform={`translate(${panX} ${panY}) scale(${zoom})`}>
        {#if activeNodes.length === 0}
          <text x={(VIEW_W / 2 - panX) / zoom} y={(VIEW_H / 2 - panY) / zoom} text-anchor="middle" dominant-baseline="middle" fill="var(--muted)" font-size="13">No nodes configured in this workflow graph</text>
        {:else}
          {#each activeEdges as edge (edge.id)}
            {@const src = nodeMap.get(edge.source)}{@const tgt = nodeMap.get(edge.target)}
            {#if src && tgt}
              {@const p1 = outputPortPos(src, edge.sourceHandle)}{@const p2 = inputPortPos(tgt)}
              {@const d = bezierEdgePath(p1.x, p1.y, p2.x - 5, p2.y)}{@const isSel = selectedEdgeId === edge.id}
              <g class="wf-edge-group" role="button" tabindex="0" aria-label={`Select edge ${edge.source} to ${edge.target}`} onclick={(e) => { e.stopPropagation(); onSelectEdge?.(edge.id); }} onkeydown={(e) => onKeyActivate(e, () => onSelectEdge?.(edge.id))}>
                <path {d} fill="none" stroke="transparent" stroke-width="14" />
                <path {d} fill="none" stroke={isSel ? "var(--accent)" : tokens.strokeToken} stroke-width={isSel ? 3 : 2} stroke-dasharray={edge.disabled || edge.style === "dashed" ? "6 4" : undefined} stroke-opacity={edge.disabled ? 0.45 : 0.9} marker-end={`url(#${uid}-${isSel ? "arrow-sel" : "arrow"})`} />
                {#if edge.sourceHandle}<text x={(p1.x + p2.x) / 2} y={(p1.y + p2.y) / 2 - 6} text-anchor="middle" fill="var(--muted)" font-size="10">{edge.sourceHandle}</text>{/if}
              </g>
            {/if}
          {/each}
          {#each activeNodes as node (node.id)}
            {@const isSel = selectedNodeId === node.id}{@const rState = runNodeStates[node.id]}{@const handles = sourceHandlesOf(node)}
            {@const ringStroke = isSel ? "var(--accent)" : runStateStroke(rState, tokens.strokeToken)}
            {@const available = handles.length > 1 ? 10 : overview ? 14 : 20}
            {@const badge = rState || nodeBadgeOf(node)}
            {@const name = node.name.length > available ? `${node.name.slice(0, available - 1)}…` : node.name}
            <g transform={`translate(${node.position.x} ${node.position.y})`} class="wf-node-group" data-node-id={node.id} data-drag-id={node.id}
              opacity={node.disabled ? 0.55 : 1}>
              <g class="wf-node-action" role="button" tabindex="0"
                aria-pressed={isSel} onclick={() => onSelectNode?.(node.id)} onkeydown={(e) => onKeyActivate(e, () => onSelectNode?.(node.id))}>
                <title>{node.name} · {badge} ({node.type})</title>
                {#if hitPadding > 0}
                  <rect y={-hitPadding} width={STUDIO_NODE_W} height={STUDIO_NODE_H + 2 * hitPadding} fill="transparent" />
                {/if}
                {#if rState || isSel}<rect x="-3" y="-3" width={STUDIO_NODE_W + 6} height={STUDIO_NODE_H + 6} rx="12" fill="none" stroke={ringStroke} stroke-width={isSel ? 2.5 : 2} stroke-opacity="0.85" />{/if}
                <rect width={STUDIO_NODE_W} height={STUDIO_NODE_H} rx="10" fill="var(--panel-solid)" stroke={ringStroke} stroke-width="1.5" />
                <text x="14" y={badge === name ? 41 : 34} fill="var(--text)" font-size={overview ? 19 : 14} font-weight="600">{name}</text>
                {#if badge !== name}<text x="14" y="54" fill="var(--muted)" font-size={overview ? 14 : 12}>{badge}</text>{/if}
              </g>
              {#if canAcceptInput(node)}
                {#if pendingFrom}
                  <WorkflowPort x={0} y={STUDIO_NODE_H / 2} {zoom} nodeId={node.id}
                    label={`Connect input of ${node.name}`} activate={() => connectIn(node.id)} {onKeyActivate} />
                {:else}
                  <circle cx="0" cy={STUDIO_NODE_H / 2} r="6" fill="var(--panel-solid)" stroke="var(--muted)" stroke-width="2" />
                {/if}
              {/if}
              {#each handles as handle, hIdx (handle)}
                {@const py = STUDIO_NODE_H * ((hIdx + 1) / (handles.length + 1))}
                {@const connecting = pendingFrom?.nodeId === node.id && pendingFrom.handle === handle}
                <WorkflowPort x={STUDIO_NODE_W} y={py} {zoom} {handle} nodeId={node.id} multiple={handles.length > 1}
                  active={connecting} color={tokens.strokeToken} label={`Connect output ${handle} of ${node.name}`}
                  activate={() => connectOut(node.id, handle)} {onKeyActivate} />
                {#if handles.length > 1}<text x={STUDIO_NODE_W - 10} y={py + 1} text-anchor="end" dominant-baseline="middle" fill="var(--muted)" font-size="9">{handle}</text>{/if}
              {/each}
            </g>
          {/each}
        {/if}
      </g>
    </svg>
  </div>
</figure>

<style>
  .wf-canvas-card { margin: 0; display: grid; gap: 0.5rem; min-width: 0; }
  .wf-canvas-header { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; min-width: 0; }
  .wf-canvas-title, .wf-canvas-controls { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; min-width: 0; }
  .wf-canvas-count, .wf-zoom-pct { font-size: 0.75rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .wf-canvas-badge { display: inline-block; padding: 0.1rem 0.5rem; border: 1px solid var(--border); border-radius: 999px; font-size: 0.72rem; color: var(--muted); }
  .wf-canvas-badge[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .wf-canvas-badge[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .wf-tool-btn { min-height: 1.9rem; padding: 0.2rem 0.55rem; font-size: 0.78rem; }
  .wf-connect-banner { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; padding: 0.35rem 0.55rem; border: 1px solid var(--accent); border-radius: 0.5rem; background: var(--panel-solid); font-size: 0.8rem; }
  .wf-svg-wrap { width: 100%; min-width: 0; overflow: hidden; border: 1px solid var(--border); border-radius: 0.5rem; background: var(--panel); touch-action: none; }
  .wf-svg-wrap svg { display: block; width: 100%; height: clamp(16rem, 49dvh, 37rem); user-select: none; }
  .wf-pan-bg { cursor: grab; } .wf-node-group { cursor: move; } .wf-edge-group { cursor: pointer; }
  .wf-canvas-controls button { min-width: var(--ui-control-height); min-height: var(--ui-control-height); padding-inline: 0.5rem; }
  @container feature (max-width: 19rem) {
    .wf-canvas-controls { width: 100%; gap: 0.25rem; }
    .wf-canvas-controls button { flex: 1; min-width: 48px; padding-inline: 0.125rem; }
    .wf-canvas-controls .danger { flex-basis: 100%; }
  }
  .wf-node-action:focus-visible rect:not([fill="transparent"]), .wf-edge-group:focus-visible path:last-of-type { stroke: var(--accent); stroke-width: 3; }
  .wf-node-group text { pointer-events: none; }
  .wf-canvas-title strong { overflow-wrap: anywhere; }
</style>
