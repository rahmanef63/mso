#!/usr/bin/env node
// docs/CHANGELOG.md, DERIVED from git. Never hand-edited.
//
// CLAUDE.md's rule is "do not start a second log". This does not reopen that: nothing is written
// here by hand, so there is no second thing to keep in sync. PROGRESS.md stays the SSOT for WHY;
// this is a reverse-chronological WHAT, and it is what Settings -> Account -> About renders as
// "What's new" so a change is visible in the running app instead of only in a terminal.
//
//   node scripts/gen-changelog.mjs           # write docs/CHANGELOG.md
//   node scripts/gen-changelog.mjs --check   # exit 1 if a history commit has no entry
//
// Conventional-commit subjects are grouped by type; anything else lands under "Other" rather than
// being dropped, because a silently-omitted commit is how a changelog stops being trustworthy.
//
// NO COMMIT HASHES, deliberately. `ship` regenerates this AFTER committing and folds it in with
// --amend, which rewrites the SHA. Content that depends only on (date, type, scope, subject) is
// stable across the amend, so the check is meaningful.
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs", "CHANGELOG.md");
const MAX_DAYS = 60; // keep it readable; git has the rest

const TYPES = [
  ["feat", "Added"],
  ["fix", "Fixed"],
  ["perf", "Faster"],
  ["refactor", "Changed"],
  ["test", "Tests"],
  ["docs", "Docs"],
  ["chore", "Chores"],
  ["build", "Build"],
  ["ci", "CI"],
];
const LABEL = new Map(TYPES);

// A shallow clone hides older commits: writing from one deletes their entries, and a strict check
// there passes on a file that full history rejects.
const strict = !process.argv.includes("--check") || process.env.MSO_CHANGELOG_STRICT === "1";
if (strict && execSync(`git -C "${ROOT}" rev-parse --is-shallow-repository`, { encoding: "utf8" }).trim() === "true") {
  console.error("This clone has partial history, so the changelog would lose entries. Run: git fetch --unshallow");
  process.exit(1);
}

// `%x00` separators: a commit subject may contain anything, including the
// characters a naive split would choke on.
const RAW = execSync(
  `git -C "${ROOT}" log --no-merges --date=short --pretty=format:"%h%x00%ad%x00%s"`,
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
);

/** @type {Map<string, {hash:string,type:string,scope:string,subject:string}[]>} */
const byDay = new Map();
// A commit that only regenerates THIS file must not appear IN it. It is not a
// change anyone reads about, and listing it makes the file stale the instant it is
// committed: the generator reads subjects, so "docs(changelog): regenerate" is a
// subject the freshly-written file does not contain. `ship.sh` normally folds the
// regeneration into the commit it describes and never hits that, but when there is
// nothing to fold into (`ship` with an already-committed tree) it made its own
// commit — and the staleness gate then blocked every push, forever. Fixed here
// rather than in ship.sh so no caller can reintroduce the loop.
const SELF = /^docs\(changelog\)/i;
// Automated dependency bumps are not "what's new" for a user of the app, and this file is what
// Settings -> About shows them. They also arrive as PRs that touch no docs, so listing them
// turned every Dependabot PR red on a gate whose fix was "commit a changelog for a version bump".
// Dependabot's own release notes are the record for these; the lockfile diff is the audit trail.
const AUTOMATED = /^(?:build|chore)\(deps(?:-dev)?\):\s*(?:bump|update)\b/i;

for (const line of RAW.split("\n").filter(Boolean)) {
  const [hash, date, subject] = line.split("\0");
  if (SELF.test(subject ?? "") || AUTOMATED.test(subject ?? "")) continue;
  const publicSubject = (subject ?? "").replace(/record that [A-Za-z0-9._-]+ now consumes this MCP surface/gi, "record external MCP consumer compatibility");
  const m = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/.exec(publicSubject);
  const type = m && LABEL.has(m[1]) ? m[1] : "other";
  if (!byDay.has(date)) byDay.set(date, []);
  byDay.get(date).push({ hash, type, scope: m?.[2] ?? "", subject: m?.[3] ?? publicSubject });
}

