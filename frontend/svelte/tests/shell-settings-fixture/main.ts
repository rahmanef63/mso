import { mount } from "svelte";
import App from "./App.svelte";

// Synthetic prefs API. The fake server keeps its tweaks in the fixture origin's
// localStorage so a page reload sees what the previous POST saved. No MSO
// endpoint, session or user data is involved.
const KEY = "fixture.shell-settings.prefs";
const params = new URLSearchParams(location.search);
const presetParam = params.get("preset");
const SEED = { preset: presetParam === "android" || presetParam === "ios" || presetParam === "macos" ? presetParam : "windows" };
let getFailuresLeft = params.get("failGet") === "1" ? 1 : 0;
let postFailuresLeft = params.get("failPost") === "1" ? 1 : 0;

const globalCalls = globalThis as unknown as { __msoCalls?: { method: string; url: string; body?: unknown }[] };
globalCalls.__msoCalls = [];

function readServer(): { tweaks: Record<string, unknown> } {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) as { tweaks: Record<string, unknown> } : { tweaks: { ...SEED } };
  } catch {
    return { tweaks: { ...SEED } };
  }
}

function writeServer(value: { tweaks: Record<string, unknown> }) {
  localStorage.setItem(KEY, JSON.stringify(value));
}

globalThis.fetch = async (input, init) => {
  const url = String(input);
  const method = String(init?.method ?? "GET").toUpperCase();
  const body = init?.body ? JSON.parse(String(init.body)) as { tweaks?: Record<string, unknown> } : undefined;
  globalCalls.__msoCalls!.push({ method, url, body });
  if (url === "/api/prefs" && method === "GET") {
    if (getFailuresLeft > 0) {
      getFailuresLeft -= 1;
      return Response.json({ error: "synthetic prefs outage" }, { status: 500 });
    }
    const server = readServer();
    return Response.json({ tweaks: server.tweaks, updatedAt: Date.now() });
  }
  if (url === "/api/prefs" && (method === "POST" || method === "PUT")) {
    if (postFailuresLeft > 0) {
      postFailuresLeft -= 1;
      return Response.json({ error: "synthetic prefs save failure" }, { status: 500 });
    }
    const server = readServer();
    server.tweaks = { ...server.tweaks, ...(body?.tweaks ?? {}) };
    writeServer(server);
    return Response.json({ ok: true });
  }
  return Response.json({ error: "synthetic fixture: unexpected endpoint" }, { status: 404 });
};

mount(App, { target: document.getElementById("app")!, props: { initial: readServer().tweaks } });
