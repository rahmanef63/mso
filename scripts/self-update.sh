#!/usr/bin/env bash
# self-update.sh — inner pull/verify/build/restart stage. All public update entry points
# go through scripts/mso-service-update first so checkout runtime inventory/locks are enforced.
#
# RUN BY systemd-run --user, NOT by mso.service (lib/host/self-update.ts explains
# why: replacing mso.service kills that service's whole cgroup, so an updater child
# would die mid-build with .next already deleted). The user unit survives, signals
# mso.service's same-UID MainPID, and Restart=always starts the freshly-built app.
#
# Order is the same load-bearing order as scripts/ship.sh, with ONE addition: the
# out-of-tree verification. ship.sh is run by a human who is watching; this is run by
# an operator who pressed a button and walked away, so a commit that does not compile
# must be found BEFORE `next build` deletes the .next the live service is serving
# from. That build is unrecoverable in place — there is no old .next to put back.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || exit 1
cd "$ROOT" || exit 1
# shellcheck source=scripts/lib/update-git-authority.sh
. "$ROOT/scripts/lib/update-git-authority.sh"
# shellcheck source=scripts/lib/update-remote-authority.sh
. "$ROOT/scripts/lib/update-remote-authority.sh"
# shellcheck source=scripts/lib/promote-build.sh
. "$ROOT/scripts/lib/promote-build.sh"

LOG="${MSO_UPDATE_LOG:-$HOME/.mso/self-update.log}"
mkdir -p "$(dirname "$LOG")"
# Truncate, then take over both streams: the panel polls this file, and a log that
# grew forever would eventually be the biggest thing in ~/.mso.
exec >"$LOG" 2>&1

# systemd hands a unit /usr/local/sbin:…:/usr/bin and nothing else. bun lives in
# ~/.bun/bin and cargo lives in ~/.cargo/bin — include both so Rust + Svelte builds succeed.
export PATH="$HOME/.bun/bin:$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
export NO_COLOR=1 TERM=dumb

step() { printf '\n[%s] == %s\n' "$(date -Is)" "$*"; }
die()  { printf '\n[%s] FAILED: %s\n' "$(date -Is)" "$*"; printf 'verify the deployment with mso update status.\n'; exit 1; }

REBUILD_ONLY=0
SHIP_FINALIZE=0
CHANNEL=main
while [ $# -gt 0 ]; do
  case "$1" in
    --rebuild-only) REBUILD_ONLY=1 ;;
    --ship-finalize) REBUILD_ONLY=1; SHIP_FINALIZE=1 ;;
    # The ONLY channel input: a two-word enum. The ref is resolved below from the
    # repository itself, so no caller can point an unattended restart elsewhere.
    --channel=stable) CHANNEL=stable ;;
    --channel=main) CHANNEL=main ;;
    *) die "unknown mode: ${1:-}" ;;
  esac
  shift
done

step "self-update starting (rebuild-only=$REBUILD_ONLY, ship-finalize=$SHIP_FINALIZE, channel=$CHANNEL)"
HEAD_SHA="$(git rev-parse HEAD 2>/dev/null || true)"
[ -n "$HEAD_SHA" ] || die "could not read checkout HEAD"
CURRENT_BRANCH="$(git branch --show-current 2>/dev/null || true)"
# Both channels still require the branch checkout: a tag checkout is not requested,
# and a detached HEAD cannot be fast-forwarded by the next release.
[ "$CURRENT_BRANCH" = main ] || die "updates require checkout to be on main (current: ${CURRENT_BRANCH:-detached HEAD, a pinned release}). For a pinned release, re-run the one-line installer"
printf 'at %s\n' "${HEAD_SHA:0:7}"

if [ "$SHIP_FINALIZE" -eq 1 ]; then
  EXPECTED_SHA="${MSO_EXPECTED_SHA:-}"
  [ "${#EXPECTED_SHA}" -eq 40 ] \
    || die "ship finalizer requires an exact 40-character MSO_EXPECTED_SHA"
  case "$EXPECTED_SHA" in
    *[!0-9a-f]*) die "ship finalizer requires an exact 40-character MSO_EXPECTED_SHA" ;;
  esac
  [ "$HEAD_SHA" = "$EXPECTED_SHA" ] || die "checkout HEAD changed after the release gates"
  [ "$(git rev-parse origin/main 2>/dev/null || true)" = "$EXPECTED_SHA" ] \
    || die "origin/main no longer matches the release SHA"
  [ -z "$(git status --porcelain)" ] \
    || die "checkout changed after verification; refusing to build uncommitted bytes"
