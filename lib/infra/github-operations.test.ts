import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { directConnectionValues } = vi.hoisted(() => ({ directConnectionValues: vi.fn(async (): Promise<Record<string, string>> => ({ apiKey: "private-token" })) }));
vi.mock("./connection-service", () => ({ directConnectionValues }));
import { runGithubOperation } from "./github-operations";

afterEach(() => vi.unstubAllGlobals());
const sha = "b".repeat(40);
const selection = { user: "alice", connection: "work" };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("GitHub operations", () => {
  beforeEach(() => { vi.restoreAllMocks(); directConnectionValues.mockClear(); });
  it("requires an explicitly selected identity", async () => {
    await expect(runGithubOperation("github.issue.create", { owner: "o", repo: "r", title: "t" }, {})).rejects.toMatchObject({ code: "explicit_github_identity_required" });
    expect(directConnectionValues).not.toHaveBeenCalled();
  });
  it("uses the selected stored PAT and returns issue metadata only", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => { expect(new Headers(init?.headers).get("authorization")).toBe("Bearer private-token"); expect(init?.redirect).toBe("error"); expect(init?.signal).toBeDefined(); return response({ number: 9, html_url: "https://github.com/o/r/issues/9", title: "Created", body: "not returned", user: { login: "alice" } }); });
    vi.stubGlobal("fetch", fetch);
    await expect(runGithubOperation("github.issue.create", { owner: "o", repo: "r", title: "Created", body: "details" }, selection)).resolves.toEqual({ number: 9, url: "https://github.com/o/r/issues/9", state: undefined, title: "Created" });
    expect(directConnectionValues).toHaveBeenCalledWith("github", selection);
  });
  it("refuses a merge with a stale head SHA", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ head: { sha: "new-sha" } })));
    await expect(runGithubOperation("github.pr.merge", { owner: "o", repo: "r", number: 3, sha: "old-sha" }, selection)).rejects.toMatchObject({ code: "github_head_sha_changed" });
  });
  it("blocks merge when checks are pending, including Vercel checks", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(new Request(input).url);
      if (url.pathname.endsWith("/pulls/3")) return response({ head: { sha }, state: "open", mergeable: true });
      if (url.pathname.endsWith("/status")) return response({ sha, state: "success", total_count: 1, statuses: [{ context: "Vercel", state: "pending" }] });
      if (url.pathname.endsWith("/check-runs")) return response({ total_count: 0, check_runs: [] });
      throw new Error("merge must not be called");
    }));
    await expect(runGithubOperation("github.pr.merge", { owner: "o", repo: "r", number: 3, sha }, selection)).rejects.toMatchObject({ code: "github_checks_not_green" });
  });
  it("uses the freshly fetched SHA when omitted and verifies merge success", async () => {
    const urls: string[] = []; let mergeBody = "";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(new Request(input).url); urls.push(url.href);
      if (url.pathname.endsWith("/pulls/3")) return response({ head: { sha }, state: "open", mergeable: true });
      if (url.pathname.endsWith("/status")) return response({ sha, state: "success", total_count: 1, statuses: [{ context: "Vercel", state: "success" }] });
      if (url.pathname.endsWith("/check-runs")) return response({ total_count: 1, check_runs: [{ name: "CI", status: "completed", conclusion: "success", app: { name: "Actions" } }] });
      if (url.pathname.endsWith("/merge")) { mergeBody = String(init?.body); return response({ merged: true, message: "Pull Request successfully merged", sha: "e".repeat(40) }); }
      throw new Error("unexpected endpoint");
    }));
    await expect(runGithubOperation("github.pr.merge", { owner: "org", repo: "repo", number: 3 }, selection)).resolves.toMatchObject({ merged: true, number: 3 });
    expect(urls).toHaveLength(4);
    expect(JSON.parse(mergeBody)).toMatchObject({ sha });
  });
  it("fails closed on incomplete check pagination and does not attempt merge", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(new Request(input).url);
      if (url.pathname.endsWith("/pulls/3")) return response({ head: { sha }, state: "open", mergeable: true });
      if (url.pathname.endsWith("/status")) return response({ sha, state: "success", total_count: 0, statuses: [] });
      return response({ total_count: 101, check_runs: [] });
    });
    vi.stubGlobal("fetch", fetch);
    await expect(runGithubOperation("github.pr.merge", { owner: "org", repo: "repo", number: 3 }, selection)).rejects.toMatchObject({ code: "github_checks_incomplete" });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("rejects dot segments, oversized bodies and mismatched pinned owners before API calls", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(runGithubOperation("github.commit.status", { owner: "..", repo: "repo", ref: "main" }, selection)).rejects.toMatchObject({ code: "invalid_owner" });
    await expect(runGithubOperation("github.commit.status", { owner: "org", repo: "repo", ref: "feature/../main" }, selection)).rejects.toMatchObject({ code: "invalid_ref" });
    await expect(runGithubOperation("github.issue.create", { owner: "org", repo: "repo", title: "x", body: "x".repeat(65537) }, selection)).rejects.toMatchObject({ code: "invalid_body" });
    directConnectionValues.mockResolvedValueOnce({ apiKey: "private-token", owner: "fixed-org" });
    await expect(runGithubOperation("github.commit.status", { owner: "other", repo: "repo", ref: "main" }, selection)).rejects.toMatchObject({ code: "github_owner_mismatch" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("supports Actions-only repositories while keeping duplicate check failures visible", async () => {
  let failed = false;
  const head = "a".repeat(40);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/status")) return response({ state: "pending", sha: head, statuses: [], total_count: 0 });
    expect(url.pathname).toBe("/repos/org/example.app_tools/commits/" + head + "/check-runs");
    const success = { name: "test", status: "completed", conclusion: "success", app: { name: "Actions" } };
    const check_runs = failed ? [{ ...success, conclusion: "failure" }, success] : [success];
    return response({ total_count: check_runs.length, check_runs });
  }));
  const args = { owner: "org", repo: "example.app_tools", ref: "feature/qa" };
  await expect(runGithubOperation("github.commit.status", args, selection)).resolves.toMatchObject({ state: "success" });
  failed = true;
  await expect(runGithubOperation("github.commit.status", args, selection)).resolves.toMatchObject({ state: "failure", total: 2 });
});

it("does not approve an indeterminate merge or an incomplete commit receipt", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/pulls/3")) return response({ head: { sha }, state: "open", mergeable: null });
    return response({ state: "success", total_count: 0, statuses: [] });
  });
  vi.stubGlobal("fetch", fetcher);
  const repo = { owner: "o", repo: "r" };
  await expect(runGithubOperation("github.pr.merge", { ...repo, number: 3 }, selection))
    .rejects.toMatchObject({ code: "github_pull_request_blocked" });
  await expect(runGithubOperation("github.commit.status", { ...repo, ref: "main" }, selection))
    .rejects.toMatchObject({ code: "github_checks_incomplete" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("refuses credential-bearing content and suppresses provider reflections", async () => {
  const fetcher = vi.fn(async () => response({
    title: "Unexpected private-token", number: 1, html_url: "https://github.com/o/r/issues/1",
  }));
  vi.stubGlobal("fetch", fetcher);
  const args = { owner: "o", repo: "r", title: "Details" };
  await expect(runGithubOperation("github.issue.create", { ...args, body: "private-token" }, selection))
    .rejects.toMatchObject({ code: "secret_input_forbidden" });
  expect(fetcher).not.toHaveBeenCalled();
  await expect(runGithubOperation("github.issue.create", args, selection)).resolves.toMatchObject({ title: "[REDACTED]" });
});
