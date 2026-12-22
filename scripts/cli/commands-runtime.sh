#!/usr/bin/env bash
# Agent/provider/gateway/browser/managed-app/terminal commands.
# Usage variables are defined by scripts/cli/commands.sh before this sourced handler runs.
# shellcheck disable=SC2154
mso_cmd_runtime() {
  local cmd="$1"; shift || true
case "$cmd" in
  agent|chat) run_agent "$@" ;;
  run) run_agent_run "$@" ;;
  session) run_agent_session "$@" ;;
  model) run_model_setup "$@" ;;
  setup) run_onboard "${1-}" ;;
  onboard) run_onboard "${1-}" ;;
  integrations) run_integrations "$@" ;;
  channels) source "$ROOT/scripts/cli/channels.sh"; run_channels "$@" ;;
  agent-groups) source "$ROOT/scripts/cli/agent-groups.sh"; run_agent_groups "$@" ;;
  flow) source "$ROOT/scripts/cli/flows.sh"; run_flow "$@" ;;
  workflow) source "$ROOT/scripts/cli/workflows.sh"; run_workflow "$@" ;;
  provider|providers) run_provider "$@" ;;

  # ── local/public gateway + browser launcher ───────────────────────────────
  gateway) local_url="$(gateway_local_url)"; MSO_GATEWAY_ROOT="$ROOT" MSO_GATEWAY_ENV="$ENVF" MSO_GATEWAY_LOCAL_URL="$local_url" "$ROOT/scripts/mso-gateway" "$@" ;;
  domain) source "$ROOT/scripts/cli/domains.sh"; run_domains "$@" ;;
  heartbeat) MSO_GATEWAY_ROOT="$ROOT" MSO_GATEWAY_ENV="$ENVF" "$ROOT/scripts/mso-heartbeat" "$@" ;;
  web)     local_url="$(gateway_local_url)"; MSO_GATEWAY_ROOT="$ROOT" MSO_GATEWAY_ENV="$ENVF" MSO_GATEWAY_LOCAL_URL="$local_url" "$ROOT/scripts/mso-gateway" web "$@" ;;

  # ── camoufox (the real browser the Browser app drives) ────────────────────
  camoufox)
    case "${1:-status}" in
      status)  jget "/api/v1/camoufox/service" ;;
      start)   jpost "/api/v1/camoufox/service" '{"action":"start"}' ;;
      stop)    jpost "/api/v1/camoufox/service" '{"action":"stop"}' ;;
      session) jget "/api/v1/camoufox/session" ;;
      *) die "usage: mso $U_camoufox" ;;
    esac ;;

  # ── bot desktop containers (owned by grokbot; MSO only observes + powers) ─
  # Every subcommand is one fixed call with a fixed body. There is no `exec` verb
  # and no passthrough: MSO never relays a bot command. The container id is checked
  # locally as well as server-side; the check assigns rather than echoes because
  # `die` inside `$( )` would only kill the subshell and leave an empty argument.
  desktop)
    sub="${1:-status}"; shift || true
    case "$sub" in
      containers) jget "/api/v1/desktop/containers" ;;
      status)
        jget "/api/v1/desktop/containers" | jq -r '
          if (.containers | length) == 0 then "no bot desktop containers (label grokbot.desktop=1)"
          else
            (["ID", "NAME", "STATE", "USER", "BOT", "PORTS"] | @tsv),
            (.containers[] | [
              .id, .name, .state, (.labels.user // "-"), (.labels.bot // "-"), (.ports // "-")
            ] | @tsv)
          end' | { if command -v column >/dev/null 2>&1; then column -t -s "$(printf '\t')"; else cat; fi; } ;;
      screenshot)
        c="${1-}"; [ -n "$c" ] || die "usage: mso $U_desktop"
        [[ $c =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || die "invalid container id: $c"
        reqraw "$B/api/v1/desktop/screenshot?container=$(enc "$c")&screen=$(enc "${2:-99}")"; exit 0 ;;
      start|stop|restart)
        c="${1-}"; [ -n "$c" ] || die "usage: mso $U_desktop"
        [[ $c =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || die "invalid container id: $c"
        jpost "/api/v1/desktop/lifecycle" "$(jq -nc --arg c "$c" --arg a "$sub" '{container:$c,action:$a}')" ;;
      logs)
        c="${1-}"; [ -n "$c" ] || die "usage: mso $U_desktop"
        [[ $c =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || die "invalid container id: $c"
        jpost "/api/v1/desktop/lifecycle" \
          "$(jq -nc --arg c "$c" --argjson n "${2:-80}" '{container:$c,action:"logs",lines:$n}')" \
          | jq -r '.logs[]?' ;;
      *) die "usage: mso $U_desktop" ;;
    esac ;;

  # ── managed apps (hermes, openclaw…) ─────────────────────────────────────
  apps) jget "/api/v1/apps" ;;
  mapp)
    source "$ROOT/scripts/cli/managed-apps.sh"
    sub="${1:-list}"; shift || true
    case "$sub" in
      catalog) jget "/api/v1/app-catalog" ;;
      features) jget "/api/v1/features" ;;
      feature-asset) reqraw "$B/api/v1/features/$(enc "${1:?id}")/asset/${2:?path}"; exit 0 ;;
      shell-list) jget "/api/v1/shell-apps" ;;
      shell-save) shell_input="${1:?JSON or @file required}"; if [ "${shell_input:0:1}" = "@" ]; then shell_input=$(cat -- "${shell_input:1}"); fi; jpost "/api/v1/shell-apps" "$shell_input" ;;
      shell-domain) jget "/api/v1/shell-apps/$(enc "${1:?id}")/domain" ;;
      shell-domain-save) shell_input="${2:?JSON or @file required}"; if [ "${shell_input:0:1}" = "@" ]; then shell_input=$(cat -- "${shell_input:1}"); fi; jpost "/api/v1/shell-apps/$(enc "${1:?id}")/domain" "$shell_input" ;;
      list)    jget "/api/v1/managed-apps" ;;
      discover) jget "/api/v1/managed-apps/discover" ;;
      probe)   shell_input="${1:?JSON or @file required}"; if [ "${shell_input:0:1}" = "@" ]; then shell_input=$(cat -- "${shell_input:1}"); fi; jpost "/api/v1/managed-apps/probe" "$shell_input" ;;
      tunnels) jget "/api/v1/managed-apps/tunnels" ;;
      tunnel-save) shell_input="${1:?JSON or @file required}"; if [ "${shell_input:0:1}" = "@" ]; then shell_input=$(cat -- "${shell_input:1}"); fi; jpost "/api/v1/managed-apps/tunnels" "$shell_input" ;;
      show)    jget "/api/v1/managed-apps/$(enc "${1:?id}")" ;;
      preflight) jget "/api/v1/managed-apps/$(enc "${1:?id}")/preflight" ;;
      logs)    jget "/api/v1/managed-apps/$(enc "${1:?id}")/logs" ;;
      backups) jget "/api/v1/managed-apps/$(enc "${1:?id}")/backups" ;;
      jobs)    jget "/api/v1/managed-apps/$(enc "${1:?id}")/jobs" ;;
      job)     jget "/api/v1/managed-apps/$(enc "${1:?id}")/jobs/$(enc "${2:?jobId}")" ;;
      # Cached result only. The live probe is `update <id> check` (POST), gated.
      pending) jget "/api/v1/managed-apps/$(enc "${1:?id}")/update" ;;
      install) jpost "/api/v1/managed-apps/$(enc "${1:?id}")/install" "$(kv_args "${@:2}")" ;;
      enable) mso_mapp_enable "$@" ;;
      start|stop|restart) mso_mapp_lifecycle "$sub" "$@" ;;
      update)  jpost "/api/v1/managed-apps/$(enc "${1:?id}")/update"  "$(kv_args "${@:2}")" ;;
      # start|stop|restart|backup — MANAGED_APP_ACTIONS in lib/managed-apps/types.ts.
      power)   [ -n "${2-}" ] || die "usage: mso mapp power <id> <start|stop|restart|backup>"
               jpost "/api/v1/managed-apps/$(enc "${1:?id}")" "$(jq -n --arg a "$2" '{action:$a}')" ;;
      cancel)  [ -n "${2-}" ] || die "usage: mso mapp cancel <id> <jobId>"
               jdel "/api/v1/managed-apps/$(enc "${1:?id}")/jobs/$(enc "$2")" ;;
      *) die "usage: mso $U_mapp" ;;
    esac ;;

  # ── terminal ─────────────────────────────────────────────────────────────
  term)
    sub="${1:-open}"; shift || true
    case "$sub" in
      # cols/rows are required by the route; a CLI has no viewport, so default to
      # the real terminal's size when there is one and 120x30 when piped.
      open)   jpost "/api/v1/term/open" "$(jq -n --arg c "${1-}" \
                --argjson x "${2:-$(tput cols 2>/dev/null || echo 120)}" \
                --argjson y "${3:-$(tput lines 2>/dev/null || echo 30)}" \
                '{cwd:$c,cols:$x,rows:$y}')" ;;
      input)  jpost "/api/v1/term/input" "$(jq -n --arg i "${1:?id}" --arg d "${2:?text}" '{id:$i,data:$d}')" ;;
      resize) jpost "/api/v1/term/resize" "$(jq -n --arg i "${1:?id}" --argjson c "${2:?cols}" --argjson r "${3:?rows}" '{id:$i,cols:$c,rows:$r}')" ;;
      stream) reqraw -N "$B/api/v1/term/stream?id=$(enc "${1:?id}")"; exit 0 ;;
      close)  jpost "/api/v1/term/close" "$(jq -n --arg i "${1:?id}" '{id:$i}')" ;;
      *) die "usage: mso $U_term" ;;
    esac ;;
  *) die "internal CLI routing error: $cmd reached the wrong command family" ;;
esac
}
