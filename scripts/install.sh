#!/usr/bin/env bash
trap 'rc=$?; trap - EXIT; [ -z "${TMP_INSTALLER:-}" ] || rm -f "$TMP_INSTALLER"; [ -z "${TMP_PLATFORM:-}" ] || rm -f "$TMP_PLATFORM"; if [ "$rc" -eq 0 ]; then printf "mso installer bootstrap ended before verified-core handoff; retry the download.\n" >&2; exit 97; fi; exit "$rc"' EXIT
# MSO installer bootstrap: every payload comes from the pinned RELEASE_COMMIT and
# must match its digest. macOS/Termux run verified compatibility bootstraps first.
set -Eeuo pipefail
umask 077
# BEGIN release pin (rust-shell: cargo run -p mso-release -- pin <tag>)
RELEASE_TAG="v0.3.0"
RELEASE_COMMIT="786722676e8500e7143f068e33e22f9b5f3ed86d"
CORE_SHA256="02870560ab504d5dadb7389e012f8800f8cdd8aa698683f421d78a5ad26570f8"
MACOS_SHA256="668ec3c8bbf3ee36dc2ae70952c3ba43c6f73ebc3acd6956fa4be2f65a076bfe"
TERMUX_SHA256="39049a610b3577e398c789f8c88093c3200f5b979d917e27078693fbca158600"
# END release pin
RAW_BASE="${MSO_INSTALL_RAW_BASE:-https://raw.githubusercontent.com/rahmanef63/mso/$RELEASE_COMMIT/scripts}"
CORE_URL="${MSO_INSTALL_CORE_URL:-$RAW_BASE/install-core.sh}"
CORE_EOF='# MSO_INSTALLER_CORE_EOF'
TMP_INSTALLER=''
TMP_PLATFORM=''

fail() { printf 'mso installer bootstrap: %s\n' "$*" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || fail 'curl is required.'
[ -z "${MSO_INSTALL_CORE_URL:-}" ] || CORE_SHA256="${MSO_INSTALL_CORE_SHA256:-}"
[ -n "$CORE_SHA256" ] || fail 'MSO_INSTALL_CORE_URL needs MSO_INSTALL_CORE_SHA256.'

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail 'sha256sum or shasum is required to verify installer payloads.'
  fi
}

run_platform_bootstrap() {
  local name="$1" expected="$2" url="$RAW_BASE/$1"
  shift 2
  TMP_PLATFORM="$(mktemp "${TMPDIR:-/tmp}/mso-platform.XXXXXX")"
  curl -fsSL --retry 3 --retry-delay 1 --connect-timeout 15 --max-time 180 "$url" -o "$TMP_PLATFORM" \
    || fail "$name download failed."
  [ "$(sha256_file "$TMP_PLATFORM")" = "$expected" ] || fail "$name hash mismatch; refusing to run it."
  bash -n "$TMP_PLATFORM" || fail "$name failed shell syntax validation."

  trap - EXIT
  set +e
  bash "$TMP_PLATFORM" "$@"
  local rc=$?
  set -e
  rm -f "$TMP_PLATFORM"
  TMP_PLATFORM=''
  exit "$rc"
}

printf 'mso installer: release %s (%.7s)\n' "$RELEASE_TAG" "$RELEASE_COMMIT" >&2
case "$(uname -s 2>/dev/null || printf unknown)" in
  Darwin)
    run_platform_bootstrap install-macos.sh "$MACOS_SHA256" "$@"
    ;;
  Linux)
    case "${PREFIX:-}" in
      */com.termux/files/usr)
        export MSO_TERMUX_REF="${MSO_TERMUX_REF:-$RELEASE_COMMIT}"
        [ -n "${MSO_TERMUX_INSTALL_URL:-}" ] || export MSO_TERMUX_INSTALL_URL="$CORE_URL" MSO_TERMUX_INSTALL_SHA256="$CORE_SHA256"
        run_platform_bootstrap install-termux.sh "$TERMUX_SHA256" "$@"
        ;;
    esac
    ;;
  MINGW*|MSYS*|CYGWIN*)
    printf '%s\n' 'MSO on Windows uses WSL2. Open PowerShell and run:'
    printf '%s\n' "iwr -useb $RAW_BASE/install-windows.ps1 | iex"
    exit 64
    ;;
esac

TMP_INSTALLER="$(mktemp "${TMPDIR:-/tmp}/mso-install-core.XXXXXX")"
curl -fsSL --retry 3 --retry-delay 1 --connect-timeout 15 --max-time 180 \
  "$CORE_URL" -o "$TMP_INSTALLER" || fail 'installer payload download failed.'

[ "$(wc -c <"$TMP_INSTALLER")" -ge 20000 ] || fail 'installer payload is unexpectedly short; refusing partial execution.'
[ "$(tail -n 1 "$TMP_INSTALLER")" = "$CORE_EOF" ] || fail 'installer payload is incomplete; EOF marker missing.'
ACTUAL_SHA="$(sha256_file "$TMP_INSTALLER")"
[ "$ACTUAL_SHA" = "$CORE_SHA256" ] || fail 'installer payload hash mismatch; refusing to run it.'
bash -n "$TMP_INSTALLER" || fail 'installer payload failed shell syntax validation.'

# Atomic fd handoff. --ref or MSO_REF opts out of the release pin.
export MSO_REF="${MSO_REF:-$RELEASE_COMMIT}"
exec 3<"$TMP_INSTALLER"
rm -f "$TMP_INSTALLER"
TMP_INSTALLER=''
exec bash /proc/self/fd/3 "$@"
