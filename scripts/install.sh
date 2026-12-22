#!/usr/bin/env bash
trap 'if (( $? == 0 )); then echo "Stopped before verified-core handoff" >&2; exit 97; fi' EXIT
set -Eeuo pipefail
umask 077
tmp=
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

fail() { echo "mso: $*" >&2; exit 1; }
[ -z "${MSO_INSTALL_CORE_URL:-}" ] || CORE_SHA256="${MSO_INSTALL_CORE_SHA256:-}"
[ -n "$CORE_SHA256" ] || fail 'MSO_INSTALL_CORE_URL needs MSO_INSTALL_CORE_SHA256.'

fetch() {
  local sum
  curl -fsSL --retry 3 --retry-delay 1 --connect-timeout 15 --max-time 180 "$1" -o "$2"
  if command -v sha256sum >/dev/null; then
    sum=$(sha256sum <"$2")
  else
    sum=$(shasum -a 256 <"$2")
  fi
  [ "${sum%% *}" = "$3" ] || fail 'installer payload hash mismatch'
}

platform() {
  fetch "$RAW_BASE/install-$1.sh" "$tmp/os" "$2"
  shift 2
  bash -n "$tmp/os"
  bash "$tmp/os" "$@"
  cleanup
  trap - EXIT; exit 0
}

echo "mso $RELEASE_TAG. For newer checkouts use mso update or explicitly select --ref main." >&2
os=$(uname -s)
base=${TMPDIR:-/tmp}
case "$os" in
  Darwin) base=$HOME ;;
  MINGW*|MSYS*|CYGWIN*)
    printf '%s\n' 'MSO on Windows uses WSL2. Open PowerShell and run:'
    printf '%s\n' "iwr -useb $RAW_BASE/install-windows.ps1 | iex"
    exit 64
    ;;
esac
cleanup() {
  if [[ -n $tmp ]]; then
    rm -f "$tmp/core" "$tmp/os" "$tmp/run"
    rmdir "$tmp"
    tmp=
  fi
}
on_exit() {
  local rc=$?
  trap - EXIT
  cleanup
  if ((rc==0)); then echo "Stopped before verified-core handoff" >&2; exit 97; fi
  exit "$rc"
}
trap on_exit EXIT
if [[ $os = Linux && $# = 0 && -z ${MSO_REF:-} && -z ${PREFIX:-} ]]; then
  dir=${MSO_DIR:-$HOME/mso}
  service=$(systemctl show -p WorkingDirectory --value mso.service 2>/dev/null || true)
  if [[ -n $service && -d $service/.git ]]; then dir=$service; fi
  if [[ -d $dir/.git ]] && git -C "$dir" merge-base --is-ancestor "$RELEASE_COMMIT" HEAD &&
     [[ $(git -C "$dir" rev-parse HEAD) != "$RELEASE_COMMIT" ]]; then
    fail 'Newer checkout preserved. Use mso update or --ref main.'
  fi
fi
tmp=$(mktemp -d "$base/.mso.XXXXXX")
export MSO_REF="${MSO_REF:-$RELEASE_COMMIT}"
case "$os:${PREFIX:-}" in
  Linux:*/com.termux/files/usr)
    [[ ${1:-} != --ref ]] || MSO_REF=${2:?Missing ref}
    export MSO_TERMUX_REF="${MSO_TERMUX_REF:-$MSO_REF}"
    [ -n "${MSO_TERMUX_INSTALL_URL:-}" ] || export MSO_TERMUX_INSTALL_URL="$CORE_URL" MSO_TERMUX_INSTALL_SHA256="$CORE_SHA256"
    platform termux "$TERMUX_SHA256" "$@"
    ;;
esac

TMP_INSTALLER=$tmp/core
fetch "$CORE_URL" "$TMP_INSTALLER" "$CORE_SHA256"
[ "$(wc -c <"$TMP_INSTALLER")" -ge 20000 ] || fail 'installer payload is unexpectedly short'
[ "$(tail -n 1 "$TMP_INSTALLER")" = "$CORE_EOF" ] || fail 'EOF marker missing'
bash -n "$TMP_INSTALLER"

if [[ $os = Linux && " $* " != *" --help "* && " $* " != *" -h "* ]]; then
  [ "$(id -u)" -ne 0 ] || fail 'run this as a normal user, not root. To create one:
  adduser mso && usermod -aG sudo mso && su - mso
then run the same command again.'
  # A core that does not install unzip itself fails without naming it.
  if ! grep -q unzip "$TMP_INSTALLER" && ! command -v unzip >/dev/null && ! command -v bun >/dev/null; then
    fail 'unzip is needed to install Bun. Run: sudo apt-get install -y unzip   (or your package manager), then retry.'
  fi
fi

if [ "$os" = Darwin ]; then
  # Lima mounts the host home. Pass only a local launcher to the verified shim.
  [[ $tmp =~ ^/[a-zA-Z0-9_./-]+$ ]] || fail 'Unsupported Lima home path'
  [[ ${1:-} != --ref ]] || MSO_REF=${2:?Missing ref}
  printf 'if echo "%s  %s" | sha256sum -c -; then MSO_REF=%q bash "%s" "%s"; else exit 1; fi\n' \
    "$CORE_SHA256" "$TMP_INSTALLER" "$MSO_REF" "$TMP_INSTALLER" "\$@" >"$tmp/run"
  export MSO_INSTALL_URL="file://$tmp/run"
  platform macos "$MACOS_SHA256" "$@"
fi

exec 3<"$TMP_INSTALLER"
cleanup
exec bash /proc/self/fd/3 "$@"
