#!/usr/bin/env bash
# Atomic swap helper for promoting a verified staged Svelte build into place.
# Falls back cleanly if no staged artifact exists.

promote_staged_svelte_build() {
  local root="$1" staged="$2"
  local target="$root/frontend/svelte/build"
  local old="$root/frontend/svelte/build-previous"
  [ -f "$staged/index.html" ] || return 1
  rm -rf "$old"
  if [ -d "$target" ]; then
    mv "$target" "$old" || return 1
  fi
  if ! mv "$staged" "$target"; then
    [ -d "$old" ] && mv "$old" "$target" || true
    return 1
  fi
  rm -rf "$old"
  return 0
}
