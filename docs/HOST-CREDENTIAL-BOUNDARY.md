# Host credential boundary (design for the Rust port)

Status: design, not implemented. Target: the Rust + Svelte port (port stages 2 and 3).
No TypeScript patch is planned; the fix is written once in Rust.
Origin: audit "Peta dan audit repo MSO", task 4 "Lindungi kredensial di host", 2026-12-21.

## 1. Problem

`exec`, jobs, PTYs, project scripts/functions and managed-app jobs run as the same Linux
user as the MSO server. The credential denylist in `lib/host/path-credentials.ts` only guards
the FS API. A child shell can read every MSO secret file directly, so an MCP bearer with
`exec` scope (or any agent driving one) can read all host credentials.

Checked on the production host (2026-12-21, read-permission test only, no contents opened):
a child of `exec` can read every store in section 2, plus the server's `/proc/<pid>/environ`.
`/proc/<pid>/mem` is blocked in practice by Yama `ptrace_scope=1` (a child cannot attach to
its ancestor), but other same-uid processes could.

From `~/.mso/mcp-activity.log*` (2026-10-17 to 2026-12-21, tool names and states only):
45 completed `exec_run` / `exec_job_start` / `mso_terminal` calls had command text that names
a credential store, and 335 distinct actor ids used `exec` scope. Whether values were printed
was not checked, so every secret in section 2 should be treated as exposed.

## 2. Inventory

| Location | Holds | Format today | Read/written by |
|---|---|---|---|
| `~/.mso/private/infra-providers.json` | Provider credentials (GitHub PATs, Cloudflare, Vercel, Dokploy, Convex, Composio, Stripe, Resend, Google OAuth app, …) per user/connection | Plain JSON, 0600 | `lib/infra/connection-storage.ts`, `lib/infra/composio-session-store.ts`, `scripts/link-openai-app.mjs`, `scripts/lib/maintenance-plan.mjs` |
| `~/.mso/config.json` (+ `users/*/config.json`) | BYOK model keys, model OAuth bundles (access/refresh, GitHub/Copilot tokens) | Plain JSON, 0600 | `lib/config/store.ts`, `lib/infra/convex-cli-import.ts` |
| `~/.mso/private/a2a-credentials.json` | Outbound A2A bearer tokens | Plain JSON, 0600 | `lib/a2a/credentials-outbound.ts` |
| `~/.mso/private/a2a-inbound-tokens.json` | Inbound A2A tokens | Hashed | `lib/a2a/credentials-inbound.ts` |
| `~/.mso/private/a2a-local-auth.json` | Local agent auth | Hashed | `lib/a2a/local-auth.ts` |
| `~/.mso/mcp.json` | MCP OAuth clients, codes, access/refresh tokens | Token hashes + metadata | `lib/mcp/store-state.ts` and readers |
| `~/.mso/auth-devices.json` | Approved devices | Device secret hashed | `lib/auth/device-store-io.ts`, `lib/auth/device-secret.ts`, `scripts/approve-device.js` |
| `~/.mso/private/channels.json` (not created on this host yet) | Bot tokens for channels | Plain JSON | `lib/channels/store.ts` |
| `~/.mso/private/convex-snapshots/` | Full Convex data exports | Archives | `lib/infra/convex-snapshot-store.ts` |
| `~/.mso/private/integration-setup/`, `gateway/`, `cli/`, `plugin-packages/` | Setup sessions, gateway artifacts, CLI device state | Mixed | `lib/infra/setup-capability.ts`, `lib/infra/managed-domain*.ts`, CLI scripts |
| `~/.mso/private/mcp-before-enable.env` | Env snapshot | dotenv | (no code reference found; leftover) |
| `<app>/.env.local` (+ `.bak-*`) | `OS_SESSION_SECRET`, `OS_LOGIN_PASSWORD`, `OS_BROWSER_SECRET`, `OS_AGENT_TOKEN`, provider keys | dotenv, 0600 | Bun env loader at start |
| Server process env | Same as `.env.local` | env | `lib/host/child-env.ts` scrubs by name for children |
| Owner tool credentials: `~/.ssh`, `~/.config/gh`, `~/.codex/auth.json`, `~/.cloudflared`, `~/openbot-credentials/`, exported tokens in `~/.bashrc` / `~/.profile` | Owner CLIs and OpenBot | Files | Not MSO code; used by owner and agents |

