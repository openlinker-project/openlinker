#!/bin/sh
# Creates `.env` for docker-compose.prod.yml from .env.prod.example, with every
# secret generated. Run it through Docker, so Linux and Windows need no other tool:
#
#   docker run --rm -v "${PWD}:/w" -w /w alpine:3.24 sh scripts/init-env.sh [local]
#
# `local` also fills in the addresses for a try-out on this computer.
set -eu
umask 077

[ -f .env.prod.example ] || { echo "Run this in the openlinker folder." >&2; exit 1; }
# Never overwrite: the encryption key in it cannot be recovered.
[ ! -e .env ] || { echo ".env already exists, nothing was changed." >&2; exit 1; }

hex() { head -c "$1" /dev/urandom | od -An -vtx1 | tr -d ' \n'; }

tr -d '\r' < .env.prod.example | sed \
  -e "s|^POSTGRES_PASSWORD=\$|&$(hex 32)|" \
  -e "s|^REDIS_PASSWORD=\$|&$(hex 32)|" \
  -e "s|^JWT_SECRET=\$|&$(hex 32)|" \
  -e "s|^OPENLINKER_CREDENTIALS_ENCRYPTION_KEY=\$|&$(head -c 32 /dev/urandom | base64)|" \
  -e "s|^OL_PII_HASH_SALT=\$|&$(hex 32)|" \
  -e "s|^OL_BOOTSTRAP_ADMIN_PASSWORD=\$|&$(hex 12)|" > .env

if [ "${1:-}" = local ]; then
  # No `sed -i`: it differs on macOS, where check-prod-compose.sh runs this too.
  sed -e 's|^WEB_URL=.*|WEB_URL=http://localhost:8090|' \
    -e 's|^API_URL=.*|API_URL=http://localhost:3000|' \
    -e 's|^OL_COOKIE_DOMAIN=.*|OL_COOKIE_DOMAIN=|' .env > .env.tmp
  mv .env.tmp .env
else
  echo "Now set WEB_URL, API_URL and OL_COOKIE_DOMAIN in .env."
fi
# The container runs as root; hand the file to whoever owns the folder.
chown "$(stat -c %u:%g .)" .env 2>/dev/null || true
echo "Created .env. Keep a copy outside this computer."
echo "Log in as admin with: $(sed -n 's/^OL_BOOTSTRAP_ADMIN_PASSWORD=//p' .env)"
