# Contributing

MSO has one maintainer. Issues and pull requests are welcome, most of all small, focused ones.
MSO is source-available under a noncommercial licence, not OSI open source. Read
[License](#license--code-of-conduct) before you spend time on a change.

## Your first pull request

You do not need a VPS, Docker, a password or the release tools for a small fix.

1. Fork the repository and clone your fork with full history. The changelog check reads it, so do
   not use `--depth`. You need Bun >=1.4.2, Node 22.12+, 24.x or 26+, a C++ toolchain and Python 3.
2. Install and start the demo. It runs in the browser on synthetic data and calls no server:

   ```bash
   bun install --frozen-lockfile
   bun run svelte:install
   MSO_DEMO_MODE=1 bun run dev      # http://localhost:3000
   ```

3. Create a branch, make one change, and add a test when behaviour changes.
4. Run the checks that match the change:

   ```bash
   umask 077                        # some tests need private file modes
   bun run typecheck
   bun run test path/to/file.test.ts   # not "bun test", which skips the project setup
   bun run svelte:check             # only for changes under frontend/svelte
   node scripts/check-docs.mjs      # only for documentation changes
   ```

5. Commit with a conventional subject such as `fix(files): keep the folder after a rename`.
   Then regenerate the changelog, because CI rejects a pull request with a stale one:

   ```bash
   node scripts/gen-changelog.mjs
   git add docs/CHANGELOG.md && git commit -m "docs(changelog): record the change"
   ```

6. Open a **Draft** pull request. Say what you ran and what you could not run. The maintainer
   reviews it, runs the full gate and does the release. You never run `bun run ship`.

Good first changes: a wrong or unclear sentence in the docs, a missing test for existing behaviour,
an accessibility fault, or a bug you can reproduce in the demo. Open an issue first for a new
feature, a new dependency, or any change to login, file access, command execution or MCP scopes.

## Run against a real backend

`bun run dev` alone starts only the interface and reports that the MSO API is unavailable. For real
data, start the server too. It can read files and run commands as your user, so use a test machine:

```bash
cp .env.example .env.local          # set OS_LOGIN_PASSWORD and OS_SESSION_SECRET
PORT=4005 HOSTNAME=127.0.0.1 bun run start
MSO_SVELTE_API_ORIGIN=http://127.0.0.1:4005 bun run dev      # in a second terminal
```

The first login shows a device ID. Approve it once with
`node scripts/approve-device.js <deviceId> "my laptop" --role owner`. The dev server listens on all
network interfaces, so do this only on a network you trust.

## Full checks

| Command | What it covers |
|---|---|
| `bun run gate:plan` | Lists which checks apply to your diff |
| `bun run gate:smart` | Typecheck, lint, static checks and affected tests |
| `bun run svelte:e2e`, `bun run svelte:shells` | Browser suites, after `node_modules/.bin/playwright install chromium` |
| `bun run pr:local` | The full release gate on a committed branch. Needs Linux and Docker, see below |
| `bun run pr:security` | The pinned Semgrep and ShellCheck scans. Needs Docker |

`pr:local` needs the sandbox image from `bun run forge:sandbox` for the Forge tests. If you cannot
run it, leave the pull request as Draft and say so. CI runs these checks too.

`scripts/gates.sh` is the pre-push gate. Install the hook with `bash scripts/gates.sh --install`.

On a machine that serves a live MSO from the same checkout, use `mso build` to test a build.
`bun run build` refuses there, because it would replace files under the running server.

For a larger change, add a note as `docs/progress/YYYY-MM-DD-<slug>.md`. Do not edit
`docs/PROGRESS.md`, and never edit `docs/CHANGELOG.md` by hand.

## Where the CI work actually runs

The `verify` job is reproducible locally. The security workflows are only partly so:

| Workflow | Local equivalent |
| --- | --- |
| `ci.yml` `verify` | `bash scripts/gates-12.sh full` |
| `ci.yml` `native-host` (macOS/Windows) | not reproducible; needs those runners |
| `ci.yml` `dependency-watch` | `bun run audit:strict` plus `npm audit --prefix scripts/install/node-gyp --omit=dev --audit-level=high` |
| `security-core.yml` | partially: `docs/SELF-HOSTED-CI.md` lane is BLOCKED |
| `codeql.yml`, `dast.yml`, `dependency-review.yml`, `scorecard.yml`, `security-alerts.yml`, `codex-security.yml` | no local equivalent |

`bun run ci:plan` prints the repository-owned CI plan, and `bun run ci:verify --sha
"$(git rev-parse HEAD)"` runs it. The `security` and `release` profiles return **BLOCKED**
on purpose: the scanner adapters are written but not yet verified end to end, and a
blocked lane must never be reported as a pass. See
[`docs/SELF-HOSTED-CI.md`](./docs/SELF-HOSTED-CI.md) for the migration matrix and the
evidence rules.

You can still run the three scanners by hand with the exact image digests the workflows
pin. All three have been verified locally:

```bash
docker run --rm -v "$PWD:/src:ro" semgrep/semgrep@sha256:f1f7b71861c7b28b6e0f661225a2c4f58a484f5d0f182465c6d6b3b22f972ade \
  semgrep scan --metrics=off --config=p/javascript --config=p/typescript \
  --config=p/owasp-top-ten --strict --error \
  --exclude=node_modules --exclude=frontend/svelte/build --exclude=coverage /src

docker run --rm -v "$PWD:/repo" zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f \
  git --gitleaks-ignore-path /repo/.gitleaksignore /repo

docker run --rm -v "$PWD:/src:ro" ghcr.io/google/osv-scanner@sha256:8108ae94eadea5a02c9bec6e646909d5b790b44bd62d7f5b7f0b1d6d0ffc7734 \
  scan source --recursive /src
```

The `--exclude` flags are not decoration. CI scans a clean checkout; a working tree also
has `node_modules`, `frontend/svelte/build` and `coverage`, and scanning those produces findings
in third-party or generated code that CI never sees. Without them Semgrep reported
**7 findings** here and **0** with them.

Run the Gitleaks command **from the main checkout, not from a git worktree**. A worktree's
`.git` is a file pointing at the real git dir, so the scanner sees no repository and reports
`0 commits scanned` followed by `no leaks found`. That reads like a pass and proves nothing:
the same command in the main checkout scanned **1165 commits** and is the only form of the
check that means anything.

Two things these catch that the gates do not. Semgrep fails on a **parse warning** under
`--strict` even with zero findings, so a generic type argument on `await
importOriginal<...>()` in a test breaks the required check; apply the type with a cast on
its own `const` instead. Gitleaks scans all history, so a secret in an old commit fails the
check regardless of what your diff contains.

## Conventions

The current architecture is in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) and the
documentation map is [`docs/README.md`](./docs/README.md). Reviewers will hold changes to
these rules:

