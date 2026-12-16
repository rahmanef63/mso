<script lang="ts">
  import "./MemoryGraphCanvas.css";
  import { graphGestures, fitCamera, scaleCamera, type Camera } from "../graph-camera.ts";
  import type { MemoryEdgeKind, MemoryGraphEdge, MemoryGraphNode } from "./memory-graph-api.ts";
  import {
    computeBounds,
    groupColor,
    placeNodes,

    type GraphLayoutName,
    type Point,
  } from "./memory-graph-layout.ts";

  let {
    nodes, edges, layout, selectedId, hoverId, onselect, onhover, onopen,
  }: {
    nodes: MemoryGraphNode[];
    edges: MemoryGraphEdge[];
    layout: GraphLayoutName;
    selectedId: string | null;
    hoverId: string | null;
    onselect: (id: string) => void;
    onhover: (id: string | null) => void;
    onopen: (node: MemoryGraphNode) => void;
  } = $props();

  let width = $state(0), height = $state(0);
  let dragOffsets = $state<Record<string, Point>>({});
  let view = $state<Camera | null>(null);

  let base = $derived(placeNodes(nodes, edges, layout));
  let groups = $derived([...new Set(nodes.map((node) => node.group))]);
  let points = $derived.by(() => {
    const next = new Map<string, Point>();
    for (const [id, point] of base) {
      const offset = dragOffsets[id];
      next.set(id, offset ? { x: point.x + offset.x, y: point.y + offset.y } : point);
    }
    return next;
  });
  let bounds = $derived(computeBounds(points));
  let current = $derived(view ?? fitCamera(bounds, width, height, 1.3));

  let connected = $derived.by(() => {
    const focus = hoverId ?? selectedId;
    const set = new Set<string>();
    if (!focus) return set;
    set.add(focus);
    for (const edge of edges) {
      if (edge.source === focus) set.add(edge.target);
      else if (edge.target === focus) set.add(edge.source);
    }
    return set;
  });

  $effect(() => {
    if (base) {
      dragOffsets = {};
      view = null;
    }
  });

  function zoom(factor: number) {
    view = scaleCamera(current, { x: width / 2, y: height / 2 }, factor);
  }

  function fit() { view = null; }

  function drag(id: string) {
    const start = dragOffsets[id] ?? { x: 0, y: 0 };
    return (dx: number, dy: number) => {
      view ??= current;
      dragOffsets[id] = { x: start.x + dx, y: start.y + dy };
    };
  }

  function kindTone(kind: MemoryGraphNode["kind"]): string {
    if (kind === "folder") return "folder";
    if (kind === "ghost") return "ghost";
    return "node";
  }

  function radius(node: MemoryGraphNode): number {
    return node.kind === "folder" ? 16 : 8 + Math.min(node.degree, 8) * 1.6;
  }

  function edgeTitle(edge: MemoryGraphEdge): string {
    return `${edge.kind} ${edge.resolved ? "resolved" : "unresolved"} link`;
  }

  function dashFor(kind: MemoryEdgeKind, resolved: boolean): string | undefined {
    return resolved ? undefined : "4 3";
  }
</script>

<div class="mg-canvas" data-graph-layout={layout}>
  <div class="mg-zoom" role="group" aria-label="Graph zoom controls">
    <button type="button" onclick={() => zoom(0.8)} aria-label="Zoom out">−</button>
    <button type="button" onclick={() => zoom(1 / current.zoom)} aria-label={`${Math.round(current.zoom * 100)}%, reset zoom to actual size`}>{Math.round(current.zoom * 100)}%</button>
    <button type="button" onclick={() => zoom(1.25)} aria-label="Zoom in">+</button>
    <button type="button" onclick={fit}>Fit</button>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <svg
    role="application"
    aria-label={`Memory graph canvas with ${nodes.length} nodes and ${edges.length} links. Arrow keys pan, plus and minus zoom, F fits the graph.`}
    tabindex="0"
    bind:clientWidth={width}
    bind:clientHeight={height}
    use:graphGestures={{ read: () => current, write: value => view = value, fit, drag }}
  >
    <g transform={`translate(${current.x} ${current.y}) scale(${current.zoom})`}>
    <g class="mg-edges">
      {#each edges as edge (`${edge.kind}:${edge.source}:${edge.target}`)}
        {@const source = points.get(edge.source)}
        {@const target = points.get(edge.target)}
        {#if source && target}
          {@const dim = connected.size > 0 && !(connected.has(edge.source) && connected.has(edge.target))}
          <line
            x1={source.x} y1={source.y} x2={target.x} y2={target.y}
            stroke={dim ? "var(--border)" : edge.resolved ? "var(--muted)" : "var(--warn)"}
            stroke-opacity={dim ? 0.25 : edge.resolved ? 0.6 : 0.45}
            stroke-width={connected.size > 0 && !dim ? 2 : 1.2}
            stroke-dasharray={dashFor(edge.kind, edge.resolved)}
          ><title>{edgeTitle(edge)}</title></line>
        {/if}
      {/each}
    </g>
    <g class="mg-nodes">
      {#each nodes as node (node.id)}
        {@const point = points.get(node.id)}
        {#if point}
          {@const r = radius(node)}
          {@const dim = connected.size > 0 && !connected.has(node.id)}
          {@const active = selectedId === node.id || hoverId === node.id}
          <g
            transform={`translate(${point.x} ${point.y})`}
            role="button"
            tabindex="0"
            aria-pressed={selectedId === node.id}
            aria-label={`${node.title}, ${node.kind}, ${node.degree} links`}
            class="mg-node"
            data-kind={kindTone(node.kind)}
            class:dimmed={dim}
            class:active
            data-drag-id={node.id}
            onclick={() => onselect(node.id)}
            ondblclick={() => onopen(node)}
            onmouseenter={() => onhover(node.id)}
            onmouseleave={() => onhover(null)}
            onfocus={() => onhover(node.id)}
            onblur={() => onhover(null)}
            onkeydown={(event) => {
              if (event.key === " " || event.key === "Enter") { event.preventDefault(); onselect(node.id); }
            }}
          >
            <title>{node.title}</title>
            <circle r={Math.max(r, 22 / Math.max(0.75, current.zoom))} fill="transparent" />
            {#if node.kind === "folder"}
              <rect x={-r} y={-r} width={r * 2} height={r * 2} rx="4" fill={groupColor(node.group, groups)} stroke={active ? "var(--accent)" : "var(--border)"} stroke-width={active ? 3 : 1} />
            {:else}
              <circle
                r={r}
                fill={node.kind === "ghost" ? "var(--panel-solid)" : groupColor(node.group, groups)}
                fill-opacity={node.kind === "ghost" ? 0.3 : 0.92}
                stroke={active ? "var(--accent)" : node.kind === "ghost" ? "var(--muted)" : "var(--border)"}
                stroke-dasharray={node.kind === "ghost" ? "3 2" : undefined}
                stroke-width={active ? 3 : 1.4}
              />
            {/if}
            <text y={r + 18} text-anchor="middle" fill="var(--text)" font-size="13" stroke="var(--panel-solid)" stroke-width="4" paint-order="stroke" stroke-linejoin="round">{node.title.length > 18 ? node.title.slice(0, 17) + "…" : node.title}</text>
          </g>
        {/if}
      {/each}
    </g>
    </g>
  </svg>
</div>
{#if Object.keys(dragOffsets).length}
  <button class="mg-reset" type="button" onclick={() => { dragOffsets = {}; fit(); }}>Reset positions</button>
{/if}
