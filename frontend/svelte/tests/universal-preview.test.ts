import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ApiError,
  buildAgentRevisionPrompt,
  buildPreviewArtifactUrl,
  cancelArtCraftJob,
  fetchArtCraftJob,
  fetchUniversalPreview,
  type ShellBridge,
  type UniversalPreviewPayload,
} from "../src/lib/media/universal-preview-api.ts";
import {
  formatMemoryBrief,
  formatPreviewStatus,
  paginateTableRows,
  sanitizePreviewSvg,
} from "../src/lib/media/universal-preview-sanitize.ts";

const webBridge: ShellBridge = { surface: "web", apiBaseOrigin: null };
const previewFixture: UniversalPreviewPayload = {
  cacheKey: "cache-key", cached: false, tenantId: "tenant-1", projectId: "project-1",
  sourcePath: "/work/a.psd", sourceName: "a.psd", sourceSha256: "abc123", sourceSizeBytes: 1234,
  kind: "image", engine: "pure-code", appId: null, toolVersion: "1.0.0",
  status: "ready", reason: "Rendered preview", artifacts: [], revisions: [],
  createdAt: "2026-12-17T00:00:00.000Z",
};

test("sanitizePreviewSvg strips active content while keeping safe shapes", () => {
  const raw = [
    '<svg viewBox="0 0 10 10" onload="alert(1)">',
    "<script>alert(1)</script>",
    "<foreignObject><div>html</div></foreignObject>",
    '<iframe src="javascript:alert(1)"></iframe>',
    '<a href="java&#115;cript:alert(1)" onclick="alert(1)">',
    '<rect width="10" height="10" fill="#123456"/>',
    "</a>",
    '<image href="data:text/html,<script>alert(1)</script>"/>',
    "</svg>",
  ].join("");
  const clean = sanitizePreviewSvg(raw);
  assert.ok(clean.startsWith("<svg"));
  assert.ok(clean.includes('<rect width="10" height="10" fill="#123456"/>'));
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /onclick|onload/i);
  assert.doesNotMatch(clean, /foreignObject/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.doesNotMatch(clean, /data:text\/html/i);
  assert.doesNotMatch(clean, /<iframe/i);
  assert.equal(sanitizePreviewSvg("   "), "");
});

test("paginateTableRows clamps pages and slices rows", () => {
  const rows = Array.from({ length: 7 }, (_, index) => [`r${index}`, `v${index}`]);
  assert.deepEqual(paginateTableRows(rows, 2, 3), {
    page: 2,
    totalPages: 3,
    slice: [["r3", "v3"], ["r4", "v4"], ["r5", "v5"]],
  });
  assert.equal(paginateTableRows(rows, 99, 3).page, 3);
  assert.equal(paginateTableRows(rows, -5, 3).page, 1);
  assert.equal(paginateTableRows(rows, 1.9, 3).slice.length, 3);
  assert.equal(paginateTableRows(rows, 1, 0).totalPages, 7);
  assert.deepEqual(paginateTableRows([], 4, 25), { page: 1, totalPages: 1, slice: [] });
});

test("formatPreviewStatus and formatMemoryBrief stay plain text", () => {
  assert.equal(formatPreviewStatus("ready", true), "Cached");
  assert.equal(formatPreviewStatus("ready", false), "Ready");
  assert.equal(formatPreviewStatus("queued", false), "Queued");
  assert.equal(formatPreviewStatus("running", false), "Running");
  assert.equal(formatPreviewStatus("error", false), "Error");
  assert.equal(formatPreviewStatus("unavailable", false), "Unavailable");
  assert.equal(
    formatMemoryBrief({ peakMiB: 512, limitMiB: 1024, mechanism: "systemd-cgroup-v2" }),
    "Peak memory 512 of 1024 MiB, mechanism systemd-cgroup-v2.",
  );
  assert.equal(formatMemoryBrief(), "Memory telemetry unavailable.");
  for (const text of [formatPreviewStatus("error", true), formatMemoryBrief({ peakMiB: 1 })]) {
    assert.equal(text.includes("\u2014"), false);
  }
});

