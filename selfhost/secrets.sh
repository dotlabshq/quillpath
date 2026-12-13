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
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
# An HS256 service JWT for foldbase, signed with FOLDBASE_JWT_SECRET, with no expiry.
svc() {
  local secret h p s
  secret="$(grep '^FOLDBASE_JWT_SECRET=' "$f" | cut -d= -f2-)"
  h="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)"
  p="$(printf '{"sub":"%s","type":"service"}' "$1" | b64url)"
  s="$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -hmac "$secret" -binary | b64url)"
  printf '%s.%s.%s' "$h" "$p" "$s"
}

put FOLDBASE_JWT_SECRET "$(openssl rand -base64 32 | tr -d '\n')"
put AUTH_SESSION_SECRET "$(openssl rand -base64 32 | tr -d '\n')"
put AUTH_SIGNING_KEY "$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 2>/dev/null | openssl base64 -A)"
put AUTH_DEV_PASSWORD "$(rand 12)"
put ORG_FOLDBASE_TOKEN "$(svc org-service)"
put IAM_FOLDBASE_TOKEN "$(svc iam-service)"
put CUSTOMERS_FOLDBASE_TOKEN "$(svc customers-service)"
put QUILLPATH_API_AUTH_SECRET "$(rand 32)"
put IAM_AUTH_SECRET "$(rand 32)"
put CUSTOMERS_AUTH_SECRET "$(rand 32)"
put ORG_AUTH_SECRET "$(rand 32)"

echo "secrets.sh: $f ready. Sign in as $(grep '^AUTH_DEV_USER=' "$f" | cut -d= -f2) with AUTH_DEV_PASSWORD from $f."
