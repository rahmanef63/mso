# Host credential boundary (Rust port)

Status: crates written and tested (2026-12-21), not yet used by an install. Target: the Rust +
Svelte port (port stages 2 and 3). No TypeScript patch is planned; the fix is written once in Rust.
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
The three crates below are in `rust-shell/crates/`. Nothing in an install uses them yet:
exec, jobs and PTY still run in the Bun process until port step 3 moves them.

### 4.1 `mso-credential-policy` (library, no dependencies)

One source of truth, used by the FS API and the sandbox.

- Path rules (`paths.rs`): port of `path-credentials.ts` (`SENSITIVE_HOME`, `.env*`, `*.pem`,
  private-key basenames, `.mcp.json`, `.npmrc`, `.pypirc`, `.netrc`, MSO stores, relocated
  stores). `sandbox_masks` lists what a sandboxed child must not read: MSO's stores and the
  app's `.env*` for both profiles; for agents also `SENSITIVE_HOME`, `~/openbot-credentials`
  and `~/.cloudflared`. The agent profile leaves `~/.ssh` readable (owner decision,
  2026-12-21); `is_credential_path` (the FS API rule) keeps denying it as today.
- Env rules (`env.rs`, `secret_shape.rs`): allow list for the agent profile (`HOME USER LOGNAME
  SHELL PATH LANG LANGUAGE LC_* TERM COLORTERM TZ TMPDIR PWD NODE_ENV` plus names the caller
  asks for). The owner profile keeps the deny list of `child-env.ts`, extended with `*_PAT`,
  `*_CREDENTIAL(S)`, `*_AUTH`, `*_COOKIE`, `*_DSN`, `*_PASSPHRASE`. Both profiles also drop any
  value that is a URL with `user:password@`, a known service token, a JWT or a PEM private key.
- Shell start-up files (`rc.rs`): `sanitize_rc` turns secret exports into comments that keep
  only the variable name.
- Parity: the Rust tests repeat the cases of `child-env.test.ts` and the path rules. Recording
  the TypeScript behaviour with `rust-anything` waits until it is installed on the host.

### 4.2 `mso-sandbox` (binary, used for every child process)

Every child is started as
`mso-sandbox --profile <owner|agent> [--home] [--app-dir] [--mso-home] [--hide PATH]...
[--allow-env NAME]... [--cwd] -- <command>`. Only paths and names go on the command line,
never a secret. One binary covers exec, jobs, PTY (`portable-pty` spawns `mso-sandbox`),
scripts, functions, managed-app jobs and ACP agent processes. It:

1. builds the child environment from 4.1 and sets `HOME` to `--home`;
2. `unshare(CLONE_NEWUSER | CLONE_NEWNS | CLONE_NEWPID | CLONE_NEWIPC)`, maps only its own
   uid and gid (no root mapping), makes all mounts private;
3. mounts an empty read-only tmpfs (mode 000) over each hidden directory, binds an unreadable
   empty file over each hidden file, and binds a sanitized copy over each shell start-up file.
   The kernel only binds sources from the caller's mount namespace, so the copies are written
   to a private staging tmpfs that is detached afterwards;
4. replaces root-owned `/etc/ssh/ssh_config` and `ssh_config.d/*` with user-owned copies,
   because with only one uid mapped they look owned by the overflow uid and OpenSSH refuses
   them; without this, `git` over SSH fails in the sandbox;
5. forks a small init (PID 1 of the new namespace) that mounts a private `/proc`, so the MSO
   server's `/proc/<pid>/environ` and open files are out of sight. Init forwards signals,
   reports the command's exit code (128 + signal if it was killed) and, when it exits, the
   kernel kills everything left in the namespace;
6. starts the command with `no_new_privs` and a seccomp filter that makes `keyctl`,
   `add_key` and `request_key` fail: kernel keyrings are shared by every process of the same
   uid and are not namespaced.

Why not more: the command runs without capabilities (the uid is not root in the namespace),
and mounts copied into any namespace it creates later are locked by the kernel, so it cannot
lift the masks (checked: nested `umount`, `mount --bind` and `mount --rbind` all fail to reveal
a hidden file). Other processes are invisible in the PID namespace. Denying `ptrace`, `mount`
or `unshare` would therefore protect no credential and would break debuggers and a browser's
own sandbox. Landlock is not used: it grants access by path tree and cannot carve hidden
paths out of `$HOME`.

Fail closed: if the namespaces cannot be created, the agent profile exits with 125 and
`sandbox_unavailable`. The owner profile can opt out with `--allow-unconfined`. Exit codes:
125 sandbox failure, 127 command not found, otherwise the command's own code.
`harden_current_process()` sets `PR_SET_DUMPABLE=0` for the server itself.

Checked on the production host (kernel 6.18 WSL2, Ubuntu 26.04) with a synthetic home: hidden
paths unreadable, owner and agent profiles differ as designed, private `/proc`, keyring calls
refused, PTY works, `git ls-remote` over SSH works in the agent profile, no stray processes.

Crates: `nix` (unshare, mount, fork, signals, prctl), `seccompiler`, `libc`.

