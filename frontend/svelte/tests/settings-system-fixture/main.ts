import { mount } from "svelte";
import App from "./App.svelte";

// Synthetic host: cleanup, federation and update-automation endpoints only. The
// channel lives in this module, so a remount reads the same value the POST wrote.
let auto = false;
let channel: "stable" | "main" = "stable";

const globalCalls = globalThis as unknown as { __msoCalls?: { method: string; url: string }[] };
globalCalls.__msoCalls = [];

function automationView() {
  return {
    prefs: { auto, channel },
    timer: { installed: false, enabled: false, active: false, nextRun: null },
    active: false,
    last: {},
    drift: null,
    supported: true,
    reason: null,
  };
}

globalThis.fetch = async (input, init) => {
  const url = String(input);
  const method = String(init?.method ?? "GET").toUpperCase();
  globalCalls.__msoCalls!.push({ method, url });
  if (url === "/api/v1/sys/cleanup") return Response.json({ items: [], preview: { id: "fixture-preview" } });
  if (url === "/api/v1/federation/status") return Response.json({ running: false, connected: false });
  if (url === "/api/v1/sys/update/automation") {
    if (method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { updates?: { auto?: boolean; channel?: "stable" | "main" } };
      if (typeof body.updates?.auto === "boolean") auto = body.updates.auto;
      if (body.updates?.channel === "stable" || body.updates?.channel === "main") channel = body.updates.channel;
    }
    return Response.json(automationView());
  }
  return Response.json({ error: "synthetic fixture: unexpected endpoint" }, { status: 404 });
};

mount(App, { target: document.getElementById("app")! });
