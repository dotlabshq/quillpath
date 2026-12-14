#!/usr/bin/env bash
# Writes .env from .env.example with fresh secrets. Existing values are kept, so running it
# again is safe. Needs openssl.
set -euo pipefail
cd "$(dirname "$0")"
f=.env
[ -f "$f" ] || cp .env.example "$f"
chmod 600 "$f"

has() { grep -q "^$1=." "$f"; }
put() {
  if has "$1"; then return; fi
  if grep -q "^$1=" "$f"; then
    grep -v "^$1=" "$f" > "$f.tmp" && mv "$f.tmp" "$f" && chmod 600 "$f"
  fi
  echo "$1=$2" >> "$f"
  echo "  + $1"
}
rand() { openssl rand -base64 "$1" | tr -d '/+=\n'; }
# Still read by foldbase 0.6 (HS256 side by side); unused since 0.3.13, goes in a later release.
put FOLDBASE_JWT_SECRET "$(openssl rand -base64 32 | tr -d '\n')"
put AUTH_SESSION_SECRET "$(openssl rand -base64 32 | tr -d '\n')"
put AUTH_SIGNING_KEY "$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 2>/dev/null | openssl base64 -A)"
put AUTH_DEV_PASSWORD "$(rand 12)"
put QUILLPATH_API_AUTH_SECRET "$(rand 32)"
put IAM_AUTH_SECRET "$(rand 32)"
put CUSTOMERS_AUTH_SECRET "$(rand 32)"
put ORG_AUTH_SECRET "$(rand 32)"

echo "secrets.sh: $f ready. Sign in as $(grep '^AUTH_DEV_USER=' "$f" | cut -d= -f2) with AUTH_DEV_PASSWORD from $f."