fi

# Both modes skip the pull and normal install. Verification copies the checkout's
# UI dependencies, which may still match the previous revision after a failed update.
if [ "$REBUILD_ONLY" -eq 1 ]; then
  [ -f "$ROOT/frontend/svelte/bun.lock" ] || die "missing Svelte lockfile for rebuild"
  step "installing frozen Svelte dependencies before rebuild"
  (cd "$ROOT/frontend/svelte" && bun install --frozen-lockfile) \
    || die "Svelte UI bun install --frozen-lockfile failed"
fi

if [ "$REBUILD_ONLY" -eq 0 ]; then
  # Fetch BEFORE resolving: a release tag pushed since the last run is exactly what
  # the stable channel is supposed to notice. `--tags` also fills the tag list for a
  # later channel switch without a second network round trip.
  step "fetching origin/main and release tags"
  update_git_fetch_origin "$ROOT" main --tags || die "could not reach the remote"

  step "resolving $CHANNEL channel target"
  TARGET="$(update_git_resolve_target "$ROOT" "$CHANNEL")" \
    || die "could not resolve the $CHANNEL channel target"
  # Re-validate at the use site. The ref came from this repository, but it becomes
  # argv on the next line, so the allowlist is applied exactly where it is consumed.
  case "$TARGET" in
    origin/main) ;;
    *) printf '%s\n' "$TARGET" | grep -Eq '^v?[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$' \
         || die "resolved update target is not an allowed ref: $TARGET" ;;
  esac
  # The unattended path pins the commit its pre-flight inspected, because that is
  # the only run where nobody read the incoming diff before it was applied.
  if [ -n "${MSO_AUTO_TARGET_SHA:-}" ]; then
    [[ "$MSO_AUTO_TARGET_SHA" =~ ^[0-9a-f]{40}$ ]] \
      || die "MSO_AUTO_TARGET_SHA must be a full 40-character commit sha"
    [ "$(git rev-parse "$TARGET^{commit}" 2>/dev/null || true)" = "$MSO_AUTO_TARGET_SHA" ] \
      || die "the $CHANNEL target moved after the pre-flight decision; refusing an unattended build of an unreviewed commit"
  fi

  step "verifying remote authority / fast-forwarding to $TARGET"
  read -r RELATION AHEAD_COUNT BEHIND_COUNT < <(update_git_relation_to "$ROOT" "$TARGET") \
    || die "could not compare checkout with $TARGET"
  case "$RELATION" in
    exact) ;;
    ahead)
      git log --format='  %h  %s' -5 "$TARGET..HEAD" || true
      die "local main is ahead of $TARGET by $AHEAD_COUNT commit(s); refusing to deploy unpushed code. Next: run \`git push origin main\` (publish) or \`mso update reconcile\` (archive to rescue/* and fast-forward)" ;;
    diverged)
      # A tag that is not an ancestor of HEAD is a release line the checkout left
      # behind. Deploying it would mean force-moving history, which an unattended
      # run must never do.
      git merge-base --is-ancestor HEAD "$TARGET" \
        || die "HEAD is not an ancestor of $TARGET; reconcile first (mso update reconcile) instead of force-checking out a release"
      die "local main has diverged from $TARGET (ahead $AHEAD_COUNT, behind $BEHIND_COUNT); reconcile first" ;;
    behind)
      git merge-base --is-ancestor HEAD "$TARGET" \
        || die "HEAD is not an ancestor of $TARGET; reconcile first (mso update reconcile) instead of force-checking out a release"
      git merge --ff-only "$TARGET" || die "cannot fast-forward to $TARGET" ;;
    *) die "unknown Git authority state" ;;
  esac
  read -r RELATION AHEAD_COUNT BEHIND_COUNT < <(update_git_relation_to "$ROOT" "$TARGET") \
    || die "could not re-check $TARGET after fast-forward"
  [ "$RELATION" = exact ] || die "checkout does not exactly match $TARGET after update"
  git log -1 --format='now at %h — %s'

  step "installing dependencies"
  # Cheap when nothing changed (~250ms), and a pulled commit may have moved a
  # dependency. node-pty is in trustedDependencies, so its native build runs here.
  bun install --frozen-lockfile || die "bun install --frozen-lockfile failed"
  # The UI has its own lockfile; a stale tree would fail verification or ship old code.
  [ ! -f "$ROOT/frontend/svelte/bun.lock" ] || (cd "$ROOT/frontend/svelte" && bun install --frozen-lockfile) || die "Svelte UI bun install --frozen-lockfile failed"
  node -e "require('node-pty')" || die "node-pty did not load after install — terminal/PTY routes require it"
