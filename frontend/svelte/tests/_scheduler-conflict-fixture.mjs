// Shared fixture for the cadence-conflict browser suite: a scripted workflow route whose graph
// revision can be moved by "another editor" between open and save.
export const date = "2026-12-07T01:00:00.000Z";
export const owner = { authenticated: true, deviceId: "conflict-owner", deviceLabel: "Owner fixture", role: "owner" };
export const daily = { mode: "cron", cron: "0 8 * * *", timezone: "Asia/Jakarta", dayMatch: "or" };
export const later = { mode: "cron", cron: "0 9 * * *", timezone: "Asia/Jakarta", dayMatch: "or" };

export function schedule(revision, config = daily) {
  return {
    version: 2, id: "sched", name: "Morning review", description: "", status: "active", inputs: {},
    nodes: [
      { id: "when", name: "Scheduled time", type: "schedule", position: { x: 0, y: 0 }, config },
      { id: "then", name: "Run workflow", type: "subflow", position: { x: 240, y: 0 }, config: { workflowId: "check", manualEntry: true } },
    ],
    edges: [{ id: "e", source: "when", target: "then" }], metadata: {}, createdAt: date, updatedAt: date, revision,
  };
}

/** Scenarios: "unrelated" (revision moved, cadence same), "changed" (cadence changed), "double" (race keeps winning), "deleted", "unavailable" (reload cannot read). */
export async function installFixture(context, scenario) {
  const state = { graph: schedule("r1"), posts: [], gets: 0, down: false };
  await context.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), query = url.searchParams;
    const respond = json => route.fulfill({ json });
    if (url.pathname === "/api/auth/me") return respond(owner);
    if (url.pathname === "/api/v1/sys/stats") return respond({ cpu: { pct: 12, cores: 4 },
      mem: { used: 1024 ** 3, total: 4 * 1024 ** 3 }, disk: { used: 2 * 1024 ** 3, total: 8 * 1024 ** 3 }, uptime: 100 });
    if (url.pathname === "/api/v1/organization") return respond({ chart: { seats: [] } });
    if (url.pathname === "/api/v1/workflows") {
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        if (body.action !== "schedule_update") return route.fulfill({ status: 400, json: { error: "unexpected action" } });
        state.posts.push({ revision: body.expected_revision, config: body.config });
        if (scenario === "deleted") return route.fulfill({ status: 404, json: { error: "schedule node not found" } });
        if (scenario === "double" || body.expected_revision !== state.graph.revision) {
          // Someone always moves ahead: keep a newer revision behind every failed attempt.
          state.graph = { ...state.graph, revision: `${state.graph.revision}-moved${state.posts.length}` };
          return route.fulfill({ status: 409, json: { error: "workflow graph revision changed; refresh before editing" } });
        }
        state.graph = { ...state.graph, revision: `${state.graph.revision}-saved`,
          nodes: state.graph.nodes.map(node => node.id === body.node_id ? { ...node, config: body.config } : node) };
        return respond({ graph: state.graph });
      }
      if (query.get("schedule_next") === "1") {
        if (state.down) return route.fulfill({ status: 503, json: { error: "preview unavailable" } });
        return respond({ next: { sched: { when: "2026-12-08T01:00:00.000Z" } } });
      }
      state.gets += 1;
      if (state.down) return route.fulfill({ status: 503, json: { error: "workflows unavailable" } });
      if (scenario === "deleted" && state.gets > 1) return respond({ graphs: [] });
      return respond({ graphs: [state.graph] });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return {
    posts: () => state.posts,
    revision: () => state.graph.revision,
    // The other editor's move, applied between open and first save.
    raceGraphChange: () => { state.graph = scenario === "changed" ? schedule("r-external", later) : schedule("r-external", daily); },
    dropSchedule: () => { state.graph = { ...state.graph, nodes: state.graph.nodes.filter(node => node.id !== "when") }; },
    setDown: (down) => { state.down = down; },
  };
}

export async function openEditor(page) {
  const scheduler = page.getByRole("region", { name: "Task Scheduler" });
  await scheduler.getByRole("button", { name: "Edit cadence" }).click();
  const form = scheduler.locator("form.cadence-form");
  await form.getByLabel("Frequency").selectOption("interval");
  await form.getByLabel("Minutes between runs").fill("45");
  return { scheduler, form };
}