Already right and kept as is: MCP access tokens, A2A inbound tokens and device secrets are
stored as hashes.

## 3. Who may read what

| Caller | Today | Target |
|---|---|---|
| MSO server (Rust binary) | Everything | Vault + its own config only |
| Owner terminal (cookie session, approved device) | Everything | Owner tool credentials yes; MSO stores no |
| MCP bearer `exec`, subagents, A2A, project scripts/functions, managed-app jobs | Everything | No MSO stores, no owner tool credential files except `~/.ssh` (owner decision, 2026-12-21); "use, don't read" grants for the rest |
| MCP bearer `read`/`write` (FS API) | Blocked by denylist | Same policy crate as the sandbox |

## 4. Design

Crates allowed by the owner on 2026-12-21 ("common crates", pinned, checked with `cargo deny`).

### 4.1 `mso-credential-policy` (library)

One source of truth, used by the FS API and the sandbox.

- Path rules: port of `path-credentials.ts` (`SENSITIVE_HOME`, `.env*`, `*.pem`, private-key
  basenames, `.mcp.json`, `.npmrc`, `.netrc`, MSO stores, relocated stores via
  `OS_INFRA_STORE` / `OS_AGENT_PROFILES_DIR`), plus `~/openbot-credentials`, `~/.cloudflared`,
  `~/.codex`, and the vault directory. The sandbox's agent profile leaves `~/.ssh` readable
  (owner decision, 2026-12-21); the FS API keeps blocking it as today.
- Env rules: allowlist for the agent profile (`HOME USER LOGNAME SHELL PATH LANG LC_* TERM
  COLORTERM TZ TMPDIR PWD NODE_ENV` + explicit per-project env). The owner profile keeps the
  denylist, extended with `*_PAT`, `*_CREDENTIALS`, `*_AUTH`, `*_COOKIE`, `*_DSN`,
  `*_PRIVATE_KEY`, any value that is a URL with userinfo (`scheme://user:pass@`), and all `OS_*`
  except `OS_FS_READ_ROOTS` / `OS_FS_WRITE_ROOTS`.
- Parity: record the current TypeScript behaviour (`path-credentials`, `child-env`, their
  tests) with `rust-anything record`, replay with `rust-anything diff`, then `gate`.
- Crates: `serde`, `globset`.

### 4.2 `mso-sandbox` (small binary, used for every child process)

Every child is started as `mso-sandbox --profile <owner|agent> -- <cmd>`; the policy is passed
on an inherited file descriptor, never in argv or env. One binary covers exec, jobs, PTY
(`portable-pty` spawns `mso-sandbox`, which then execs the shell), scripts, functions,
managed-app jobs and ACP agent processes. Before `execve` it:

1. `unshare(CLONE_NEWUSER | CLONE_NEWNS | CLONE_NEWPID | CLONE_NEWIPC)`, maps the same uid/gid,
   makes all mounts private.
2. Mounts an empty read-only tmpfs over every hidden path of the profile (directories) and
   bind-mounts `/dev/null` over hidden files. Shell rc files get a sanitized copy without
   `export *TOKEN/KEY/SECRET/PASSWORD/PAT` lines, so login shells still work.
3. Mounts a fresh `/proc` for the new PID namespace, so the server's `/proc/<pid>/environ`
   and fds are invisible.
4. Joins a new anonymous session keyring, sets `PR_SET_NO_NEW_PRIVS`, applies a seccomp
   filter that denies `ptrace`, `process_vm_readv/writev`, `kcmp`, `mount`, `umount2`,
   `unshare`, `setns`, `keyctl` on foreign keyrings (`seccompiler`), and, where the kernel
   supports it, a Landlock rule set (`landlock`) as a second layer.
5. Builds the env from the policy (4.1) and execs.

Fail closed: if the namespaces cannot be created, the agent profile refuses to run
(`sandbox_unavailable`). The owner may turn the owner profile off with an explicit setting.
The server itself sets `PR_SET_DUMPABLE=0` so no same-uid process can read its memory or
environ.

