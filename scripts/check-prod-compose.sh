#!/bin/bash
# Checks docker-compose.prod.yml without starting anything (#4085): a filled-in
# .env is accepted, every required value is really required, and no demo shop or
# non-loopback port slipped in. Usage: bash scripts/check-prod-compose.sh
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -f "$WORK"/{.env,.env.prod.example,full.env,docker-compose.prod.yml}; rmdir "$WORK"' EXIT
cp "$ROOT"/{docker-compose.prod.yml,.env.prod.example} "$WORK/"
cd "$WORK"

SECRETS=(POSTGRES_PASSWORD REDIS_PASSWORD JWT_SECRET OPENLINKER_CREDENTIALS_ENCRYPTION_KEY OL_PII_HASH_SALT OL_BOOTSTRAP_ADMIN_PASSWORD)
# `env -i`: a value exported in the caller's shell must not hide a missing one.
compose() { env -i PATH="$PATH" HOME="$HOME" docker compose -f docker-compose.prod.yml "$@"; }
fail() { echo "check-prod-compose: $*" >&2; exit 1; }

cp "$ROOT/.env.prod.example" full.env
for name in "${SECRETS[@]}"; do
  grep -q "^$name=\$" full.env || fail "$name must be listed empty in .env.prod.example"
  sed "s|^$name=\$|$name=test-value|" full.env > .env
  mv .env full.env
done

cp full.env .env
compose --profile proxy config -q || fail "a filled-in .env was rejected"

for name in "${SECRETS[@]}" WEB_URL API_URL; do
  sed "s|^$name=.*|$name=|" full.env > .env
  if output="$(compose config -q 2>&1)"; then fail "started without $name"; fi
  [[ "$output" == *"$name"* ]] || fail "the error for a missing $name does not name it: $output"
done

rm .env
sh "$ROOT/scripts/init-env.sh" local > /dev/null
compose config -q || fail "the .env from init-env.sh was rejected"
if sh "$ROOT/scripts/init-env.sh" 2> /dev/null; then fail "init-env.sh overwrote an existing .env"; fi

cp full.env .env
services="$(compose --profile proxy config --services | sort | xargs)"
[ "$services" = "api backup caddy migrate postgres redis web worker" ] || fail "unexpected services: $services"
published="$(compose config | grep -c 'published:')"
loopback="$(compose config | grep -c 'host_ip: 127.0.0.1')"
[ "$published" = "$loopback" ] || fail "a port is published outside loopback"

echo "check-prod-compose: OK"