fi

STAGED_SVELTE="$ROOT/frontend/svelte/.build-staged"
rm -rf "$STAGED_SVELTE"
BUILD_HEAD="$(git rev-parse --verify HEAD)" || die "cannot identify update checkout"
BUILD_SHA="$(git rev-parse --short "$BUILD_HEAD")" || die "cannot identify build revision"

if [ "$SHIP_FINALIZE" -eq 1 ]; then
  step "using the exact commit already proven by the pre-push out-of-tree build"
  [ "$(git rev-parse HEAD)" = "$EXPECTED_SHA" ] && [ -z "$(git status --porcelain)" ] \
    || die "checkout moved before the in-place build"
else
  step "verifying compile + browser release gates out-of-tree (staging verified Svelte 5 build)"
  if ! NEXT_PUBLIC_COMMIT_SHA="$BUILD_SHA" MSO_EXPORT_SVELTE_DIR="$STAGED_SVELTE" MSO_E2E_JOBS="${MSO_E2E_JOBS:-2}" bash scripts/verify-build.sh; then
    rm -rf "$STAGED_SVELTE"
    die "out-of-tree verification failed at the stage shown above — nothing was deployed"
  fi
fi

if command -v cargo >/dev/null 2>&1 && [ -f "$ROOT/rust-shell/Cargo.toml" ]; then
  step "building Rust shell host binary (mso-shell-host)"
  (cd "$ROOT/rust-shell" && cargo build --locked --release --target-dir target --bin mso-shell-host) || die "Rust shell build failed"
fi

if promote_staged_svelte_build "$ROOT" "$STAGED_SVELTE"; then
  step "promoted verified Svelte 5 artifact atomically (skipped duplicate build)"
else
  step "building Svelte 5 bundle in place"
  NEXT_PUBLIC_COMMIT_SHA="$BUILD_SHA" bun run svelte:build || die "in-place Svelte build failed — check the build output above and disk space"
fi

printf '{"buildSha":"%s","buildId":"%s"}\n' "$BUILD_SHA" "$BUILD_SHA" > "$ROOT/frontend/svelte/build/build-meta.json"

step "restarting mso.service (same-user signal; no sudo)"
# mso.service runs as the owner and has Restart=always. Signalling its MainPID is
# therefore the least-privilege equivalent of `systemctl restart`: systemd cleans
# the rest of that service cgroup and starts it again, while this updater lives in a
# separate USER-manager cgroup and survives. Verify the uid before signalling so a
# hand-edited unit can never turn this into a cross-user kill.
RESTART_POLICY="$(systemctl show -p Restart --value mso.service 2>/dev/null || true)"
[ -n "$RESTART_POLICY" ] && [ "$RESTART_POLICY" != "no" ] \
  || die "mso.service has no automatic restart policy"
OLD_PID="$(systemctl show -p MainPID --value mso.service 2>/dev/null || true)"
case "$OLD_PID" in
  ""|*[!0-9]*) die "could not read mso.service MainPID" ;;