### 4.3 Grants: use without reading

An agent sometimes needs a credential to work (for example `git push`). Except for SSH, it
gets a handle, not the file:

- SSH: `~/.ssh` stays readable inside the sandbox, so agents push over SSH as today. The
  owner chose this on 2026-12-21 over an `ssh-agent` socket. Trade-off: an agent can still copy
  the SSH keys. Switching later means binding only `SSH_AUTH_SOCK` and hiding `~/.ssh`.
- Git over HTTPS: a credential helper inside the sandbox asks the server over a Unix socket;
  the server answers only for hosts in the token's grant list. Built with the MCP port (step 2).
- Provider APIs: stay behind `mso_integration` / `mso_infra` operations, as today.

Grants are stored per MCP token, shown on the consent screen, and default to none.

### 4.4 `mso-vault` (library)

One encrypted store replaces the plain-JSON secrets in section 2 (`infra-providers.json`,
secrets in `config.json`, `a2a-credentials.json`, channel bot tokens, `.env.local` secrets,
gateway artifacts).

- File: one owner-only JSON file (proposed `~/.mso/private/vault/vault.json`), one encrypted record per
  entry. XChaCha20-Poly1305 uses `mso-vault/v1`, the record id and its revision as associated
  data, so a record whose value, id or revision was edited, or that was swapped with another,
  fails to open. Restoring a complete older record or file is not detected. Writes are atomic (new 0600
  temp file, fsync, rename, directory fsync) under an exclusive lock file. Reads refuse
  symlinks, files owned by another user and files with group or other bits.
- Key: 32 random bytes. `VaultKey::from_systemd` reads `$CREDENTIALS_DIRECTORY/mso-vault-key`
  (`LoadCredentialEncrypted=`, encrypted with the host key). `VaultKey::load_or_create` keeps a
  0600 key file in a directory every sandbox profile hides. Today the Bun server on the
  production host is started outside systemd (`npm run start`, parent pid 1), so the Rust
  binary should ship as a systemd user unit to get `LoadCredentialEncrypted=`.
- Memory: keys and decrypted values are `zeroize`d on drop; errors never carry a value.
- Metadata (provider, label, scope, revision) stays readable for the UI; values are only
  decrypted inside the operation that uses them.
- Not built yet: the importer from the current JSON stores. It comes with the port of the
  integration store, and running it needs the owner's yes (section 6).

Crates: `chacha20poly1305`, `getrandom`, `zeroize`, `base64`, `serde`, `serde_json`, `libc`.

Honest limit: a same-uid process outside the sandbox (for example an SSH login as the owner)
can still read the key file. Encryption at rest protects copies (backups, zip exports, sync,
git). The boundary against agents is the sandbox. A later, optional step moves the vault to a
separate system user with a broker socket; that needs root once.

## 5. Order of work

| Port stage | Work | Status |
|---|---|---|
| 0 (parent task) | Workspace, `cargo deny` policy | Draft PR |
| 2 Auth, OAuth, MCP | `mso-credential-policy`, `mso-vault` | Crates written and tested |
| 2 Auth, OAuth, MCP | Per-token grants, git credential helper, store importer | Not started |
| 3 Host operations | `mso-sandbox` | Binary written and tested |
| 3 Host operations | Exec, jobs, PTY spawn through `mso-sandbox`; `harden_current_process()` at start-up | Not started |
| Cutover | Import existing stores into the vault, switch children to the sandbox, rotate secrets | Needs the owner's yes |

## 6. Steps that need the owner's yes

1. Import the stores into the vault. A 0600 backup of each JSON file stays under
   `~/.mso/private/backups/` until the vault is verified; then the plain files are removed.
2. Turn the agent profile on (fail closed).
3. Rotate every secret in section 2 that was readable (provider tokens, `OS_SESSION_SECRET`,
   login password, browser secret, agent token, outbound A2A tokens, channel tokens).
4. Optional: separate system user for the vault.

Rollback: the JSON backups and the owner profile's `--allow-unconfined`. The agent profile has
no off switch through MCP.

## 7. Tests

`cargo test -p mso-credential-policy -p mso-vault -p mso-sandbox` (39 tests on 2026-12-21).

- Policy: secret names and values from `child-env.test.ts` and the audit, the path rules of
  `path-credentials.ts`, both sandbox profiles, shell start-up file sanitizing.
- Vault: round trip, no plaintext on disk, 0600/0700 modes, wrong key, swapped and
  rolled-back records, unsafe file refused (group bits, symlink), key file reuse, 8 concurrent
  writers, invalid ids.
- Sandbox (runs the binary on a synthetic home): hidden paths per profile, `~/.ssh` readable
  for agents, sanitized `.bashrc`, environment without secrets, private `/proc`, exit codes and
  signals, no stray background processes, argument errors. Where the kernel refuses
  unprivileged user namespaces (some CI runners), these tests check that the agent profile
  refuses to run and skip the rest. One test lowers `max_user_namespaces` to 0 and checks that
  the agent profile exits with 125 while the owner opt-out still runs.
