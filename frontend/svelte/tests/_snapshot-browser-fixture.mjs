const digest = "a".repeat(64);
export const sourceName = "source-" + "a".repeat(56), destinationName = "destination-" + "b".repeat(51);
const archive = { id: "source-snapshot", connection: "source", deploymentName: sourceName, bytes: 100, sha256: digest, createdAt: "2026-12-01T00:00:00Z",
  inventory: { tables: [{ name: "users", rows: 2, idsSha256: digest, contentSha256: digest }], rows: 2, files: 1, filesSha256: digest } };
const catalog = { catalog: [{ id: "convex", title: "Convex", description: "Cloud and self-hosted deployments", sources: [{ id: "direct", label: "MSO direct", methods: [
  { id: "team", label: "Cloud team token", scope: "account", fields: [{ key: "teamToken", label: "Team token", secret: true, required: true, description: "Private setup" }] },
] }] }] };

export async function snapshotFixture(context) {
  const state = { archives: [], jobs: [], commits: 0, listFailure: true, occupied: false, disconnect: true, status: "completed", role: "owner", writes: [] };
  await context.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    const send = (value, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
    if (url.pathname === "/api/auth/me") return send({ authenticated: true, deviceId: "fixture-device-1234", deviceLabel: "Snapshot fixture", role: state.role });
    if (url.pathname === "/api/v1/sys/stats") return send({ cpu: { pct: 12, cores: 4 }, mem: { used: 1024 ** 3, total: 4 * 1024 ** 3 }, disk: { used: 1024 ** 3, total: 8 * 1024 ** 3 }, uptime: 100 });
    if (url.pathname !== "/api/v1/integrations") return send({});
    if (url.searchParams.get("view") === "catalog") return send(catalog);
    if (request.method() === "GET") {
      const user = url.searchParams.get("user") ?? "alice";
      return send({ version: 2, user, resolution: "explicit", users: ["alice", "bob"].map(id => ({ id, label: id, isDefault: id === "alice", connectionCount: 2 })),
        connections: ["source", "destination"].map(id => ({ user, id, label: "Long reviewed management connection for the " + id + " deployment", provider: "convex", source: "direct", authMethod: "team", scope: "account", isDefault: false, missing: [], state: "verified" })) });
    }
    const body = request.postDataJSON(); state.writes.push(body);
    if (state.role !== "owner") return send({ error: "owner_required" }, 403);
    if (body.user === "bob") return send({ identity: {}, result: { snapshots: [], imports: [] } });
    let result;
    switch (body.operation) {
      case "convex.snapshot.list":
        if (state.listFailure) { state.listFailure = false; return send({ error: "temporarily_unavailable" }, 503); }
        result = { snapshots: state.archives, imports: state.jobs }; break;
      case "convex.snapshot.export": state.archives = [archive]; result = { ...archive, providerImportId: "never-render-fixture" }; break;
      case "convex.snapshot.prepare":
        if (state.occupied) return send({ error: "snapshot_destination_not_empty" }, 409);
        result = { id: "import-fixture", connection: body.connection, deploymentName: body.arguments.deploymentName, snapshotId: body.arguments.snapshotId,
          destinationBackupId: "protected-backup", phase: "waiting_for_confirmation", createdAt: archive.createdAt };
        state.jobs = [result];
        state.archives = [{ ...archive, id: "destination-backup", connection: body.connection, deploymentName: body.arguments.deploymentName,
          inventory: { tables: [], rows: 0, files: 0, filesSha256: digest } }, archive]; break;
      case "convex.snapshot.commit":
        state.commits++;
        state.jobs[0] = { ...state.jobs[0], phase: state.disconnect ? "unknown" : "in_progress" };
        if (state.disconnect) return route.abort("failed");
        result = state.jobs[0]; break;
      case "convex.snapshot.status": state.jobs[0] = { ...state.jobs[0], phase: state.status }; result = state.jobs[0]; break;
      case "convex.snapshot.verify": state.jobs[0] = { ...state.jobs[0], verified: true, mismatchedTables: [] }; result = state.jobs[0]; break;
      default: return send({ error: "unsupported_fixture_operation" }, 400);
    }
    return send({ identity: { user: body.user, id: body.connection }, result });
  });
  return state;
}