esac
[ "$OLD_PID" -gt 1 ] || die "mso.service has no running MainPID"
SELF_UID="$(id -u)"
PID_UID="$(stat -c %u "/proc/$OLD_PID" 2>/dev/null || true)"
[ "$PID_UID" = "$SELF_UID" ] || die "mso.service MainPID $OLD_PID belongs to uid ${PID_UID:-unknown}, not $SELF_UID"
kill -TERM "$OLD_PID" || die "could not signal mso.service MainPID $OLD_PID"

# Bounded wait for systemd TimeoutStopSec draining before Restart=always brings up the new PID.
RESTART_WAIT_SECONDS="${MSO_SERVICE_RESTART_WAIT_SECONDS:-120}"
case "$RESTART_WAIT_SECONDS" in
  ""|*[!0-9]*) die "MSO_SERVICE_RESTART_WAIT_SECONDS must be an integer from 30 to 300" ;;
esac
[ "$RESTART_WAIT_SECONDS" -ge 30 ] && [ "$RESTART_WAIT_SECONDS" -le 300 ] \
  || die "MSO_SERVICE_RESTART_WAIT_SECONDS must be an integer from 30 to 300"
RESTART_DEADLINE=$((SECONDS + RESTART_WAIT_SECONDS))
NEW_PID=""
while [ "$SECONDS" -lt "$RESTART_DEADLINE" ]; do
  CANDIDATE="$(systemctl show -p MainPID --value mso.service 2>/dev/null || true)"
  case "$CANDIDATE" in
    ""|*[!0-9]*) ;;
    *)
      if [ "$CANDIDATE" -gt 1 ] && [ "$CANDIDATE" != "$OLD_PID" ] && systemctl is-active --quiet mso.service; then
        NEW_PID="$CANDIDATE"
        break
      fi
      ;;
  esac
  sleep 1
done
[ -n "$NEW_PID" ] \
  || die "mso.service did not return with a new MainPID within ${RESTART_WAIT_SECONDS}s; release state is unverified — inspect the system unit before retrying"
printf 'restarted %s -> %s after %ss\n' "$OLD_PID" "$NEW_PID" "$((RESTART_WAIT_SECONDS - RESTART_DEADLINE + SECONDS))"

# Verify the COMPLETE static asset graph referenced by root HTML. A healthy first
# stylesheet is insufficient: an in-place build can leave one old JS chunk missing
# while other assets still serve correctly. The helper is bounded and checks
# status + MIME for every referenced root JS/CSS asset.
SERVICE_PORT="$(systemctl show -p Environment --value mso.service 2>/dev/null \
  | tr ' ' '\n' | sed -n 's/^PORT=//p' | head -1)"
PORT="${PORT:-${SERVICE_PORT:-4005}}"
[[ "$PORT" =~ ^[0-9]{1,5}$ ]] && [ "$PORT" -gt 0 ] && [ "$PORT" -le 65535 ] || die "invalid service port"
ASSET_BASE="http://127.0.0.1:$PORT"
# MainPID becomes active before the server binds its socket. Wait for HTTP first,
# then still verify every asset; a broken asset graph must never be treated as ready.
# 60s, not 30s: MainPID appears after ~6s but root HTTP 200 measured 14.8s on an idle
# host and longer under load, so a 30s budget reported a finished deploy as FAILED.
# 60_000 is also the helper's documented ceiling (waitForServedRoot bounds 1..60000).
node scripts/check-served-assets.mjs "$ASSET_BASE" --wait-ms 60000 \
  || die "served static asset graph is inconsistent after replacement; use the supported MSO deploy/rebuild lifecycle and inspect ~/.mso/self-update.log"

[ "$(git rev-parse --verify HEAD)" = "$BUILD_HEAD" ] || die "checkout moved during the build"
curl --noproxy '*' -fsS --max-time 5 "$ASSET_BASE/api/health" 2>/dev/null \
  | jq -e --arg sha "$BUILD_HEAD" '
      select(.status == "ok" and .service == "mso") | .buildSha as $running
      | ($running | test("^[0-9a-f]{7,40}$")) and ($sha | startswith($running))
    ' >/dev/null 2>&1 \
  || die "Bun build identity does not match the expected checkout"
step "Bun build verified. The outer updater will verify Rust after gateway restoration."
printf 'INNER STAGE COMPLETE\n'
