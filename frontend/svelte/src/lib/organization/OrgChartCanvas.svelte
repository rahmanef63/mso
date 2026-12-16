<script lang="ts">
  import type { OrganizationChart, OrganizationSeat, OrganizationSeatRuntime, OrganizationUnit } from "./org-api.ts";
  import { graphGestures, fitCamera, scaleCamera, type Camera } from "../graph-camera.ts";
  import { connector, layoutSeats, layoutUnits } from "./org-layout.ts";

  let {
    chart, runtime, unitId, selectedSeatId, onselectunit, onselectseat, onopenseat,
  }: {
    chart: OrganizationChart;
    runtime: OrganizationSeatRuntime[];
    unitId: string;
    selectedSeatId: string | null;
    onselectunit: (id: string) => void;
    onselectseat: (seat: OrganizationSeat | null) => void;
    onopenseat: (seat: OrganizationSeat) => void;
  } = $props();

  const UNIT_W = 206, UNIT_H = 76, SEAT_W = 206, SEAT_H = 76;

  let runtimeBySeat = $derived(new Map(runtime.map((row) => [row.seatId, row])));


  let unitNodes = $derived(layoutUnits(chart, { maxColumns: 3, startX: 20, startY: 16 }));
  let seatNodes = $derived(unitId ? layoutSeats(chart, unitId, { maxColumns: 3, startX: 20, startY: 16 }) : []);

  let width = $state(0), height = $state(0);
  let view = $state<Camera | null>(null);
  let visible = $derived(unitId ? seatNodes : unitNodes);
  let bounds = $derived({
    x: 0, y: 0,
    w: Math.max(...visible.map(p => p.x + UNIT_W), UNIT_W) + 20,
    h: Math.max(...visible.map(p => p.y + UNIT_H), UNIT_H) + 16,
  });
  let current = $derived(view ?? fitCamera(bounds, width, height, 1.1));

  function zoom(factor: number) {
    view = scaleCamera(current, { x: width / 2, y: height / 2 }, factor);
  }

  function fit() { view = null; }

  $effect(() => { if (visible) fit(); });

  let unitEdges = $derived.by(() => {
    const visible = new Set(unitNodes.map((node) => node.item.id));
    return chart.units
      .filter((unit) => unit.parentUnitId && visible.has(unit.parentUnitId))
      .map((unit) => ({ id: `u-${unit.parentUnitId}-${unit.id}`, from: unit.parentUnitId!, to: unit.id }));
  });

  let seatEdges = $derived.by(() => {
    const visible = new Set(seatNodes.map((node) => node.item.id));
    return seatNodes
      .filter((node) => node.item.reportsToSeatId && visible.has(node.item.reportsToSeatId))
      .map((node) => ({ id: `s-${node.item.reportsToSeatId}-${node.item.id}`, from: node.item.reportsToSeatId!, to: node.item.id, seat: node.item }));
  });

  let unitPoints = $derived(new Map(unitNodes.map((node) => [node.item.id, node])));
  let seatPoints = $derived(new Map(seatNodes.map((node) => [node.item.id, node])));

  function statusTone(status: OrganizationSeatRuntime["status"] | undefined): string {
    if (status === "ready") return "ok";
    if (status === "busy") return "warn";
    if (status === "offline" || status === "unresolved") return "danger";
    return "neutral";
  }

  function seatCount(unit: OrganizationUnit): number {
    return chart.seats.filter((seat) => seat.unitId === unit.id).length;
  }
</script>

