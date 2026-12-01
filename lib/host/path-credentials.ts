import { realpathSync } from "fs";
import path from "path";
import { expandOwnerStorePath } from "@/lib/owner-store-path.js";
import { homeDir, isUnderRoot } from "./path-roots";

// Credential denylist: even inside a legal root, the app's OWN secret files are
// off-limits to the FS API. Reading .env.local would leak OS_SESSION_SECRET —
// turning one stolen session into the ability to mint cookies forever — and
// ~/.mso holds the device allowlist, BYOK key and browser profile (cookies).
// Viewer sessions and read-scope clients are not owners: project dotenv files
// have the same credential boundary, independent of the checkout running MSO.
const APP_DIR = (() => {
  try {
    return realpathSync(process.cwd());
  } catch {
    return process.cwd();
  }
})();

// The app's own dir (realpath'd). Exposed so the zip stream can force-strip its
// `.env*` secrets when a PARENT of it is archived — `zip -r` recurses past the
// per-name credential gate, so that one blind spot needs an explicit exclude.
export function appDir(): string {
  return APP_DIR;
}

// Defense-in-depth: high-value credential material in $HOME is blocked even
// though the session belongs to the owner — a hijacked session shouldn't walk
// away with SSH keys or shell history. Override with OS_FS_ALLOW_SENSITIVE=1
// (or narrow the roots entirely via OS_FS_READ_ROOTS).
export const SENSITIVE_HOME = [
  ".ssh", ".gnupg", ".secrets", ".npmrc", "vault",
  // shell + REPL history (the host shell may be zsh/fish, not just bash)
  ".bash_history", ".zsh_history", ".python_history", ".mysql_history",
  // cloud / infra credentials
  ".aws", ".config/gcloud", ".kube", ".docker", ".config/rclone",
  ".terraform.d", ".terraformrc", ".pypirc", ".config/pypoetry", ".config/doctl", ".azure",
  ".mozilla", ".config/google-chrome", ".config/chromium", ".config/BraveSoftware",
  ".config/microsoft-edge", ".cache/camoufox",
  ".git-credentials", ".netrc", ".config/git/credentials",
  // AI/dev-tool + OS keyring credentials (account tokens = full account access)
  ".claude", ".claude.json", ".config/gh", ".config/anthropic", ".local/share/keyrings",
  ".config/claude", ".config/GitHub", ".codex", ".gemini", ".copilot", ".mcp-auth",
  ".convex", ".openclaw/credentials", ".openclaw/identity",
  // Camoufox browser profile + its session snapshots. cookies.sqlite there holds a
  // LIVE Google session (SID/__Secure-1PSID/SAPISID) and LinkedIn's li_at — replaying
  // those is account takeover with no password and no 2FA prompt. OS_FS_READ_ROOTS is
  // ~, so without this an fs/read or an fs/zip of $HOME walks off with all of it, and
  // assistant read-tools run with no approval gate. .vnc holds the VNC password file.
  ".local/share/camoufox", ".local/state/camoufox", ".vnc",
  // database creds + password-manager CLIs
  ".pgpass", ".config/op", ".config/lpass",
  // SHELL RC + PROFILE FILES. Not config-shaped paranoia: `export FOO_TOKEN=…` in
  // ~/.bashrc is how most people (and this box — 8 of them the day this was added)
  // keep API keys for CLIs, and every installer that says "add this to your shell
  // profile" puts one there. The list already blocks shell HISTORY for the same
  // reason; the file that DEFINES the environment is the richer target of the two.
  // Editing them from the cockpit is a real loss — that is what OS_FS_ALLOW_SENSITIVE
  // is for, and a terminal window is right there.
  ".bashrc", ".bash_profile", ".bash_login", ".bash_aliases", ".profile",
  ".zshrc", ".zprofile", ".zshenv", ".zlogin", ".kshrc",
  ".config/fish/config.fish", ".config/fish/conf.d",
  // root-level loose private keys; nested copies are caught by basename below too.
  "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa",
];

