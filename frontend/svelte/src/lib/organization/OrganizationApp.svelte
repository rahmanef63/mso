<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import "./OrganizationApp.css";
  import { onMount, tick } from "svelte";
  import {
    createOrganizationController,
    ApiError,
    type OrganizationSeat,
    type OrganizationSeatRuntime,
    type OrganizationState,
    type OrganizationUnit,
  } from "./org-api.ts";
  import { mutateOrganization, seatDraftFrom, unitDraftFrom, type OrganizationMutation } from "./org-mutations.ts";
  import OrgChartCanvas from "./OrgChartCanvas.svelte";
  import OrgEditorDrawer from "./OrgEditorDrawer.svelte";
  import OrgInspector from "./OrgInspector.svelte";
  import OrgRecordList from "./OrgRecordList.svelte";
  import OrgToolbar from "./OrgToolbar.svelte";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  type EditorState = { mode: "unit"; unit: OrganizationUnit | null } | { mode: "seat"; seat: OrganizationSeat | null } | null;

  let view = $state<OrganizationState>({ kind: "loading" });
  let filterQuery = $state("");
  let unitId = $state("");
  let selectedSeatId = $state<string | null>(null);
  let mode = $state<"chart" | "list">("chart");
  let editor = $state<EditorState>(null);
  let saving = $state(false);
  let refreshing = $state(false);
  let editConflict = $state<"reload" | "changed" | null>(null);
  let actionError = $state("");
  let refreshError = $state("");
  let notice = $state("");
  let controller: ReturnType<typeof createOrganizationController> | undefined;
  const lifetime = new AbortController();

  // Organization writes require operator (seat execution bindings require Owner).
  let canEdit = $derived(role === "operator" || role === "owner");

  let runtimeBySeat = $derived.by(() => {
    if (view.kind !== "ready") return new Map<string, OrganizationSeatRuntime>();
    return new Map(view.runtime.map((entry) => [entry.seatId, entry]));
  });

  let units = $derived.by<OrganizationUnit[]>(() => (view.kind === "ready"
    ? [...view.chart.units].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    : []));

  let seats = $derived.by<OrganizationSeat[]>(() => (view.kind === "ready"
    ? [...view.chart.seats].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    : []));

  let selectedSeat = $derived.by<OrganizationSeat | null>(() =>
    selectedSeatId ? seats.find((seat) => seat.id === selectedSeatId) ?? null : null);

  let scopedUnit = $derived.by<OrganizationUnit | null>(() =>
    unitId ? units.find((unit) => unit.id === unitId) ?? null : null);

  function matchesUnit(unit: OrganizationUnit, query: string) {
    return `${unit.name} ${unit.key} ${unit.kind} ${unit.status} ${unit.description ?? ""}`.toLowerCase().includes(query);
  }

  let filteredSeats = $derived.by<OrganizationSeat[]>(() => {
    const query = filterQuery.trim().toLowerCase();
    const scoped = unitId ? seats.filter((seat) => seat.unitId === unitId) : seats;
    if (!query || (scopedUnit && matchesUnit(scopedUnit, query))) return scoped;
    return scoped.filter((seat) => {
      const runtime = runtimeBySeat.get(seat.id);
      const detail = seat.target.kind === "project-agent" ? seat.target.project
        : seat.target.kind === "local-agent" || seat.target.kind === "a2a" ? seat.target.ref : "";
      return `${seat.name} ${seat.title} ${seat.role} ${seat.state} ${seat.seatMode} ${seat.target.kind} ${detail} ${runtime?.status ?? ""} ${runtime?.label ?? ""} ${seat.responsibilities.join(" ")}`
        .toLowerCase().includes(query);
    });
  });

  let chartSeats = $derived.by(() => {
    if (!unitId) return filteredSeats;
    const parents = new Set(filteredSeats.map(seat => seat.reportsToSeatId));
    return [...filteredSeats, ...seats.filter(seat => seat.unitId !== unitId && parents.has(seat.id))];
  });

  let filteredUnits = $derived.by<OrganizationUnit[]>(() => {
    const query = filterQuery.trim().toLowerCase();
    if (!query) return units;
    const matching = new Set(filteredSeats.map((seat) => seat.unitId));
    return units.filter((unit) => matching.has(unit.id) || matchesUnit(unit, query));
  });

  let stateTag = $derived.by(() => {
    if (view.kind !== "ready") return view.kind;
    if (units.length === 0 && seats.length === 0) return "empty";
    if (unitId ? filteredSeats.length === 0 && !filteredUnits.some(unit => unit.id === unitId) : filteredUnits.length === 0) {
      return "no-filter-matches";
    }
    return "ready";
  });

  async function selectUnit(id: string) {
    unitId = id;
    selectedSeatId = null;
    await tick();
    backToUnits?.focus();
  }
  let backToUnits = $state<HTMLButtonElement>();

  function clearScope() {
    unitId = "";
    selectedSeatId = null;
  }

  async function submitEdit(payload: { unit?: Record<string, unknown>; seat?: Record<string, unknown> }) {
    if (view.kind !== "ready" || saving || refreshing || editConflict || !canEdit) return;
    const mutation: OrganizationMutation = payload.unit
      ? { action: "unit_upsert", unit: payload.unit }
      : { action: "seat_upsert", seat: payload.seat ?? {} };
    saving = true;
    actionError = "";
    notice = "";
    try {
      const chart = await mutateOrganization(mutation, view.chart.revision, lifetime.signal);
      if (lifetime.signal.aborted) return;
      const runtime = view.kind === "ready" ? view.runtime.filter(entry => entry.seatId !== payload.seat?.id) : [];
      view = { kind: "ready", chart, runtime };
      notice = payload.unit ? "Unit saved." : "Seat saved.";
      editor = null;
      await refreshRuntime();
    } catch (cause) {
      if (!lifetime.signal.aborted) {
        editConflict = cause instanceof ApiError && cause.status === 409 ? "reload" : null;
        actionError = cause instanceof Error ? cause.message : "Could not save the organization chart.";
      }
    } finally {
      saving = false;
    }
  }

  async function removeRecord(kind: "unit" | "seat", id: string) {
    if (view.kind !== "ready" || saving || refreshing || !canEdit) return;
    saving = true;
    actionError = "";
    notice = "";
    try {
      const chart = await mutateOrganization(
        { action: kind === "unit" ? "unit_delete" : "seat_delete", id },
        view.chart.revision,
        lifetime.signal,
      );
      if (lifetime.signal.aborted) return;
      view = { kind: "ready", chart, runtime: view.kind === "ready" ? view.runtime : [] };
      notice = kind === "unit" ? "Unit deleted." : "Seat deleted.";
      if (kind === "unit" && unitId === id) clearScope();
      if (kind === "seat" && selectedSeatId === id) selectedSeatId = null;
      await refreshRuntime();
    } catch (cause) {
      if (!lifetime.signal.aborted) actionError = cause instanceof Error ? cause.message : "Could not delete the record.";
    } finally {
      saving = false;
    }
  }

  async function refreshRuntime() {
    refreshing = true;
    refreshError = "";
    try {
      await controller?.refresh(message => { refreshError = message; });
    } finally {
      refreshing = false;
    }
  }

  export function refresh() {
    if (saving || refreshing) return;
    if (view.kind === "ready") void refreshRuntime();
    else void controller?.refresh();
  }

  async function reloadEdit() {
    if (refreshing || !editor) return;
    const opened = editor;
    await refreshRuntime();
    if (refreshError || view.kind !== "ready") {
      actionError = refreshError || (view.kind === "error" ? view.message : actionError);
      return;
    }
    const previous = opened.mode === "unit" && opened.unit ? unitDraftFrom(opened.unit)
      : opened.mode === "seat" && opened.seat ? seatDraftFrom(opened.seat) : null;
    const currentUnit = opened.mode === "unit" ? units.find(unit => unit.id === previous?.id) : undefined;
    const currentSeat = opened.mode === "seat" ? seats.find(seat => seat.id === previous?.id) : undefined;
    const current = currentUnit ? unitDraftFrom(currentUnit) : currentSeat ? seatDraftFrom(currentSeat) : null;
    if (previous && JSON.stringify(current) !== JSON.stringify(previous)) {
      editConflict = "changed";
      actionError = current
        ? "This record changed. Close and reopen it to edit the latest values. Your draft is available to copy."
        : "This record was deleted. Your draft is available to copy before closing.";
      return;
    }
    editConflict = null;
    actionError = "";
  }

  onMount(() => {
    controller = createOrganizationController((next) => {
      view = next;
      if (next.kind === "ready") {
        if (unitId && !next.chart.units.some(unit => unit.id === unitId)) clearScope();
        if (selectedSeatId && !next.chart.seats.some(seat => seat.id === selectedSeatId)) selectedSeatId = null;
      }
    });
    void controller.refresh();
    return () => { controller?.dispose(); lifetime.abort(); };
  });
