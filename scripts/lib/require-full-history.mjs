import { execSync } from "node:child_process";

// A shallow clone hides older commits: rebuilding the changelog there deletes their entries, and a
// strict check passes on a file that full history rejects.
export function requireFullHistory(root) {
  if (process.argv.includes("--check") && process.env.MSO_CHANGELOG_STRICT !== "1") return;
  const shallow = execSync(`git -C "${root}" rev-parse --is-shallow-repository`, { encoding: "utf8" });
  if (shallow.trim() !== "true") return;
  console.error("This clone has partial history, so the changelog would lose entries. Run: git fetch --unshallow");
  process.exit(1);
}
