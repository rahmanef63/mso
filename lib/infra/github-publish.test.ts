import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, linkSync, renameSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as descriptors from "@/lib/host/fs-descriptors";
import { retryCancelledJob } from "./github-repository";
import { runGithubOperation } from "./github-operations";
import { PROVIDER_FIELDS } from "./provider-operation-contract";

vi.mock("./connection-service", () => ({ directConnectionValues: async () => ({ apiKey: "private-fixture" }) }));
const actor = { user: "test", connection: "selected" };
const scope = { owner: "demo", repo: "workspace", expectedLogin: "editor", repoId: 42 };
const branch = "feat/example";
const base = "a".repeat(40), head = "b".repeat(40);
const pins = { ...scope, baseSha: base, sha: head };
const json = (data: unknown) => new Response(JSON.stringify(data));
const repo = { id: 42, full_name: "demo/workspace", archived: false, disabled: false,
  private: false, permissions: { push: true }, default_branch: "main" };
const ref = (name: string, sha: string) => json({ ref: "refs/heads/" + name, object: { type: "commit", sha } });
const call = (op: string, args: Record<string, unknown>) => runGithubOperation("github." + op, args, actor);
const pr = { number: 9, title: "Example", draft: true, state: "open", node_id: "example",
  html_url: "https://github.com/demo/workspace/pull/9", base: { ref: "main", sha: base, repo },
  head: { ref: branch, sha: head, repo }, mergeable: true, mergeable_state: "clean" };
type Options = { login?: string; repository?: unknown; pull?: unknown; conclusion?: string; readySha?: string };
function mockApi(opt: Options = {}) {
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://api.github.com");
    expect(init.redirect).toBe("error");
    if (init.method !== "GET") writes.push(url.pathname);
    const p = url.pathname.replace("/repos/demo/workspace", "");
    if (p === "/user") return json({ login: opt.login ?? "editor" });
    if (p === "") return json(opt.repository ?? repo);
    if (p === "/git/commits/" + base) return json({ sha: base, tree: { sha: head }, parents: [], message: "private" });
    if (p === "/git/ref/heads/main") return ref("main", base);
    if (p === "/git/ref/heads/" + branch) return ref(branch, head);
    if (p === "/pulls" || p === "/pulls/9") return json(opt.pull ?? pr);
    if (p.endsWith("/status")) return json({ sha: head, total_count: 0, state: "pending", statuses: [] });
    if (p.endsWith("/check-runs")) return json({ total_count: 2, check_runs: ["success", opt.conclusion ?? "success"]
      .map(conclusion => ({ name: "test", status: "completed", conclusion })) });
    if (p === "/graphql") return json({ data: { markPullRequestReadyForReview: { pullRequest:
      { number: 9, isDraft: false, headRefOid: opt.readySha ?? head } } } });
    if (p === "/pulls/9/merge") {
      expect(JSON.parse(String(init.body))).toEqual({ sha: head, merge_method: "merge" });
      return json({ merged: true, sha: "c".repeat(40) });
    }
    throw Error("unexpected route");
  });
  return writes;
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("exposes only metadata fields in the common operation allowlist", async () => {
  expect(PROVIDER_FIELDS["github.branch.push"]).toEqual(["owner", "repo", "expectedLogin", "repoId", "baseSha", "sha", "branch", "bundlePath", "bundleSha256"]);
  mockApi();
  await expect(call("repo.access", scope)).resolves.toEqual({ login: "editor", name: "demo/workspace", repoId: 42,
    private: false, defaultBranch: "main", baseSha: base, push: true, treeSha: head, parents: [] });
});
it("fails closed on account, repo, branch, permission and revision mismatches", async () => {
  for (const [opts, args, code] of [
    [{ login: "other" }, {}, "github_login_mismatch"],
    [{ repository: { ...repo, id: 1 } }, {}, "github_repository_mismatch"],
    [{ repository: { ...repo, permissions: {} } }, {}, "github_write_not_verified"],
    [{ repository: { ...repo, archived: true } }, {}, "github_write_not_verified"],
    [{}, { branch: "main" }, "invalid_github_branch_or_sha"],
    [{}, { branch: "feat/../test" }, "invalid_github_branch_or_sha"],
    [{}, { baseSha: head }, "github_base_sha_changed"],
  ] as const) {
    const writes = mockApi(opts);
    await expect(call("branch.push", { ...pins, branch, ...args })).rejects.toMatchObject({ code });
    expect(writes).toEqual([]);
  }
});
it("pins both refs, creates only a draft and checks the readiness receipt", async () => {
  const writes = mockApi();
  const args = { ...pins, head: branch, base: "main", title: "Example", draft: true };
  await expect(call("pr.create", { ...args, draft: false })).rejects.toMatchObject({ code: "github_draft_required" });
  await expect(call("pr.create", { ...args, sha: base })).rejects.toMatchObject({ code: "github_head_sha_changed" });
  await expect(call("pr.create", args)).resolves.toMatchObject({ number: 9, draft: true, sha: head });
  await expect(call("pr.ready", { ...pins, number: 9 })).resolves.toEqual({ number: 9, draft: false, sha: head });
  expect(writes).toEqual(["/repos/demo/workspace/pulls", "/graphql"]);
  mockApi({ readySha: base });
  await expect(call("pr.ready", { ...pins, number: 9 })).rejects.toMatchObject({ code: "github_ready_unconfirmed" });
});
it("guards against fork heads and skipped or cancelled evidence, then merges the exact reviewed head", async () => {
  const args = { ...pins, number: 9 };
  for (const conclusion of ["skipped", "neutral", "cancelled", "failure"]) {
    const writes = mockApi({ conclusion, pull: { ...pr, draft: false } });
    await expect(call("pr.merge", args)).rejects.toMatchObject({ code: "github_checks_not_green" });
    expect(writes).toEqual([]);
  }
  mockApi({ pull: { ...pr, head: { ...pr.head, repo: { id: 43 } } } });
  await expect(call("pr.ready", args)).rejects.toMatchObject({ code: "github_pull_request_mismatch" });
  mockApi({ pull: { ...pr, draft: false } });
  await expect(call("pr.merge", args)).resolves.toMatchObject({ number: 9, merged: true });
});

