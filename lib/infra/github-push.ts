import { createHash } from "node:crypto";
import { descriptorPath, openReadableHandle, readBoundedBytes } from "@/lib/host/fs-descriptors";
import path from "node:path";
import { resolveReadable } from "@/lib/host/paths";
import { IntegrationError } from "./identity";
import { request } from "./http";

const LIMIT = 8 * 1024 * 1024;
type Args = Record<string, unknown>;
type Target = { owner: string; repo: string; defaultBranch: string; baseSha: string };
function refuse(code: string, status = 409): never { throw new IntegrationError(code, status); }

// An immutable, reviewed Git export. Never follow a link or read an unbounded stream.
async function reviewedBytes(file: unknown, digest: unknown) {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.resolve(file) !== file ||
      !file.endsWith(".bundle") || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))
    refuse("invalid_github_bundle", 400);
  try {
    if (await resolveReadable(file) !== file) refuse("github_bundle_unavailable");
    // Authorize the opened object. Hold that descriptor through the bounded
    // read and reject path replacements even when the two files are identical.
    const handle = await openReadableHandle(file);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > LIMIT ||
          await descriptorPath(handle, false) !== file) refuse("github_bundle_unavailable");
      const result = await readBoundedBytes(handle, LIMIT);
      const after = await handle.stat();
      if (result.length !== stat.size || after.size !== stat.size || after.nlink !== 1 ||
          after.ctimeMs !== stat.ctimeMs || await descriptorPath(handle, false) !== file) refuse("github_bundle_changed");
      if (createHash("sha256").update(result).digest("hex") !== digest) refuse("github_bundle_digest_mismatch");
      return result;
    } finally { await handle.close(); }
  } catch (e) {
    if (e instanceof IntegrationError) throw e;
    refuse("github_bundle_unavailable");
  }
}

// The bundle digest covers the complete pack, including non-tip objects. Review it
// before authorizing publication. GitHub validates the pack and object connectivity.
function extractPack(bytes: Buffer, base: string, sha: string, ref: string) {
  const split = bytes.indexOf("\n\n");
  if (split < 0 || split > 4096) refuse("github_bundle_invalid");
  const rows = bytes.subarray(0, split).toString("latin1").split("\n");
  const pack = bytes.subarray(split + 2);
  if (rows.length !== 3 || rows[0] !== "# v2 git bundle" ||
      !(rows[1] === "-" + base || rows[1].startsWith("-" + base + " ")) ||
      rows[2] !== sha + " " + ref || pack.length < 33 || pack.readUInt32BE(0) !== 0x5041434b ||
      ![2, 3].includes(pack.readUInt32BE(4)) || !pack.readUInt32BE(8) ||
      !createHash("sha1").update(pack.subarray(0, -20)).digest().equals(pack.subarray(-20)))
    refuse("github_bundle_invalid");
  return pack;
}

function packets(text: string) {
  const bytes = Buffer.from(text), lines: string[] = [];
  for (let i = 0; i < bytes.length;) {
    const prefix = bytes.subarray(i, i + 4).toString("latin1");
    if (!/^[a-f0-9]{4}$/i.test(prefix)) refuse("github_git_response_invalid", 502);
    const n = parseInt(prefix, 16);
    if (n === 0) { lines.push(""); i += 4; continue; }
    if (n < 5 || n > 65520 || i + n > bytes.length) refuse("github_git_response_invalid", 502);
    lines.push(bytes.subarray(i + 4, i + n).toString().replace(/\n$/, ""));
    i += n;
  }
  if (lines.at(-1) !== "") refuse("github_git_response_invalid", 502);
  return lines;
}

// One create-only receive-pack command. No remote URL input, subprocess, Git
// config, credential helper, hook, redirect, provider diagnostic or pack in logs.
export async function pushBranch(token: string, target: Target, args: Args, readRef: (name: string) => Promise<string>) {
  const { owner, repo, defaultBranch, baseSha } = target, { branch, sha } = args;
  if (typeof branch !== "string" || branch.length > 160 ||
      !/^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)+$/.test(branch) ||
      branch.startsWith("refs/") || branch === defaultBranch.toLowerCase() ||
      typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha) || sha === baseSha || /^0+$/.test(sha))
    refuse("invalid_github_branch_or_sha", 400);
  const ref = "refs/heads/" + branch;
  const bytes = await reviewedBytes(args.bundlePath, args.bundleSha256);
  if (bytes.includes(token)) refuse("secret_input_forbidden", 400);
  const pack = extractPack(bytes, baseSha, sha, ref);
  const root = `https://github.com/${owner}/${repo}.git/`;
  async function exchange(body?: Buffer) {
    const accept = "application/x-git-receive-pack-" + (body ? "result" : "advertisement");
    const response = await request(root + (body ? "git-receive-pack" : "info/refs?service=git-receive-pack"), {
      method: body ? "POST" : "GET", cache: "no-store", headers: {
        authorization: "Basic " + Buffer.from("x-access-token:" + token).toString("base64"),
        accept, "user-agent": "git/2.45.0 (MSO)",
        ...(body ? { "content-type": "application/x-git-receive-pack-request" } : {}),
      }, ...(body ? { body: new Uint8Array(body) } : {}),
    }, 30_000).catch(() => refuse(body ? "github_push_unconfirmed" : "github_git_discovery_failed", 502));
    if (!response.ok) refuse(`github_git_http_${response.status}`, response.status >= 500 ? 502 : response.status);
    if (response.headers?.get("content-type")?.split(";")[0] !== accept) refuse("github_git_response_invalid", 502);
    return packets(response.text);
  }
  const [service, flush, ...rows] = await exchange();
  const caps = rows[0]?.split("\0")[1]?.trim().split(" ") ?? [];
  if (service !== "# service=git-receive-pack" || flush !== "" || !caps.includes("report-status") ||
      !caps.includes("ofs-delta")) refuse("github_git_protocol_unsupported");
  const refs = rows.map(row => row.split("\0")[0]);
  if (!refs.includes(baseSha + " refs/heads/" + defaultBranch)) refuse("github_base_sha_changed");
  const existing = refs.filter(row => row.slice(41).toLowerCase() === ref);
  if (existing.length && (existing.length !== 1 || existing[0] !== sha + " " + ref)) refuse("github_branch_exists");
  let created: boolean | null = false;
  if (!existing.length) {
    const command = Buffer.from("0".repeat(40) + " " + sha + " " + ref + "\0 report-status ofs-delta\n");
    const length = Buffer.from((command.length + 4).toString(16).padStart(4, "0"));
    const report = await exchange(Buffer.concat([length, command, Buffer.from("0000"), pack]));
    if (report.some(row => row.startsWith("ng " + ref + " ") && /workflow/i.test(row))) refuse("github_workflow_write_rejected", 403);
    if (report.some(row => row.startsWith("ng " + ref + " "))) refuse("github_branch_rejected");
    if (report.some(row => row.startsWith("unpack ") && row !== "unpack ok")) refuse("github_branch_rejected");
    // GitHub can acknowledge the update without returning Git's exact three
    // packets. Never infer creation from HTTP success. Verify the named ref.
    created = report.includes("unpack ok") && report.includes("ok " + ref) ? true : null;
  }
  if (await readRef(branch).catch(() => "") !== sha) refuse("github_push_unconfirmed");
  return { branch, sha, baseSha, created, verified: true };
}
