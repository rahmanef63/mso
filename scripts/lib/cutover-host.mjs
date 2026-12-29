import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export function shellHostArtifact(output) {
  for (const line of output.trim().split("\n")) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (row.reason === "compiler-artifact" && row.target.name === "mso-shell-host"
        && row.target.kind.includes("bin") && row.executable) return row.executable;
  }
  throw new Error("Cargo did not report an executable for mso-shell-host");
}

export function drillBinary(repoRoot) {
  const cwd = path.join(repoRoot, "rust-shell");
  // Cargo resolves shared target directories and target triples. Use the artifact it actually built.
  try {
    const output = execFileSync("cargo", [
      "build", "--locked", "--release", "--bin", "mso-shell-host", "--message-format=json-render-diagnostics",
    ], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    return shellHostArtifact(output);
  } catch (error) {
    // A host without Cargo can use a prebuilt binary. Never hide a failed build.
    if (error.code !== "ENOENT") throw error;
    const local = path.join(cwd, "target/release/mso-shell-host");
    if (existsSync(local) || existsSync(`${local}.exe`)) return local;
    throw error;
  }
}
