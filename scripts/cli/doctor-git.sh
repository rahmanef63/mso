#!/usr/bin/env bash
# Git fetch-refspec health for `mso doctor`.
#
# A per-branch fetch refspec pins ONE remote branch name. `git remote add` only
# ever writes the wildcard refspec, so a narrow one is always a leftover from
# tooling. Once its branch is deleted, every `git fetch`/`git pull` in the
# checkout dies with "fatal: couldn't find remote ref <branch>", which reads like
# a network or credential failure and blocks every agent that tries to sync.
# `git fetch origin main` still works, which is what makes this easy to miss.
# shellcheck shell=bash

doctor_narrow_fetch_refspecs() {
  git -C "${1:-${ROOT:-.}}" config --get-regexp '^remote\..*\.fetch$' 2>/dev/null \
    | grep -vE '^remote\..*\.fetch \+?refs/heads/\*:refs/remotes/[^/*]+/\*$' || true
}

# Branch names behind the narrow refspecs, for a detail line an operator can act on.
doctor_narrow_fetch_branches() {
  doctor_narrow_fetch_refspecs "${1:-${ROOT:-.}}" \
    | sed -n 's#.*refs/heads/\([^:]*\):.*#\1#p' | sort -u | paste -sd, -
}

# Restores the refspec `git remote add` writes. The wildcard is a superset of any
# single-branch refspec, so nothing that was fetchable becomes unreachable.
doctor_repair_fetch_refspecs() {
  local root="${1:-${ROOT:-.}}" key remote
  while read -r key; do
    [ -n "$key" ] || continue
    remote="${key#remote.}"
    remote="${remote%.fetch}"
    git -C "$root" config --unset-all "$key" || return 1
    git -C "$root" config --add "$key" "+refs/heads/*:refs/remotes/${remote}/*" || return 1
  done < <(doctor_narrow_fetch_refspecs "$root" | sed 's/[[:space:]].*//' | sort -u)
}

# Prose reporting for `mso doctor`: 0 clean, 1 broken (or unrepairable), and with
# repair=1 it rewrites the refspecs first.
doctor_report_fetch_refspecs() {
  local root="${1:-${ROOT:-.}}" repair="${2:-0}" branches
  if ! git -C "$root" rev-parse --git-dir >/dev/null 2>&1; then
    echo "  --    git fetch refspecs    (skipped: not a git checkout)"
    return 0
  fi
  branches=$(doctor_narrow_fetch_branches "$root")
  if [ -z "$branches" ]; then
    echo "  ok    git fetch refspecs"
    return 0
  fi
  if [ "$repair" = 1 ] && doctor_repair_fetch_refspecs "$root"; then
    echo "  FIXED git fetch refspecs (rewritten to refs/heads/*)"
    return 0
  fi
  printf '  FAIL  git fetch refspecs — narrow refspecs pin deleted branches (%s), so every git fetch/pull fails\n' "$branches"
  return 1
}
