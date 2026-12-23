import { IntegrationError } from "./identity";
import { obj } from "./http";
import { looksLikeCredential } from "./provider-public-data";

type Json = Record<string, unknown>;
type Get = (path: string) => Promise<Json>;
const oid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{40}$/.test(v);
function fail(code: string, status = 409): never { throw new IntegrationError(code, status); }

export async function repositoryAccess(token: string, owner: string, repo: string, args: Json, login: unknown, get: Get) {
  if (typeof login !== "string" || !/^[a-z0-9][a-z0-9-]{0,38}$/i.test(login) ||
      login !== args.expectedLogin || login.includes(token)) fail("github_login_mismatch", 403);
  const row = await get("");
  const name = owner + "/" + repo;
  if (row.full_name !== name || !Number.isSafeInteger(row.id) || Number(row.id) < 1 ||
      (args.repoId !== undefined && args.repoId !== row.id)) fail("github_repository_mismatch", 403);
  const defaultBranch = row.default_branch;
  if (typeof defaultBranch !== "string" || !/^[a-zA-Z0-9_-][a-zA-Z0-9._/-]{0,199}$/.test(defaultBranch) ||
      defaultBranch.includes("..") || defaultBranch.includes(token) || looksLikeCredential(defaultBranch) ||
      typeof row.private !== "boolean") fail("github_response_invalid", 502);
  async function readRef(branch: string) {
    const ref = await get("/git/ref/heads/" + branch.split("/").map(encodeURIComponent).join("/"));
    const object = obj(ref.object);
    if (ref.ref !== "refs/heads/" + branch || object.type !== "commit" || !oid(object.sha)) fail("github_ref_unconfirmed");
    return object.sha;
  }
  const baseSha = await readRef(defaultBranch);
  const push = obj(row.permissions).push === true && row.archived === false && row.disabled === false;
  const receipt = { login, name, repoId: Number(row.id), private: row.private, defaultBranch, baseSha, push };
  async function inspect() {
    const commit = await get("/git/commits/" + baseSha);
    const treeSha = obj(commit.tree).sha, parents = commit.parents;
    if (commit.sha !== baseSha || !oid(treeSha) || !Array.isArray(parents) ||
        parents.length > 32 || !parents.every(parent => oid(obj(parent).sha))) fail("github_response_invalid", 502);
    return { ...receipt, treeSha, parents: parents.map(parent => obj(parent).sha) };
  }
  return { receipt, readRef, inspect };
}

export function assertWritable(args: Json, target: { repoId: number; push: boolean; baseSha: string }) {
  if (args.repoId !== target.repoId || !target.push) fail("github_write_not_verified", 403);
  if (args.baseSha !== target.baseSha) fail("github_base_sha_changed");
  if (!oid(args.sha)) fail("invalid_sha", 400);
}

export function checkPull(pr: Json, args: Json, branch: string) {
  const head = obj(pr.head), base = obj(pr.base);
  if (head.sha !== args.sha || (args.head !== undefined && head.ref !== args.head)) fail("github_head_sha_changed");
  if (base.ref !== branch || base.sha !== args.baseSha) fail("github_base_sha_changed");
  if (obj(head.repo).id !== args.repoId || obj(base.repo).id !== args.repoId ||
      (args.number !== undefined && pr.number !== args.number) || pr.state !== "open") fail("github_pull_request_mismatch");
}

export async function markReady(pr: Json, sha: string, post: (body: Json) => Promise<Json>) {
  if (pr.draft !== true || typeof pr.node_id !== "string" || !pr.node_id) fail("github_draft_required");
  const response = await post({
    query: "mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { number isDraft headRefOid } } }",
    variables: { id: pr.node_id },
  });
  const ready = obj(obj(obj(response.data).markPullRequestReadyForReview).pullRequest);
  if (response.errors || ready.number !== pr.number || ready.headRefOid !== sha || ready.isDraft !== false) fail("github_ready_unconfirmed");
  return { number: pr.number, sha, draft: false };
}