test("fetchUniversalPreview sends encoded query parameters and same-origin options", async () => {
  let seenUrl = "";
  let seenInit: RequestInit | undefined;
  const fetcher: typeof fetch = async (input, init) => {
    seenUrl = String(input);
    seenInit = init;
    return Response.json(previewFixture);
  };
  const result = await fetchUniversalPreview({
    path: " /work/My Project/a.psd ",
    projectId: "project 1",
    tenantId: "tenant&1",
    generate: true,
    revision: "rev/1",
    fetcher,
    bridge: webBridge,
  });
  assert.deepEqual(result, previewFixture);
  const url = new URL(seenUrl, "https://mso.local");
  assert.equal(url.pathname, "/api/v1/artcraft/preview");
  assert.equal(url.searchParams.get("path"), "/work/My Project/a.psd");
  assert.equal(url.searchParams.get("projectId"), "project 1");
  assert.equal(url.searchParams.get("tenantId"), "tenant&1");
  assert.equal(url.searchParams.get("generate"), "1");
  assert.equal(url.searchParams.get("revision"), "rev/1");
  assert.ok(seenUrl.includes("path=%2Fwork%2FMy+Project%2Fa.psd") || seenUrl.includes("path=%2Fwork%2FMy%20Project%2Fa.psd"));
  assert.equal(seenInit?.method, "GET");
  assert.equal(seenInit?.credentials, "same-origin");
  assert.equal(seenInit?.cache, "no-store");
});

test("fetchUniversalPreview normalizes 401, 403 and 500 failures to ApiError", async () => {
  for (const status of [401, 403, 500]) {
    const fetcher: typeof fetch = async () =>
      Response.json({ error: "private upstream detail" }, { status });
    await assert.rejects(
      fetchUniversalPreview({ path: "/work/a.psd", fetcher, bridge: webBridge }),
      (error: unknown) =>
        error instanceof ApiError
        && error.status === status
        && !error.message.includes("private upstream"),
    );
  }
});

test("job lookup and cancellation use the jobs route and normalize errors", async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    if (init?.method === "DELETE") return Response.json({ cancelled: true, job: null });
    return Response.json({ id: "job_1", status: "running" });
  };
  const job = await fetchArtCraftJob("job_1", { fetcher, bridge: webBridge });
  assert.equal(job.id, "job_1");
  const cancelled = await cancelArtCraftJob("job/1", { fetcher, bridge: webBridge });
  assert.deepEqual(cancelled, { cancelled: true, job: null });
  assert.equal(calls[0].url, "/api/v1/artcraft/jobs/job_1");
  assert.equal(calls[1].url, "/api/v1/artcraft/jobs/job%2F1");
  assert.equal(calls[1].method, "DELETE");
});

test("buildPreviewArtifactUrl encodes every query value safely", () => {
  const url = buildPreviewArtifactUrl(
    { tenantId: "tenant/a b", projectId: "proj&1", key: "key=+/", file: "page 1.png" },
    webBridge,
  );
  assert.ok(url.startsWith("/api/v1/artcraft/preview/artifact?"));
  const params = new URL(url, "https://mso.local").searchParams;
  assert.equal(params.get("tenantId"), "tenant/a b");
  assert.equal(params.get("projectId"), "proj&1");
  assert.equal(params.get("key"), "key=+/");
  assert.equal(params.get("file"), "page 1.png");
  assert.equal((url.match(/key=/g) ?? []).length, 1);
  const bridged = buildPreviewArtifactUrl(
    { tenantId: "t", projectId: "p", key: "k", file: "f.png" },
    { surface: "web", apiBaseOrigin: "https://mso.example.com" },
  );
  assert.ok(bridged.startsWith("https://mso.example.com/api/v1/artcraft/preview/artifact?"));
});

test("buildAgentRevisionPrompt includes source path and revision without em-dashes", () => {
  const prompt = buildAgentRevisionPrompt({
    sourcePath: "/work/My Project/a.psd",
    appId: "gimp",
    revisionId: "rev_123",
    instruction: "Warm up the colors",
  });
  assert.match(prompt, /Source path: \/work\/My Project\/a\.psd/);
  assert.match(prompt, /ArtCraft app: gimp/);
  assert.match(prompt, /Current revision: rev_123/);
  assert.match(prompt, /Requested change: Warm up the colors/);
  assert.equal(prompt.includes("\u2014"), false);
  const pure = buildAgentRevisionPrompt({ sourcePath: "/work/a.txt", appId: null });
  assert.match(pure, /ArtCraft app: Pure code \(no ArtCraft app\)/);
  assert.doesNotMatch(pure, /Current revision:/);
});

test("sanitizePreviewSvg keeps XML entities once and still escapes a bare ampersand", () => {
  const clean = sanitizePreviewSvg('<svg><text fill="a&quot;b">R&amp;D &lt;b&gt; &#169; A & B &evil;</text></svg>');
  assert.equal(clean, '<svg><text fill="a&quot;b">R&amp;D &lt;b&gt; &#169; A &amp; B &amp;evil;</text></svg>');
});
