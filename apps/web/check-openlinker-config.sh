#!/bin/sh
# Runs at container start, before the image's entrypoint pastes these two values
# into nginx.conf (inside '...' for nginx, inside "..." for the browser). Without
# this check a stray quote ends in an nginx parse error that names no setting.
set -eu

check() {
  case "$2" in
    *[\'\"\\\$[:cntrl:]]*)
      echo "openlinker: $1 must not contain quotes, \$, a backslash or a line break. Correct it in .env ($3) and start again." >&2
      exit 1
      ;;
  esac
}

check OPENLINKER_API_BASE_URL "${OPENLINKER_API_BASE_URL:-}" API_URL
check OPENLINKER_DEFAULT_UI_LOCALE "${OPENLINKER_DEFAULT_UI_LOCALE:-}" OL_DEFAULT_UI_LOCALE
