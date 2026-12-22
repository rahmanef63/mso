#!/usr/bin/env bash
# Sourced by scripts/install/cli.sh right after checkout, before any slow phase.

# `mso update` only follows a checkout on branch main, while the core always checks
# out an exact commit. Return to main when main was requested or was in use before.
install_track_main() {
  [ "${REF:-}" = main ] || [ "${INSTALL_PREVIOUS_BRANCH:-}" = main ] || return 0
  [ "$(git -C "$DIR" branch --show-current)" != main ] || return 0
  if git -C "$DIR" show-ref --verify --quiet refs/heads/main &&
     ! git -C "$DIR" merge-base --is-ancestor refs/heads/main HEAD; then
    # A fresh clone's main is just origin/main, not somebody's work.
    if [ "$(git -C "$DIR" rev-parse refs/heads/main)" != "$(git -C "$DIR" rev-parse --verify --quiet refs/remotes/origin/main)" ]; then
      warn "local main has commits that are not in $REF; staying on the exact commit, so mso update is unavailable"
      return 0
    fi
  fi
  git -C "$DIR" checkout --quiet -B main HEAD || die "could not return the checkout to branch main"
  git -C "$DIR" branch --quiet --set-upstream-to=origin/main main >/dev/null 2>&1 || true
}

# An install that dies in a later phase already has a checkout and .env.local, so a
# re-run would look like an update: no pairing steps, no password hint, no onboarding.
INSTALL_PENDING_MARKER="$DIR/.git/mso-install-pending"
install_resume_pending() {
  if [ -e "$INSTALL_PENDING_MARKER" ]; then
    FRESH_INSTALL=1
    info "resuming an install that did not finish"
  elif [ "${FRESH_INSTALL:-0}" -eq 1 ]; then
    : > "$INSTALL_PENDING_MARKER"
  fi
}

install_warn_low_resources() {
  local mem_mb disk_mb
  mem_mb="$(awk '/^(MemTotal|SwapTotal):/ {kb+=$2} END {print int(kb/1024)}' /proc/meminfo 2>/dev/null || true)"
  disk_mb="$(df -Pm "$DIR" 2>/dev/null | awk 'NR==2 {print $4}')"
  if [[ "$mem_mb" =~ ^[0-9]+$ ]] && [ "$mem_mb" -lt 1400 ]; then
    warn "only ${mem_mb} MiB of RAM + swap; the build may be killed. Add swap first:"
    warn "  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile"
  fi
  if [[ "$disk_mb" =~ ^[0-9]+$ ]] && [ "$disk_mb" -lt 1024 ]; then
    warn "only ${disk_mb} MiB free under $DIR; MSO needs about 1 GiB to install and build"
  fi
}

install_track_main
install_resume_pending
install_warn_low_resources