Checked on the production host: kernel 6.18 (WSL2), Ubuntu 26.04, unprivileged user + mount
namespaces work, Yama `ptrace_scope=1`.

Crates: `rustix` (unshare, mount, prctl), `seccompiler`, `landlock`, `portable-pty`.

### 4.3 Grants: use without reading

An agent sometimes needs a credential to work (for example `git push`). Except for SSH, it
gets a handle, not the file:

- SSH: `~/.ssh` stays readable inside the sandbox, so agents push over SSH as today. The
  owner chose this on 2026-12-21 over an `ssh-agent` socket. Trade-off: an agent can still copy
  the SSH keys. Switching later means binding only `SSH_AUTH_SOCK` and hiding `~/.ssh`.
- Git over HTTPS: a credential helper inside the sandbox asks the server over a Unix socket;
  the server answers only for hosts in the token's grant list.
- Provider APIs: stay behind `mso_integration` / `mso_infra` operations, as today.

Grants are stored per MCP token, shown on the consent screen, and default to none.

### 4.4 `mso-vault` (library)

One encrypted store replaces the plain-JSON secrets in section 2 (`infra-providers.json`,
secrets in `config.json`, `a2a-credentials.json`, channel bot tokens, `.env.local` secrets,
gateway artifacts).

- File: `~/.mso/private/vault/vault.bin`, one record per secret, XChaCha20-Poly1305 with the
  record id and revision as associated data (`chacha20poly1305`). Writes are atomic (temp file +
  rename, 0600, `O_NOFOLLOW`), like `connection-storage.ts` today.
- Key: 32 random bytes. Under systemd, delivered with `LoadCredentialEncrypted=` (encrypted with
  the host key, readable only by the service at run time). Without systemd, a key file in a
  directory that every sandbox profile hides. Today the Bun server on the production host is
  started outside systemd (`npm run start`, parent pid 1), so the Rust binary should ship as a
  systemd user unit to get `LoadCredentialEncrypted=`.
- Memory: `secrecy` + `zeroize`; secrets are never logged, never put in a child env.
- Metadata (provider, label, scope, revision) stays readable for the UI; values are only
  decrypted inside the operation that uses them.

Honest limit: a same-uid process outside the sandbox (for example an SSH login as the owner)
can still read the key file. Encryption at rest protects copies (backups, zip exports, sync,
git). The boundary against agents is the sandbox. A later, optional step moves the vault to a
separate system user with a broker socket; that needs root once.

## 5. Order of work

| Port stage | Work |
|---|---|
| 0 (parent task) | Workspace, `cargo deny` policy with the crates above |
| 2 Auth, OAuth, MCP | `mso-credential-policy`, `mso-vault`, per-token grants in the MCP token record |
| 3 Host operations | `mso-sandbox`, exec/jobs/PTY spawn through it, `PR_SET_DUMPABLE=0` |
| Cutover | Import existing stores into the vault, switch children to the sandbox, rotate secrets |

## 6. Steps that need the owner's yes

1. Import the stores into the vault. A 0600 backup of each JSON file stays under
   `~/.mso/private/backups/` until the vault is verified; then the plain files are removed.
2. Turn the agent profile on (fail closed).
3. Rotate every secret in section 2 that was readable (provider tokens, `OS_SESSION_SECRET`,
   login password, browser secret, agent token, outbound A2A tokens, channel tokens).
4. Optional: separate system user for the vault.

Rollback: the JSON backups and an owner setting that turns the owner profile off. The agent
profile has no off switch through MCP.

## 7. Tests

- Policy parity: recorded TypeScript cases replayed against the Rust crate (`rust-anything
  diff` / `gate`).
- Sandbox integration: inside each profile, `test -r` on every path in section 2 fails for
  hidden paths; `/proc` shows only the sandbox's processes; `env` holds no secret-shaped name
  or URL with userinfo; `ptrace` of the server fails; PTY, jobs and timeouts still work;
  `git push` over SSH works; `~/.ssh` is readable in the agent profile.
- Negative: with user namespaces disabled, the agent profile refuses to run.
- Vault: round trip, tamper detection (changed ciphertext or associated data fails), atomic
  write under concurrent writers, migration from v1/v2 JSON with backup.
