# Dokploy calls that are safe to repeat

Status on 2026-12-21: the Rust client lives in `rust-shell/crates/mso-infra` with tests
against a fake Dokploy. Nothing in an install uses it yet. It replaces
`lib/infra/dokploy.ts` when the infra route group moves in step 4 of [`RUST-PORT.md`](./RUST-PORT.md);
the TypeScript client is not patched in the meantime.

## The problem in the TypeScript client

`call()` in `lib/infra/dokploy.ts` sends every request up to three times on 429, any 5xx,
a 15-second timeout or any network error, whatever the method. When Dokploy has already
accepted a create or a deploy and the proxy answers 502, or the answer is slow, the same
request goes out again.

| Operation | Endpoints | What a repeat can do today |
|---|---|---|
| `dokploy.project.ensure` | `project.create` | Two projects with the same name. Two calls at once also both create. |
| `dokploy.application.ensureGithub` | `environment.create`, `application.create` | Two environments or applications; later lookups pick the first. |
| `dokploy.domain.ensure` | `domain.create` | Two domain rows for one host. |
| `dokploy.application.deploy` | `application.deploy` | Two builds and two restarts. |
| `dokploy.application.publicEnv.upsert` | `saveEnvironment`, `application.deploy` | Two deploys, or none: when the save lands and the deploy is lost, a repeat sees "unchanged" and never deploys. |
| `dokploy.git.recover` | `saveGitProvider`, `application.deploy` | A repeat fails because the source is already `git`, so a lost deploy cannot be redone through it. |

The v1 MCP tools also advertise `idempotentHint: true` for the env upsert and project
ensure, which tells MCP clients they may repeat them freely.

## Rules in the Rust client

1. **Four kinds of request** (`OpKind`). Reads and full-value saves (`saveEnvironment`,
   `saveBuildType`, `saveGithubProvider`, `saveGitProvider`, `domain.update`) are retried.
   Creates and deploys are sent again only when nothing reached Dokploy (connection
   refused, name not resolved) or Dokploy answered 429, honouring `Retry-After` up to 10 s.
2. **Ambiguous answers are checked, not retried.** After a 5xx or timeout on a create, the
   client looks the object up by its natural key (project name, application name in the
   project, host on the application). After a deploy, it looks for a deployment id that
   was not there before. When nothing shows up, the call returns `Ambiguous` instead of
   sending again.
3. **One holder per application.** Deploys, env changes, source changes and domain changes
   for the same application run one after another inside the process.
4. **Idempotency keys.** `deploy`, the env upsert and Git recovery accept a caller key
   (`[A-Za-z0-9._:-]{8,128}`). The first result is stored in a ledger file in the private
   state directory (mode 0600, entries kept 24 hours), and a repeat with the same key
   reuses it without another write. A 2xx response confirms a queued deploy even when
   the follow-up read cannot return its id. An ambiguous deploy stays pending. Repeating
   the same key only checks for a new deployment and never issues another POST while
   the result remains uncertain. After a definite refusal the next call can retry.
5. **Env change and deploy are one intent.** The env upsert records the pending deploy
   before saving. The inferred key includes the application, variable, redeploy option
   and a fingerprint of the value. Before reusing a completed inferred key, the client
   confirms the live environment and build arguments. A rollback from A to B and back
   to A therefore saves A again.
6. **Git recovery converges.** An application that already uses the recovered HTTPS Git URL
   is not saved again. The inferred key includes the branch and only replays a completed
   recovery while the application still uses that Git source.
7. **Existing duplicates are reported, never deleted.** An ensure that finds two objects
   with one name fails with both ids.
8. **No secrets in output.** The API key is a sensitive header, `Debug` prints it as
   `<redacted>`, and errors carry only status codes and fixed text.
9. **Same address limits as Bun.** No redirects, a 1 MB response cap, and remote hosts must
   resolve to public addresses only; the connection goes to the checked address. Loopback
   Dokploy on the same host stays allowed.

Without an idempotency key, the client still never sends a deploy twice by itself. A caller
that repeats a keyless deploy after an `Ambiguous` error starts a new deploy, which is the
intended behaviour for an explicit second request.

## Known limits

- When a pending deploy is resumed, any new deployment since the baseline counts as the
  one this intent sent, including one that someone else started in between.
- Whether Dokploy rejects a second `domain.create` for the same host, and whether it merges
  two queued deploys, has not been checked against a live Dokploy. The rules above do not
  depend on either.
- Deployment logs, Git provider listing and repository listing remain in Bun until the infra
  route group moves; they are reads and need no change for idempotency.

## Tests

`cargo test -p mso-infra` runs the unit tests and `tests/dokploy_idempotent.rs`, which
starts a fake Dokploy (axum on `127.0.0.1:0`). The fake applies a request and then answers
502 or too late, refuses before applying, or throttles with `Retry-After`, and counts every
request. No test contacts a real Dokploy.