it("previews and retries only the current cancelled CI job on the pinned PR", async () => {
  const args = { ...pins, number: 9, runId: 1, jobId: 2 };
  const run = { id: 1, head_sha: head, status: "completed", head_branch: branch, path: ".github/workflows/ci.yml",
    repository: repo, head_repository: repo, event: "pull_request", run_attempt: 3 };
  const job = { id: 2, head_sha: head, status: "completed", conclusion: "cancelled", run_id: 1, run_attempt: 3 };
  const get = async (path: string) => path === "/actions/jobs/2" ? job : path === "/actions/runs/1" ? run : pr;
  const post = vi.fn(async () => ({}));
  const retry = (changes = {}) => retryCancelledJob({ ...args, ...changes }, "main", get, post);
  await expect(retry()).resolves.toMatchObject({ attempt: 3, requested: false });
  await expect(retry({ apply: true, attempt: 2 })).rejects.toMatchObject({ code: "github_job_attempt_changed" });
  await expect(retry({ apply: true, attempt: 3 })).resolves.toMatchObject({ requested: true });
  expect(post).toHaveBeenCalledWith("/actions/jobs/2/rerun");
  job.conclusion = "success";
  await expect(retry({ apply: true, attempt: 3 })).rejects.toMatchObject({ code: "github_cancelled_job_required" });
  run.event = "workflow_dispatch";
  await expect(retry({ apply: true, attempt: 3 })).rejects.toMatchObject({ code: "github_job_mismatch" });
  expect(post).toHaveBeenCalledTimes(1);
});

