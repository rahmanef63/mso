# MCP grant revocation and delegated writes to git's config

Two findings from the 2026-10-25 MSO audit lane, both reproduced before the fix.

## 1. A grant could not be revoked once its access record expired

`OAUTH_ACCESS_TOKEN_TTL_MS` is one hour, `REFRESH_TOKEN_TTL_MS` ninety days, and
`revokeToken(id)` locates a grant **through its access record**. `sweepMcpStore`
deleted every expired access record on the next mutation, so after an hour:

- `listTokens()` no longer showed the grant,
- `revokeToken()` returned `false` for it,
- the refresh token still minted a fresh access token on demand.

A ninety-day credential with no way to revoke it from the admin surface.

Fix: keep one tombstone per grant while a usable refresh token still points at
it. `listTokens()` already computes an `expired` status, which is the state that
was meant to be displayed. Rotations add one expired record each, so the sweep
collapses them to the newest per grant.

Reproduced in `lib/mcp/store.test.ts`: the new case failed on the old sweep and
passes on the new one.

## 2. A write-scoped bearer could rewrite git's own config

`assertDelegatedWritePath` blocked `.git` component paths and the control-plane
directories, but not `~/.gitconfig` or `~/.config/git/config`. Those files name
commands git runs (`core.fsmonitor`, `core.pager`, `core.sshCommand`,
`diff.external`, `alias.*`), and MSO spawns git itself in
`lib/host/project-experience.ts`, so a write-scoped token reached command
execution without ever leaving the write scope.

Fix: both git config locations join the control-plane list.

Reproduced in `lib/host/delegated-write.test.ts`: both new cases failed before
the fix.

## Gates

- `npx tsc --noEmit` clean
- `npx vitest run lib/host/ lib/mcp/`: 1113 passed
- `npx vitest run lib/`: see the PR body for the count at HEAD