- vertical feature modules live under `frontend/svelte/src/lib/<module>/` and declare an
  entry in `frontend/svelte/src/lib/feature-contracts.ts`;
- hosts and shared UI primitives stay in `frontend/svelte/src/lib/shell/`; feature modules
  import them, not the other way round;
- host operations flow through `lib/host` instead of reimplementing path/process guards in
  routes or components; API routes are `app/**/route.ts` served by `lib/http/router.ts`;
- keep files small/single-purpose where practical and use the shared design tokens
  (`frontend/svelte/src/styles.css`, `DESIGN.md`) rather than new literal values;
- keep responsive/mobile behaviour first-class;
- preserve the single catch-all SvelteKit route and the History-API window routing model;
- use conventional commit subjects.

When you add/remove/rename a current capability, update the relevant current reference doc
in the same change. `scripts/check-docs.mjs` catches selected machine-verifiable drift but
cannot infer every semantic change.

## Releasing maintainer changes

Normal contributor PRs should not deploy production. The maintainer release path after a
verified merge is:

```bash
bun run ship "feat(scope): describe the verified change"
```

A Git push by itself is not deployment. See [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md).

## License & Code of Conduct

[`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) applies to everyone who takes part here.

MSO is licensed under [PolyForm Noncommercial 1.0.0](./LICENSE). It is free for noncommercial
purposes; commercial use needs a [written license](./LICENSE-EXCEPTION.md). There is no contributor
agreement. GitHub's terms place a contribution under the licence of the repository, so only submit
work you may license that way.

## Security issues

Do not open a public issue containing exploit details or secrets. Follow
[`SECURITY.md`](./SECURITY.md).
