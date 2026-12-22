# shellcheck shell=bash
# Transactional container replacement shared by the Docker-backed managed apps.
# Sourced, never executed. The caller sets the DOCKER array before using it.
#
# `docker rm -f` followed by `docker run` left the operator with NO application when
# the run failed (a host process on the port, a daemon error, a cancelled job). The
# old container is parked under a second name instead, and comes back on any exit
# before the replacement is accepted.

CONTAINER_PENDING=""
CONTAINER_WAS_RUNNING=0

container_exists() { "${DOCKER[@]}" container inspect "$1" >/dev/null 2>&1; }

container_running() {
  [ "$("${DOCKER[@]}" inspect --format '{{.State.Running}}' "$1" 2>/dev/null || true)" = "true" ]
}

# The container name is all that identifies "ours", so a hand-made container with
# the same name but another volume would be replaced by one with empty data.
# Refuse that before anything is pulled or stopped.
require_container_data() { # name, path inside the container, expected host dir
  container_exists "$1" || return 0
  local actual
  actual="$("${DOCKER[@]}" inspect --format "{{range .Mounts}}{{if eq .Destination \"$2\"}}{{.Source}}{{end}}{{end}}" "$1")" || return 1
  if [ -n "$actual" ] && [ "$(readlink -m -- "$actual")" = "$(readlink -m -- "$3")" ]; then return 0; fi
  echo "container '$1' keeps its data in '${actual:-the container itself}', not $3; refusing to replace it" >&2
  return 1
}

# Undo an earlier run that was killed between parking and replacing.
recover_parked_container() { # name
  if container_exists "$1.mso-previous" && ! container_exists "$1"; then
    echo "==> recovering $1 from an interrupted replacement"
    "${DOCKER[@]}" rename "$1.mso-previous" "$1"
  fi
}

begin_container_replace() { # name
  CONTAINER_WAS_RUNNING=0
  if container_exists "$1"; then
    "${DOCKER[@]}" rm -f "$1.mso-previous" >/dev/null 2>&1 || true
    if container_running "$1"; then CONTAINER_WAS_RUNNING=1; fi
    CONTAINER_PENDING="$1"
    trap rollback_container_replace EXIT
    trap 'exit 143' TERM INT HUP
    "${DOCKER[@]}" stop "$1" >/dev/null
    "${DOCKER[@]}" rename "$1" "$1.mso-previous"
  fi
}

rollback_container_replace() {
  local status=$? name="$CONTAINER_PENDING"
  CONTAINER_PENDING=""
  [ -n "$name" ] || return "$status"
  if container_exists "$name.mso-previous"; then
    "${DOCKER[@]}" rm -f "$name" >/dev/null 2>&1 || true
    "${DOCKER[@]}" rename "$name.mso-previous" "$name" >/dev/null 2>&1 || {
      echo "could not restore $name; its previous container is $name.mso-previous" >&2
      return "$status"
    }
    echo "[appdeck] step=recover Restored the previous $name container" >&2
  fi
  if [ "$CONTAINER_WAS_RUNNING" = 1 ]; then "${DOCKER[@]}" start "$name" >/dev/null 2>&1 || true; fi
  return "$status"
}

# Healthy: the previous container is no longer needed.
accept_container_replace() {
  local name="$CONTAINER_PENDING"
  CONTAINER_PENDING=""
  [ -z "$name" ] || "${DOCKER[@]}" rm -f "$name.mso-previous" >/dev/null 2>&1 || true
}

# Running but slow (a first-start migration must not be killed): keep both. The
# parked container is dropped by the next replacement.
keep_container_replace() { CONTAINER_PENDING=""; }