// Collapse identical (type, scope, subject) within a day. A retried ship, a
// squash-that-was-not, or a revert-and-reapply all leave the same subject in
// history twice — and this file having listed one change twice is what surfaced
// it. History keeps both commits; the reader does not need to see both.
for (const [date, list] of byDay) {
  const seen = new Set();
  byDay.set(
    date,
    list.filter((c) => {
      const key = `${c.type}\u0000${c.scope}\u0000${c.subject}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
}

// A squash merge appends " (#NNN)" to the subject it replaces. That makes the generated
// file depend on WHEN it was regenerated rather than on what the code says: a branch
// regenerated before its own squash lists a bare subject, and the same branch after the
// squash lists the suffixed one. Observed as a CI-only failure — the local tree passed
// while GitHub's PR merge ref, which includes the squash, reported the file stale.
//
// So the PR suffix is stripped for comparison purposes: two rows whose subjects differ only
// by " (#NNN)" are the same change. The bare form is kept, because the number adds nothing a
// reader cannot get from git log.
//
// A squash can append MORE than one meta group, in any order: a branch that was itself a
// replay lands as "subject (replay of #328) (#332)". Stripping only the last group left the
// comparison key as "subject (replay of #328)", so it no longer matched the bare subject it
// had just replaced and main went stale after every such merge. Strip the whole trailing run
// of meta groups, and require each one to be meta (a bare "#NNN" or a "replay of #NNN"), so a
// subject that genuinely ends in parentheses is not mangled.
const META_SUFFIX = /\s*\((?:\s*replay of\s*)?#\d+\s*\)\s*$/i;
const stripPrSuffix = (s) => {
  let out = s;
  for (;;) {
    const next = out.replace(META_SUFFIX, "");
    if (next === out) return out;
    out = next;
  }
};
for (const [date, list] of byDay) {
  // Group by the suffix-free subject, then emit one row per change. The bare form wins when both
  // exist, so the file does not flip depending on whether it was regenerated before or after the
  // squash that added the number.
  const groups = new Map();
  for (const row of list) {
    const key = stripPrSuffix(row.subject);
    const kept = groups.get(key);
    if (!kept) groups.set(key, row);
    else if (stripPrSuffix(kept.subject) !== kept.subject && stripPrSuffix(row.subject) === row.subject)
      groups.set(key, row);
  }
  byDay.set(date, [...groups.values()]);
}

const days = [...byDay.keys()].sort().reverse().slice(0, MAX_DAYS);
const out = [
  "# Changelog",
  "",
  "**Generated — do not edit.** `node scripts/gen-changelog.mjs`, run by `bun run ship`.",
  "Newest first. `docs/PROGRESS.md` is the source of truth for *why* a change was made;",
  "this is the *what*, and it is what Settings → Account → About shows as “What's new”.",
  "",
];

for (const day of days) {
  out.push(`## ${day}`, "");
  const commits = byDay.get(day);
  for (const [type, label] of [...TYPES, ["other", "Other"]]) {
    const rows = commits.filter((c) => c.type === type);
    if (!rows.length) continue;
    out.push(`**${label}**`, "");
    for (const c of rows) {
      out.push(`- ${c.scope ? `\`${c.scope}\` ` : ""}${c.subject}`);
    }
    out.push("");
  }
}

const text = out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";

// A squash appends " (#NNN)" to the subject, so normalize it away before comparing: two rows that
// differ only by a meta group are the same change.
const normalized = (markdown) =>
  markdown.split("\n").map((line) => (line.startsWith("- ") ? stripPrSuffix(line) : line)).join("\n");

// Bullet lines only, normalized. Used for the squash-tolerant comparison below.
const bullets = (md) => normalized(md).split("\n").filter((l) => l.startsWith("- ")).map((l) => l.trim());

if (process.argv.includes("--check")) {
  if (shouldDeferOnPrBranch()) {
    console.log("changelog: deferred on feature/PR branch (regenerated on main by ship; avoids cross-PR conflicts).");
    process.exit(0);
  }
  // Every history commit must have a line. Byte equality is too strict: a squash of a multi-commit
  // PR writes one line per branch commit while history keeps one subject, so the file becomes a
  // superset. That is honest (each line shipped) yet it turned main red right after #435
  // (bcab95e6). The real defect from #423..#432 was a landed commit with NO line, so that still fails.
  const present = new Set(bullets(safeRead(OUT)));
  const missing = bullets(text).filter((l) => !present.has(l));
  if (missing.length > 0) {
    console.error("docs/CHANGELOG.md is stale — it is missing entries for commits in history:");
    for (const line of missing.slice(0, 10)) console.error(`  ${line}`);
    if (missing.length > 10) console.error(`  ...and ${missing.length - 10} more`);
    console.error("commit changes first, then run: node scripts/gen-changelog.mjs && git add docs/CHANGELOG.md && git commit --amend --no-edit (or use `bun run ship`)");
    process.exit(1);
  }
  console.log("changelog: current.");
} else {
  writeFileSync(OUT, text);
  console.log(`wrote ${path.relative(ROOT, OUT)} (${days.length} days)`);
}

function shouldDeferOnPrBranch() {
  if (process.env.MSO_CHANGELOG_STRICT === "1") return false;
  try {
    execSync(`git -C "${ROOT}" rev-parse --verify origin/main`, { stdio: "ignore" });
    execSync(`git -C "${ROOT}" diff --quiet origin/main -- docs/CHANGELOG.md`, { stdio: "ignore" });
    // Deliberately NOT deferred on a pull_request event. Deferring there was the reason `main`
    // went red for ten consecutive commits (#423..#432): the branch passed, the GitHub UI
    // squash-merge never runs `bun run ship`, so the regenerated file never landed and every
    // following `main` commit failed `gen-changelog --check`. A PR must prove its changelog is
    // current BEFORE it merges; the PR-suffix normalization above is what makes a branch-generated
    // row survive the squash that adds " (#NNN)".
    //
    // A local run without GITHUB_EVENT_NAME still defers when the file is untouched relative to
    // origin/main, so ordinary feature work is not blocked mid-development.
    if (process.env.GITHUB_EVENT_NAME) return false;
    const branch = execSync(`git -C "${ROOT}" branch --show-current`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return Boolean(branch && branch !== "main" && branch !== "master");
  } catch {
    return false;
  }
}

function safeRead(p) {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
}
