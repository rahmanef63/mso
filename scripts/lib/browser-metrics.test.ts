import { afterEach, describe, expect, it, vi } from "vitest";
import { newPerfContext, readPerfMetrics } from "./browser-metrics.mjs";
import { readMarks } from "./hydration-marks.mjs";

afterEach(() => { vi.unstubAllGlobals(); });

describe("Svelte shell measurements", () => {
  const origin = "http://127.0.0.1:4500";
  function load(resources: { name: string; decodedBodySize: number; responseEnd: number }[]) {
    vi.stubGlobal("location", { origin });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    vi.stubGlobal("window", { __marks: { lastJsDone: null } });
    vi.stubGlobal("performance", { getEntriesByType: (type: string) => type === "resource" ? resources : [] });
  }

  it("counts same-origin Svelte responses once, including imports with a query string", () => {
    const entry = origin + "/_app/immutable/entry/start.Dcv0TaXF.js";
    load([
      { name: entry, decodedBodySize: 0, responseEnd: 1 },
      { name: entry, decodedBodySize: 522, responseEnd: 25 },
      { name: origin + "/_app/immutable/nodes/0.BRDneYm2.js?v=2", decodedBodySize: 504, responseEnd: 37.8 },
      { name: origin + "/_app/immutable/chunks/DUTjbZNf.js", decodedBodySize: 1732, responseEnd: 27 },
      { name: origin + "/_app/immutable/assets/icons.css?v=.js", decodedBodySize: 44, responseEnd: 75 },
      { name: origin + "/_app/immutable/no.js.map", decodedBodySize: 44, responseEnd: 75 },
      { name: origin + "/other.js?path=/_app/immutable/foo.js", decodedBodySize: 44, responseEnd: 75 },
      { name: "https://example.org/_app/immutable/a.js", decodedBodySize: 44, responseEnd: 75 },
    ]);
    const expected = { firstLoadJsFiles: 3, firstLoadJsBytes: 2758 };
    expect(readPerfMetrics()).toMatchObject(expected);
    expect(readMarks()).toMatchObject({ ...expected, lastJsDone: 38 });
  });

  it("keeps absent resource timings distinct from a completed download", () => {
    load([]);
    expect(readPerfMetrics()).toMatchObject({ firstLoadJsFiles: 0, firstLoadJsBytes: 0 });
    expect(readMarks()).toMatchObject({ firstLoadJsFiles: 0, firstLoadJsBytes: 0, lastJsDone: null });
  });

  it("never tries a fixture login against a supplied base", async () => {
    const context = { request: { post: vi.fn() } };
    const browser = { newContext: async () => context };
    expect(await newPerfContext(browser, undefined, {})).toBe(context);
    expect(context.request.post).not.toHaveBeenCalled();
  });

  it("logs in once per synthetic fixture while creating a fresh context for every sample", async () => {
    const post = vi.fn(async () => ({ ok: () => true }));
    const newContext = vi.fn(async () => ({
      request: { post }, storageState: async () => ({}), addInitScript: vi.fn(),
    }));
    const fixture = { base: origin };
    const first = await newPerfContext({ newContext }, fixture, {});
    const second = await newPerfContext({ newContext }, fixture, {});
    expect(first).not.toBe(second);
    expect(post).toHaveBeenCalledOnce();
    expect(newContext).toHaveBeenLastCalledWith({ storageState: {} });
    await newPerfContext({ newContext }, { base: origin }, {});
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("stops on failed fixture login before measuring a signed-out page", async () => {
    const post = vi.fn(async () => ({ ok: () => false, status: () => 403 }));
    const context = { request: { post }, close: vi.fn() };
    const browser = { newContext: async () => context };
    await expect(newPerfContext(browser, { base: origin }, {})).rejects.toThrow("fixture login failed (403)");
    expect(post).toHaveBeenCalledWith(origin + "/api/auth/login", expect.objectContaining({ maxRedirects: 0 }));
    expect(context.close).toHaveBeenCalledOnce();
  });
});