<div class="org-canvas" data-org-canvas={unitId || "units"}>
  <div class="org-zoom" role="group" aria-label="Chart zoom controls">
    <button type="button" aria-label="Zoom out" onclick={() => zoom(0.8)}>−</button>
    <button type="button" aria-label={`${Math.round(current.zoom * 100)}%, reset zoom to actual size`} onclick={() => zoom(1 / current.zoom)}>{Math.round(current.zoom * 100)}%</button>
    <button type="button" aria-label="Zoom in" onclick={() => zoom(1.25)}>+</button>
    <button type="button" onclick={fit}>Fit</button>
  </div>
  <div class="org-viewport" bind:clientWidth={width} bind:clientHeight={height}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <svg role="group" tabindex="0" aria-label={unitId ? "Seats in the selected unit" : "Organization units tree"}
    use:graphGestures={{ read: () => current, write: value => view = value, fit }}>
    <g transform={`translate(${current.x} ${current.y}) scale(${current.zoom})`}>
    <g class="org-edges">
      {#if unitId}
        {#each seatEdges as edge (edge.id)}
          {@const from = seatPoints.get(edge.from)}
          {@const to = seatPoints.get(edge.to)}
          {#if from && to}
            {@const busy = runtimeBySeat.get(edge.from)?.status === "busy" || runtimeBySeat.get(edge.to)?.status === "busy"}
            <path
              d={connector(from.x + SEAT_W / 2, from.y + SEAT_H, to.x + SEAT_W / 2, to.y)}
              fill="none"
              stroke={busy ? "var(--warn)" : "var(--muted)"}
              stroke-width={busy ? 2.2 : 1.4}
              stroke-dasharray={edge.seat.reportsToSeatId && seatPoints.get(edge.seat.reportsToSeatId)?.external ? "6 4" : undefined}
            />
          {/if}
        {/each}
      {:else}
        {#each unitEdges as edge (edge.id)}
          {@const from = unitPoints.get(edge.from)}
          {@const to = unitPoints.get(edge.to)}
          {#if from && to}
            <path d={connector(from.x + UNIT_W / 2, from.y + UNIT_H, to.x + UNIT_W / 2, to.y)} fill="none" stroke="var(--muted)" stroke-width="1.4" />
          {/if}
        {/each}
      {/if}
    </g>

    {#if unitId}
      {#each seatNodes as node (node.item.id)}
        {@const rt = runtimeBySeat.get(node.item.id)}
        {@const tone = statusTone(rt?.status ?? (node.item.state === "vacant" ? "vacant" : undefined))}
        <g
          transform={`translate(${node.x} ${node.y})`}
          class="org-card"
          class:external={node.external}
          class:selected={selectedSeatId === node.item.id}
          role="button" tabindex="0"
          aria-pressed={selectedSeatId === node.item.id}
          onclick={() => onselectseat(node.item)}
          ondblclick={() => onopenseat(node.item)}
          onkeydown={(event) => {
            if (event.key === " " || event.key === "Enter") { event.preventDefault(); onselectseat(node.item); }
          }}
        >
          <title>{`${node.item.title} ${node.item.name} ${node.item.role}${node.external ? " · parent unit" : ""}, status ${rt?.status ?? node.item.state}`}</title>
          <rect width={SEAT_W} height={SEAT_H} rx="10" fill="var(--panel-solid)" stroke={selectedSeatId === node.item.id ? "var(--accent)" : "var(--border)"} stroke-width={selectedSeatId === node.item.id ? 2 : 1} />
          <circle cx="14" cy="18" r="4.5" fill={`var(--${tone === "ok" ? "ok" : tone === "warn" ? "warn" : tone === "danger" ? "danger" : "muted"})`} />
          <text x="26" y="22" font-size="14" font-weight="600" fill="var(--text)">{node.item.title.slice(0, 20)}</text>
          <text x="12" y="42" font-size="12" fill="var(--muted)">{node.item.name.slice(0, 26)}</text>
          <text x="12" y="60" font-size="12" fill="var(--muted)">{node.item.role.slice(0, node.external ? 10 : 18)}{node.external ? " · parent unit" : ""}</text>
        </g>
      {/each}
      {#if seatNodes.length === 0}
        <text x={bounds.w / 2} y="46" text-anchor="middle" font-size="12" fill="var(--muted)">No seats assigned to this unit</text>
      {/if}
    {:else}
      {#each unitNodes as node (node.item.id)}
        <g
          transform={`translate(${node.x} ${node.y})`}
          class="org-card"
          role="button" tabindex="0"
          onclick={() => onselectunit(node.item.id)}
          onkeydown={(event) => {
            if (event.key === " " || event.key === "Enter") { event.preventDefault(); onselectunit(node.item.id); }
          }}
        >
          <title>{`${node.item.name} ${node.item.kind} · ${node.item.status} ${seatCount(node.item)} ${seatCount(node.item) === 1 ? "seat" : "seats"} · ${node.item.key}`}</title>
          <rect width={UNIT_W} height={UNIT_H} rx="10" fill="var(--panel-solid)" stroke="var(--border)" />
          <text x="12" y="22" font-size="14" font-weight="600" fill="var(--text)">{node.item.name.slice(0, 24)}</text>
          <text x="12" y="42" font-size="12" fill="var(--muted)">{node.item.kind} · {node.item.status}</text>
          <text x="12" y="60" font-size="12" fill="var(--muted)">{seatCount(node.item)} {seatCount(node.item) === 1 ? "seat" : "seats"} · {node.item.key}</text>
        </g>
      {/each}
    {/if}
    </g>
  </svg>
  </div>
</div>

<style>
  .org-canvas { min-width: 0; border: var(--feature-rule); border-radius: var(--feature-panel-radius); background: var(--panel-solid); overflow: hidden; }
  .org-zoom { display: flex; justify-content: end; gap: 0.25rem; padding: 0.375rem; }
  .org-zoom button { min-width: var(--ui-control-height); min-height: var(--ui-control-height); padding-inline: 0.5rem; }
  .org-viewport { height: clamp(12rem, 32dvh, 28rem); background: radial-gradient(var(--border) 1px, transparent 1px) 0 0 / 24px 24px; }
  .org-canvas svg { display: block; width: 100%; height: 100%; touch-action: none; user-select: none; cursor: grab; }
  .org-card { cursor: pointer; }
  .org-card.external { opacity: 0.72; }
  .org-card text { pointer-events: none; }
  .org-card:focus-visible rect { stroke: var(--accent); stroke-width: 2.5; }
</style>