</script>

<section aria-labelledby="org-title" aria-busy={view.kind === "loading"} data-org-state={stateTag}>
  <OrgToolbar
    title={view.kind === "ready" ? view.chart.name : "Organization"}
    revision={view.kind === "ready" ? view.chart.revision : null}
    {mode}
    {canEdit}
    hasUnits={units.length > 0}
    loading={view.kind === "loading" || refreshing}
    {unitId}
    bind:backToUnits
    counts={{ units: units.length, seats: seats.length }}
    onmode={(value) => { mode = value; }}
    onnewunit={() => { editor = { mode: "unit", unit: null }; }}
    onnewseat={() => { editor = { mode: "seat", seat: null }; }}
    onrefresh={refresh}
    onclearscope={clearScope}
  />

  <div class="org-filter-wrap">
    <label class="sr-only" for="org-filter">Filter units and seats</label>
    <input id="org-filter" type="search" bind:value={filterQuery} placeholder="Search units and seats" />
  </div>

  {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
  {#if actionError && !editor}<p class="feedback error" role="alert">{actionError}</p>{/if}
  {#if refreshError}<p class="feedback error" role="alert">{refreshError}</p>{/if}

  <div>
    {#if view.kind === "loading"}
      <p role="status">Loading organization chart...</p>
    {:else if view.kind === "error"}
      <p class="feedback error" role="alert">{view.message}</p>
    {:else if units.length === 0 && seats.length === 0}
      <p>No organization units or seats are configured yet.</p>
    {:else}
      <div class="org-workspace">
        <div class="org-main">
          {#if filterQuery.trim() && stateTag === "no-filter-matches"}
            <NoMatches message={`No units or seats match "${filterQuery.trim()}".`} reset={() => { filterQuery = ""; }} />
          {:else if mode === "chart"}
            <OrgChartCanvas
              chart={{ ...view.chart, units: filteredUnits, seats: chartSeats }}
              runtime={view.runtime}
              {unitId}
              {selectedSeatId}
              onselectunit={selectUnit}
              onselectseat={(seat) => { selectedSeatId = seat ? seat.id : null; }}
              onopenseat={(seat) => { selectedSeatId = seat.id; }}
            />
          {:else if (unitId ? filteredSeats.length : filteredUnits.length) === 0}
            <p>No seats assigned to this unit.</p>
          {:else}
            <OrgRecordList
              scopedToUnit={Boolean(unitId)}
              units={filteredUnits}
              seats={filteredSeats}
              runtime={runtimeBySeat}
              {selectedSeatId}
              onselectunit={selectUnit}
              onselectseat={(seat) => { selectedSeatId = seat.id; }}
            />
          {/if}
        </div>

        {#if selectedSeat || scopedUnit}
        <OrgInspector
          seat={selectedSeat}
          unit={scopedUnit}
          {units}
          {seats}
          runtime={runtimeBySeat}
          saving={saving || refreshing}
          {canEdit}
          oneditseat={(seat) => { editor = { mode: "seat", seat }; }}
          oneditunit={(unit) => { editor = { mode: "unit", unit }; }}
          ondelete={(kind, id) => void removeRecord(kind, id)}
        />
        {/if}
      </div>
    {/if}
  </div>
</section>

{#if editor}
  <OrgEditorDrawer
    mode={editor.mode}
    unit={editor.mode === "unit" ? editor.unit : null}
    seat={editor.mode === "seat" ? editor.seat : null}
    {units}
    {seats}
    busy={saving || refreshing}
    canEditTarget={role === "owner"}
    error={actionError || refreshError}
    {editConflict}
    onreload={reloadEdit}
    onsubmit={(payload) => void submitEdit(payload)}
    onclose={() => { editor = null; actionError = ""; editConflict = null; }}
  />
{/if}
