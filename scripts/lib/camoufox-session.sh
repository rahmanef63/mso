#!/usr/bin/env bash
# Profile selection and the idle stop for scripts/camoufox-vnc-service.
# Sourced; callers run under `set -euo pipefail`.

CAMOUFOX_DEFAULT_PROFILE_NAME="linkedin"

# Prints "<profile dir>\t<snapshot dir>" for CAMOUFOX_PROFILE_NAME (default `linkedin`).
# The name becomes a path segment, so anything outside [a-z0-9_-] is refused rather than
# normalised: a stray `../` here would point the launcher at another profile's cookies.
# The default name keeps the original paths so an existing install sees no change.
camoufox_resolve_profile() {
  local name="${CAMOUFOX_PROFILE_NAME:-$CAMOUFOX_DEFAULT_PROFILE_NAME}"
  local root="${CAMOUFOX_PROFILE_ROOT:-$HOME/.local/share/camoufox/profiles}"
  local state="$HOME/.local/state/camoufox"
  if ! [[ "$name" =~ ^[a-z0-9][a-z0-9_-]{0,31}$ ]]; then
    echo "camoufox-vnc: refusing profile name '$name' (use 1-32 of a-z 0-9 _ -)" >&2
    return 1
  fi
  local profile="${CAMOUFOX_PROFILE:-$root/$name}"
  local snapshots="$state/session-backup"
  [ "$name" = "$CAMOUFOX_DEFAULT_PROFILE_NAME" ] || snapshots="$state/session-backup-$name"
  printf '%s\t%s\n' "$profile" "${CAMOUFOX_SNAPSHOT_DIR:-$snapshots}"
}

# Established TCP connections to the loopback websockify port. Every Browser app viewer
# holds one WebSocket there for as long as the window is open, so zero means nobody is
# looking. Fails (non-zero) when `ss` cannot answer, which the watcher treats as "in use".
camoufox_viewer_count() {
  local out
  out="$(ss -Htn state established "( sport = :$1 )" 2>/dev/null)" || return 1
  if [ -z "$out" ]; then echo 0; else printf '%s\n' "$out" | wc -l; fi
}

# Sends TERM to <pid> once no viewer has been connected for <idle_sec>, sampled every
# <interval_sec>. A single sample with a viewer resets the clock. RuntimeMaxSec on the unit
# remains the hard lease; this only ends a session that nobody is watching sooner.
camoufox_idle_watch() {
  local port="$1" limit="$2" interval="$3" target="$4" idle=0 count
  while sleep "$interval"; do
    if count="$(camoufox_viewer_count "$port")" && [ "$count" -eq 0 ]; then
      idle=$((idle + interval))
    else
      idle=0
    fi
    if [ "$idle" -ge "$limit" ]; then
      echo "camoufox-vnc: no viewer for ${idle}s, stopping (CAMOUFOX_IDLE_STOP_SEC=${limit})" >&2
      kill -TERM "$target" 2>/dev/null || true
      return 0
    fi
  done
}
