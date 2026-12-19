import { mount } from "svelte";
import App from "./App.svelte";

// Synthetic host status. Every fetch is answered here, so the card never reaches
// a real service and no updater action can run.
const BASE = {
  supported: true,
  reason: null,
  current: "111111111111",
  currentSubject: "checkout head",
  latest: "222222222222",
  buildSha: "111111111111",
  pendingBuild: false,
  rustPending: false,
  ahead: 0,
  behind: 0,
  commits: [],
  dirty: false,
  running: false,
  remoteChecked: true,
  log: "",
  channel: "stable",
  target: "origin/main",
};

const STATUSES: Record<string, typeof BASE> = {
  stale: { ...BASE, behind: 3, remoteChecked: false },
  verified: { ...BASE, behind: 3, remoteChecked: true },
  pending: { ...BASE, behind: 0, pendingBuild: true, remoteChecked: true },
  pendingStale: { ...BASE, behind: 0, pendingBuild: true, remoteChecked: false },
  fresh: { ...BASE },
  staleRust: { ...BASE, rustPending: true, pendingBuild: true },
  // A build with no commit SHA baked in (dev server, archive export) must not be
  // reported as matching the checkout, even with a clean tree and no fetch.
  noBuild: { ...BASE, buildSha: "" },
  // A build that names a different commit is still a pending rebuild.
  pendingDiff: { ...BASE, buildSha: "999999999999", pendingBuild: true },
};

const scenario = new URLSearchParams(location.search).get("scenario") ?? "stale";
const roleParam = new URLSearchParams(location.search).get("role");
const role = roleParam === "viewer" || roleParam === "operator" || roleParam === "owner" ? roleParam : "owner";
const status = STATUSES[scenario] ?? STATUSES.stale;

const globalCalls = globalThis as unknown as { __msoFixtureCalls?: { method: string; url: string }[] };
globalCalls.__msoFixtureCalls = [];

globalThis.fetch = async (input, init) => {
  globalCalls.__msoFixtureCalls!.push({ method: String(init?.method ?? "GET"), url: String(input) });
  // Owner-only and error UX: an unreadable host status must render the failure,
  // not a blank panel and not an action.
  if (scenario === "error") return Response.json({ error: "synthetic host failure" }, { status: 500 });
  return Response.json(status);
};

const target = document.getElementById("app");
if (!target) throw new Error("fixture target missing");
mount(App, { target, props: { role } });
