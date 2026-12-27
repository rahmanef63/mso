import { beforeEach, expect, it, vi } from "vitest";
import { beginListing, connection, finishListing } from "@/lib/config/alfa-access";
import type { OsConfig } from "@/lib/config/store-types";
import { POST } from "./route";

type Stream = typeof import("@/lib/ai/selected-model-stream").streamPreparedSelectedModel;
const mocks = vi.hoisted(() => ({
  demo: false,
  session: vi.fn(async () => ({ role: "owner", session: { device_id: "fixture" } })),
  prepare: vi.fn(async () => ({ provider: "openai", model: "gpt-4o" })),
  recall: vi.fn(async (): Promise<never[]> => []),
  stream: vi.fn<Stream>(),
}));
let cfg: OsConfig;
let revision: string;

vi.mock("@/lib/demo", () => ({ get IS_DEMO() { return mocks.demo; } }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: mocks.session }));
vi.mock("@/lib/host/rate-limit", () => ({ rateLimited: () => false }));
vi.mock("@/lib/config/store", () => ({
  DEFAULT_PROVIDER: "openai",
  ownerConnection: async (config: OsConfig, id: string) => connection(config, id),
  readConfig: async () => cfg,
}));
vi.mock("@/lib/agent/legacy-owner-memory", () => ({ recall: mocks.recall }));
vi.mock("@/lib/ai/selected-model-stream", () => ({
  SelectedModelConfigError: class extends Error {},
  prepareSelectedModel: mocks.prepare,
  streamPreparedSelectedModel: mocks.stream,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.demo = false;
  cfg = { provider: "openai", model: "gpt-4o", keys: { openai: "fixture-a" } };
  const account = connection(cfg, "openai");
  revision = account.revision;
  expect(finishListing(account, beginListing(account), ["gpt-4o"])).toBe(true);
});

const post = (selection: Record<string, unknown> = {}, signal?: AbortSignal) =>
  POST(new Request("http://localhost/api/assistant", {
    method: "POST", signal,
    body: JSON.stringify({ messages: [{ role: "user", text: "synthetic" }], ...selection }),
  }));

it("emits only the offline demo frames before reading owner state", async () => {
  mocks.demo = true;
  const response = await post();
  expect(response.headers.get("cache-control")).toBe("no-store");
  const events = (await response.text()).trimEnd().split("\n\n");
  expect(events.slice(0, 4)).toEqual(Array(4).fill(expect.stringMatching(/^event: delta\ndata: "/)));
  expect(events.slice(4)).toEqual(['event: done\ndata: {"stopReason":"demo"}']);
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.stream).not.toHaveBeenCalled();
});

it("keeps the verified default and the exact SSE framing on implicit selection", async () => {
  mocks.stream.mockImplementationOnce(async ({ emit }) => {
    emit("delta", "one\ntwo");
    emit("done", { stopReason: "end_turn" });
  });
  const response = await post();
  expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
  expect(response.headers.get("x-accel-buffering")).toBe("no");
  expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
  expect(await response.text()).toBe('event: delta\ndata: "one\\ntwo"\n\nevent: done\ndata: {"stopReason":"end_turn"}\n\n');
  expect(mocks.prepare).toHaveBeenCalledWith(
    { provider: "openai", model: "gpt-4o" }, expect.objectContaining({ revision }),
  );
});

it("rejects a stale explicit selection without falling through to the default", async () => {
  cfg = { ...cfg, keys: { openai: "fixture-b" } };
  const response = await post({ model: "openai/gpt-4o", modelRevision: revision });
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "model_disabled" });
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.recall).not.toHaveBeenCalled();
  expect(mocks.stream).not.toHaveBeenCalled();
});

it("checks revocation after owner recall and before streaming", async () => {
  mocks.recall.mockImplementationOnce(async () => {
    cfg = { ...cfg, disabledAlfaModels: ["openai/gpt-4o"] };
    return [];
  });
  const response = await post({ model: "openai/gpt-4o", modelRevision: revision });
  expect(response.status).toBe(403);
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
  expect(mocks.stream).not.toHaveBeenCalled();
});

it.each(["request", "reader"])("stops upstream on %s cancellation without a late frame", async source => {
  mocks.stream.mockImplementationOnce(async ({ signal, emit }) => {
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    emit("delta", "late");
    throw new Error("cancelled");
  });
  const caller = new AbortController();
  const response = await post({}, caller.signal);
  const reader = response.body!.getReader();
  if (source === "request") caller.abort();
  else await reader.cancel();
  expect(mocks.stream.mock.calls[0][0].signal.aborted).toBe(true);
  expect((await reader.read()).done).toBe(true);
});