describe("create-only Git transport", () => {
  let partial: boolean, wrongRef: boolean;
  let root: string, bundlePath: string, bundleSha256: string, baseSha: string, sha: string, posts: number;
  function git(...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
  const args = () => ({ ...scope, branch, bundlePath, bundleSha256, baseSha, sha });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "github-test-"));
    vi.stubEnv("OS_FS_READ_ROOTS", root);
    git("init", "-q", "-b", "main", ".");
    git("config", "user.name", "Fixture"); git("config", "user.email", "test@example.invalid");
    git("config", "commit.gpgSign", "false");
    git("commit", "-q", "--allow-empty", "-m", "base");
    baseSha = git("rev-parse", "HEAD");
    git("clone", "-q", "--bare", ".", "remote.git");
    git("switch", "-q", "-c", branch);
    writeFileSync(join(root, "example"), "example\n"); git("add", "example"); git("commit", "-qm", "change");
    sha = git("rev-parse", "HEAD");
    bundlePath = join(root, "review.bundle");
    git("bundle", "create", "--version=2", bundlePath, branch, "^main");
    bundleSha256 = createHash("sha256").update(readFileSync(bundlePath)).digest("hex");
    posts = 0; partial = false; wrongRef = false;
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.pathname === "/user") return json({ login: "editor" });
      if (url.pathname === "/repos/demo/workspace") return json(repo);
      if (url.pathname.endsWith("/heads/main")) return ref("main", baseSha);
      if (url.pathname.endsWith("/heads/" + branch)) return ref(branch, wrongRef ? baseSha : git("--git-dir=remote.git", "rev-parse", branch));
      const writing = init.method === "POST";
      expect(input).toBe("https://github.com/demo/workspace.git/" + (writing ? "git-receive-pack" : "info/refs?service=git-receive-pack"));
      expect(new Headers(init.headers).get("authorization")).toBe("Basic " + Buffer.from("x-access-token:private-fixture").toString("base64"));
      expect(init.redirect).toBe("error");
      const body = writing ? Buffer.from(init.body as Uint8Array) : undefined;
      if (writing) {
        posts++;
        expect(body?.includes("private-fixture")).toBe(false);
        expect(body?.subarray(4, 44).toString()).toBe("0".repeat(40));
      }
      const output = execFileSync("git", ["receive-pack", "--stateless-rpc", ...(!writing ? ["--advertise-refs"] : []), "remote.git"], { cwd: root, input: body });
      const content = writing && partial ? "0000" : (writing ? "" : "001f# service=git-receive-pack\n0000") + output.toString();
      return new Response(content, { headers: { "content-type": "application/x-git-receive-pack-" + (writing ? "result" : "advertisement") } });
    });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it("pushes the exact reviewed Git objects once and never replaces a different tip", async () => {
    await expect(call("branch.push", args())).resolves.toEqual({ branch, sha, baseSha, created: true, verified: true });
    expect(git("--git-dir=remote.git", "rev-parse", branch)).toBe(sha);
    await expect(call("branch.push", args())).resolves.toMatchObject({ created: false, verified: true });
    git("--git-dir=remote.git", "update-ref", "refs/heads/" + branch, baseSha);
    await expect(call("branch.push", args())).rejects.toMatchObject({ code: "github_branch_exists" });
    expect(posts).toBe(1);
  });
  it("requires an exact read-back even if a server omits the status lines", async () => {
    partial = true; wrongRef = true;
    await expect(call("branch.push", args())).rejects.toMatchObject({ code: "github_push_unconfirmed" });
    wrongRef = false;
    await expect(call("branch.push", args())).resolves.toMatchObject({ created: false, verified: true });
    expect(posts).toBe(1);
  });
  it("distinguishes a verified ref from a confirmed creation", async () => {
    partial = true;
    await expect(call("branch.push", args())).resolves.toMatchObject({ created: null, verified: true });
  });
  it("rejects a replaced name even if both files contain the reviewed bytes", async () => {
    const read = descriptors.readBoundedBytes;
    vi.spyOn(descriptors, "readBoundedBytes").mockImplementationOnce(async (handle, limit) => {
      const bytes = await read(handle, limit);
      renameSync(bundlePath, bundlePath + ".old");
      writeFileSync(bundlePath, bytes);
      return bytes;
    });
    await expect(call("branch.push", args())).rejects.toMatchObject({ code: "github_bundle_changed" });
    expect(posts).toBe(0);
  });
  it("rejects symlinks and paths outside the readable root", async () => {
    const alias = join(root, "alias.bundle");
    symlinkSync(bundlePath, alias);
    await expect(call("branch.push", { ...args(), bundlePath: alias })).rejects.toMatchObject({ code: "github_bundle_unavailable" });
    vi.stubEnv("OS_FS_READ_ROOTS", join(root, "remote.git"));
    await expect(call("branch.push", args())).rejects.toMatchObject({ code: "github_bundle_unavailable" });
    expect(posts).toBe(0);
  });
  it("rejects mismatched bytes, ref, tip and hard links before upload", async () => {
    await expect(call("branch.push", { ...args(), bundleSha256: "f".repeat(64) })).rejects.toMatchObject({ code: "github_bundle_digest_mismatch" });
    for (const change of [{ branch: "feat/other" }, { sha: head }])
      await expect(call("branch.push", { ...args(), ...change })).rejects.toMatchObject({ code: "github_bundle_invalid" });
    linkSync(bundlePath, bundlePath + ".link");
    await expect(call("branch.push", args())).rejects.toMatchObject({ code: "github_bundle_unavailable" });
    expect(posts).toBe(0);
  });
});
