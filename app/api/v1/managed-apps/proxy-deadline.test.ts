// The proxy's deadline covers the upstream's response headers, never its body.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/managed-apps/session", () => ({ managedAppSession: vi.fn(async () => ({ device_id: "test" })) }));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const ctx = (path: string[]) => ({ params: Promise.resolve({ id: "hermes", path }) });
const req = (path: string, init: RequestInit = {}) =>
  new Request(`https://hermes.mso.example.com/api/v1/managed-apps/hermes/proxy/${path}`, {
    ...init,
    headers: { "x-os-managed-app-host": "hermes" },
  });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE", "{id}.mso.example.com");
  vi.resetModules();
  fetchMock.mockReset();
});

describe("managed-app proxy deadlines", () => {
  // Resolves only through its abort signal, like a server that never answers.
  const hang = (_url: unknown, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));

  it("lets a streamed body outlive the header deadline, but still times out silent upstreams", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { proxyManagedApp: GET } = await import("@/lib/managed-apps/proxy-handler");
      fetchMock.mockResolvedValueOnce(new Response("stream", { status: 200 }));
      expect((await GET(req("events"), ctx(["events"]))).status).toBe(200);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);

      fetchMock.mockImplementationOnce(hang);
      const silent = GET(req("events"), ctx(["events"]));
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await silent).status).toBe(502);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the upstream request when the browser goes away", async () => {
    const { proxyManagedApp: GET } = await import("@/lib/managed-apps/proxy-handler");
    fetchMock.mockImplementationOnce(hang);
    const client = new AbortController();
    const pending = GET(req("events", { signal: client.signal }), ctx(["events"]));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    client.abort();
    expect((await pending).status).toBe(502);
  });
});