// Loose private keys are identified by BASENAME anywhere inside a legal read root.
// Keeping these in SENSITIVE_HOME only protected ~/id_rsa, while the common deploy-key
// shape ~/projects/app/id_rsa stayed readable to a session/read-scope MCP bearer.
const PRIVATE_KEY_BASENAMES = ["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"] as const;
const PRIVATE_KEY_NAMES = new Set<string>(PRIVATE_KEY_BASENAMES);

export function isSensitivePath(real: string): boolean {
  if (process.env.OS_FS_ALLOW_SENSITIVE === "1") return false;
  const h = homeDir();
  return SENSITIVE_HOME.some((n) => {
    const p = path.join(h, n);
    let canonical = p;
    try { canonical = realpathSync.native(p); } catch { /* Missing sensitive root. */ }
    return isUnderRoot(real, p) || isUnderRoot(real, canonical);
  });
}

/** The app's OWN `.env*` — `.env.local` holds OS_SESSION_SECRET, so a copy of one
 *  into a readable spot turns one stolen session into forever-mintable cookies. */
export function isAppSecret(real: string): boolean {
  const base = path.basename(real);
  return path.dirname(real) === APP_DIR && base.startsWith(".env") && base !== ".env.example";
}

/** Exported for the project/skill enumerators: they walk directory TREES the
 *  per-path resolvers never see, and must drop a credential directory themselves
 *  rather than discover it one `resolveReadable` too late. */
export function credentialRoots(): string[] {
  const names = process.env.OS_FS_ALLOW_SENSITIVE === "1" ? [".mso"] : [".mso", ...SENSITIVE_HOME];
  const roots = names.map(name => path.join(homeDir(), name));
  // Saved tool policy stays private even when its configured directory is outside ~/.mso.
  if (process.env.OS_AGENT_PROFILES_DIR !== undefined) roots.push(path.resolve(expandOwnerStorePath(process.env.OS_AGENT_PROFILES_DIR)));
  // Snapshot archives contain complete user/auth data even when the integration store is relocated.
  if (process.env.OS_INFRA_STORE !== undefined) roots.push(path.resolve(path.dirname(expandOwnerStorePath(process.env.OS_INFRA_STORE)), "convex-snapshots"));
  return roots.flatMap((lexical) => {
    try { return [lexical, realpathSync.native(lexical)]; } catch { return [lexical]; }
  });
}

export function isCredentialPath(real: string, roots = credentialRoots()): boolean {
  if (roots.some((root) => isUnderRoot(real, root))) return true;
  const names = path.resolve(real).split(path.sep);
  if (names.some((name) => name.startsWith(".env") && name !== ".env.example")) return true;
  if (names.some((name) => [".mcp.json", ".npmrc", ".pypirc", ".netrc"].some((credential) => name === credential || name.startsWith(credential + ".")))) return true;
  const base = path.basename(real);
  // Private keys land anywhere (heredoc dumps, deploy keys, downloaded service
  // accounts). Their basename/extension is the reliable marker outside fixed ~/ paths.
  if (PRIVATE_KEY_NAMES.has(base) && process.env.OS_FS_ALLOW_SENSITIVE !== "1") return true;
  if (base.toLowerCase().endsWith(".pem")) return true;
  return isAppSecret(real) || (base.startsWith(".env") && base !== ".env.example");
}

// `zip -r` validates the selected top-level names, then walks descendants itself.
// These patterns enforce the same basename-anywhere private-key rule inside that
// recursive walk. Info-ZIP `*` spans `/`; explicit root forms cover the no-slash case.
export function looseCredentialExcludes(): string[] {
  const privateNames = process.env.OS_FS_ALLOW_SENSITIVE === "1"
    ? []
    : PRIVATE_KEY_BASENAMES.flatMap((name) => [name, `*/${name}`]);
  // *.pem has historically been a hard credential boundary, independent of the
  // SENSITIVE_HOME escape hatch; keep that contract while extending id_* safely.
  return ["*.pem", ".env*", "*/.env*", ...[".mcp.json", ".npmrc", ".pypirc", ".netrc"].flatMap((name) => [name, `*/${name}`, `${name}.*`, `*/${name}.*`]), ...privateNames];
}
