#!/usr/bin/env bash
# The push gates. THIS FILE IS THE SOURCE OF TRUTH — the git hook is a one-liner
# that execs it.
#
# Why it lives here and not in .git/hooks/pre-push: a hook is untracked, so a fresh
# clone had NO gates at all, and a third-party hook installer silently
# overwrote the file — dropping the audit and build guards and re-adding a
# `check-slices.mjs` line for a script deleted on 2026-08-03, which blocks every
# push. Both failure modes were documented in CLAUDE.md, and a doc is not a control.
#
# Install (idempotent):  bash scripts/gates.sh --install
# Run by hand:           bash scripts/gates.sh
#
# A healthy run ends with BOTH of these lines. If either is missing, the wiring is
# gone — do not trust the push:
#   audit: clean at high/critical.
#   build: HEAD compiles (out-of-tree).
set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Git exports repository-local environment variables to hooks (GIT_DIR,
# GIT_WORK_TREE, GIT_INDEX_FILE, object directories, and friends). The test suite
# intentionally creates temporary Git repositories; if those variables leak into a
# child `git init`, Git can operate on THIS repository instead of the fixture.
# Locate the root first, then clear only Git's documented local env so every child
# Git process discovers the repository from its own cwd.
while IFS= read -r git_local_var; do
  [ -n "$git_local_var" ] && unset "$git_local_var"
done < <(git rev-parse --local-env-vars 2>/dev/null || true)

if [ "${1-}" = "--install" ]; then
  HOOK="$(git rev-parse --git-path hooks/pre-push)"
  mkdir -p "$(dirname "$HOOK")"
  printf '#!/usr/bin/env bash\n# Thin shim — the gates live in scripts/gates.sh, which is committed.\nexec bash "$(git rev-parse --show-toplevel)/scripts/gates.sh"\n' > "$HOOK"
  chmod +x "$HOOK"
  echo "installed $HOOK → scripts/gates.sh"
  exit 0
fi

fail() { echo ""; echo "❌ $1 push blocked."; [ -n "${2-}" ] && echo "   $2"; exit 1; }

CURRENT_BRANCH="$(git branch --show-current 2>/dev/null || true)"
if [ "${MSO_GATE_FULL:-0}" != "1" ] && [ "${CI:-}" != "true" ] && [ -n "$CURRENT_BRANCH" ] && [ "$CURRENT_BRANCH" != "main" ] && [ "$CURRENT_BRANCH" != "master" ]; then
  SMART_RECEIPT="$(git rev-parse --git-path mso-smart-gate-verified 2>/dev/null || true)"
  SMART_KEY=""
  if [ "${MSO_GATE_NO_CACHE:-0}" != "1" ] && [ -n "$SMART_RECEIPT" ] && [ -z "$(git status --porcelain 2>/dev/null)" ]; then
    HEAD_SHA="$(git rev-parse HEAD 2>/dev/null || true)"
    SMART_HASH="$(sha256sum scripts/gates.sh scripts/run-smart-gate.mjs scripts/ci/affected.mjs 2>/dev/null | sha256sum | cut -d' ' -f1 || true)"
    if [ -n "$HEAD_SHA" ] && [ -n "$SMART_HASH" ]; then
      SMART_KEY="${HEAD_SHA}:${SMART_HASH}"
      if [ -f "$SMART_RECEIPT" ] && [ "$(cat "$SMART_RECEIPT" 2>/dev/null || true)" = "$SMART_KEY" ]; then
        echo "smart-gate: reused per-worktree receipt for unchanged clean HEAD ${HEAD_SHA:0:7} (set MSO_GATE_NO_CACHE=1 to force rerun)."
        exit 0
      fi
    fi
  fi
  echo "▶ running fast change-aware gate on feature branch '${CURRENT_BRANCH}' (set MSO_GATE_FULL=1 for full release gate)"
  node scripts/run-smart-gate.mjs --pr-fast || fail "smart gate failed." "reproduce: bun run gate:smart -- --pr-fast"
  if [ -n "$SMART_KEY" ] && [ -n "$SMART_RECEIPT" ]; then
    (umask 077 && printf '%s\n' "$SMART_KEY" > "$SMART_RECEIPT") || true
  fi
  exit 0
fi

# Fast verified path on main when origin/main..HEAD is strictly docs-only.
if [ "${MSO_GATE_FULL:-0}" != "1" ] && [ "${CI:-}" != "true" ] && { [ "$CURRENT_BRANCH" = "main" ] || [ "$CURRENT_BRANCH" = "master" ]; } \
   && [ -z "$(git status --porcelain 2>/dev/null)" ] && git rev-parse --verify -q origin/main >/dev/null 2>&1; then
  MAIN_DIFF_MODE="$(node scripts/ci/affected.mjs --range origin/main..HEAD --mode 2>/dev/null || true)"
  if [ "$MAIN_DIFF_MODE" = "docs-only" ]; then
    echo "▶ running verified docs-only gate on '${CURRENT_BRANCH}' (set MSO_GATE_FULL=1 for full release gate)"
    node scripts/run-smart-gate.mjs --docs-main --range origin/main..HEAD || fail "docs-only gate failed." "reproduce: node scripts/run-smart-gate.mjs --docs-main --range origin/main..HEAD"
    exit 0
  fi
fi

# The full gate checks the working tree and the same committed snapshot in isolation.
HEAD_SHA="$(git rev-parse --verify HEAD)" || fail "cannot resolve release HEAD."
require_snapshot() {
  local state
  state="$(git status --porcelain --untracked-files=normal)" || fail "cannot verify release tree."
  [ -z "$state" ] || fail "full gate requires a clean tree." "commit changes or run bun run verify for local edits."
  [ "$(git rev-parse --verify HEAD)" = "$HEAD_SHA" ] || fail "HEAD changed during verification."
}
require_snapshot

# Reuse a passing full-gate receipt ONLY for the exact clean HEAD SHA + unchanged gate scripts
# (prevents losing a 10-minute gate pass when an idle SSH socket drops before push transfer).
GATE_RECEIPT="$(git rev-parse --git-path mso-gate-verified 2>/dev/null || true)"
GATE_KEY=""
if [ "${CI:-}" != "true" ] && [ "${MSO_GATE_NO_CACHE:-0}" != "1" ] && [ -n "$GATE_RECEIPT" ]; then
  GATE_HASH="$(set -o pipefail; sha256sum scripts/gates.sh scripts/verify-build.sh package.json frontend/svelte/package.json | sha256sum | cut -d' ' -f1)" || GATE_HASH=""
  if [ -n "$HEAD_SHA" ] && [ -n "$GATE_HASH" ]; then
    GATE_KEY="${HEAD_SHA}:${GATE_HASH}"
    if [ -f "$GATE_RECEIPT" ] && [ "$(cat "$GATE_RECEIPT" 2>/dev/null || true)" = "$GATE_KEY" ]; then
      echo "audit: clean at high/critical."
      echo "build: HEAD compiles (out-of-tree)."
      echo "gate: reused verified full-gate receipt for unchanged clean HEAD ${HEAD_SHA:0:7} (set MSO_GATE_NO_CACHE=1 to force rerun)."
      exit 0
    fi
  fi
fi

# ── Guard 1 — typecheck + lint + test + architecture/docs/features/contrast checks.
# Standalone verify retains its change-aware Svelte path. The full gate always runs
# the Svelte suite once in the isolated, revision-checked archive below.
echo "▶ running MSO core verification"
bun run verify:core || fail "core verification failed." "reproduce: bun run verify:core"

# ── Guard 1b — changelog freshness guard (explicitly retained for direct `git push`).
# NOTE: check-slices.mjs used to run here. It and all 20 slice.json were deleted on
# 2026-08-03 (commit 844eef3) and replaced by scripts/check-features.mjs in `bun run check`.
node scripts/gen-changelog.mjs --check || fail "changelog stale — run: node scripts/gen-changelog.mjs (or use \`bun run ship\`)."

# ── Guard 1c — dependency audit, high/critical only.
# Must live HERE rather than rely on an external CI wrapper. The audit wrapper
# can skip locally, but a release gate must fail closed on missing evidence.
node scripts/audit.mjs --strict || fail "audit: high/critical advisory or incomplete registry evidence."
bun run svelte:audit:strict || fail "Svelte audit: high/critical advisory or incomplete evidence."

# ── Guard 1d — never overwrite the Svelte build served by an active checkout.
require_snapshot
MSO_GATE_BUILD_LOG="$(mktemp)"
if bash scripts/verify-build.sh --release "$HEAD_SHA" >"$MSO_GATE_BUILD_LOG" 2>&1; then
  rm -f "$MSO_GATE_BUILD_LOG"
  require_snapshot
  echo "build: HEAD compiles (out-of-tree)."
  echo "browser: required release journeys passed (synthetic stores)."
  if [ -n "$GATE_KEY" ] && [ -n "$GATE_RECEIPT" ]; then
    (umask 077 && printf '%s\n' "$GATE_KEY" > "$GATE_RECEIPT") || true
  fi
else
  tail -n 60 "$MSO_GATE_BUILD_LOG" >&2
  rm -f "$MSO_GATE_BUILD_LOG"
  fail "build or browser journey failed." "reproduce: bash scripts/verify-build.sh --release $HEAD_SHA"
fi
