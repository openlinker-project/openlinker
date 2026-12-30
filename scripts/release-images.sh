#!/bin/bash
# Builds, checks and (only when asked) publishes the two OpenLinker images
# (#1497): `app` (api, worker, migrations) and `web` (the panel).
#
#   bash scripts/release-images.sh check   <version>
#   bash scripts/release-images.sh publish <version> <registry/namespace>
#
# `check` pushes to a throwaway registry on this machine and nowhere else, then
# scans the images and starts the panel. `publish` copies those exact images,
# byte for byte, so what is published is what was checked. It must run on the
# same machine after a successful `check`, logged in to the target registry.
set -euo pipefail

MODE="${1:-}"
VERSION="${2:-}"
TARGET="${3:-}"
IMAGES=(app web)
PLATFORMS="${OL_IMAGE_PLATFORMS:-linux/amd64,linux/arm64}"
LOCAL="localhost:${OL_IMAGE_REGISTRY_PORT:-5077}"
REGISTRY_CONTAINER=ol-release-registry
OUT="${OL_IMAGE_REPORT_DIR:-image-reports}"
REGISTRY_IMAGE=registry:3@sha256:b16f50434f3fc0f545c4b340b166b0d80f229c027859729bff1407396d006586
GRYPE_IMAGE=anchore/grype:v0.124.0@sha256:4a04a5aa499cf7b31034a7a64adc098d642ab35b76535db878503dfacf8e9a77

cd "$(dirname "${BASH_SOURCE[0]}")/.."
fail() { echo "release-images: $*" >&2; exit 1; }
digest() { docker buildx imagetools inspect "$LOCAL/$1:$VERSION" --format '{{.Manifest.Digest}}'; }

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || fail "version must look like 1.2.3, got '$VERSION'"

check() {
  mkdir -p "$OUT"
  if [ -z "$(docker ps -q --filter "name=^$REGISTRY_CONTAINER\$")" ]; then
    docker run -d --rm --name "$REGISTRY_CONTAINER" -p "127.0.0.1:${LOCAL#*:}:5000" "$REGISTRY_IMAGE" >/dev/null
  fi
  # A multi-arch build needs its own builder; host networking lets it reach the local registry.
  docker buildx inspect ol-release >/dev/null 2>&1 ||
    docker buildx create --name ol-release --driver docker-container --driver-opt network=host >/dev/null

  local common=(--builder ol-release --platform "$PLATFORMS" --push --sbom=true --provenance=mode=max
    --label org.opencontainers.image.source=https://github.com/openlinker-project/openlinker
    --label "org.opencontainers.image.version=$VERSION"
    --label "org.opencontainers.image.revision=$(git rev-parse HEAD)"
    --label org.opencontainers.image.licenses=Apache-2.0)
  docker buildx build "${common[@]}" --target app --build-arg "OL_PRODUCT_VERSION=$VERSION" -t "$LOCAL/app:$VERSION" .
  docker buildx build "${common[@]}" -f apps/web/Dockerfile --build-arg VITE_APP_ENV=production \
    --build-arg "VITE_BUILD_ID=$(git rev-parse HEAD)" -t "$LOCAL/web:$VERSION" .

  check_web_address
  scan
  echo "release-images: $VERSION checked, nothing left this machine. Reports: $OUT/"
}

# The same panel image must serve two installations with two API addresses.
check_web_address() {
  local address id body
  for address in https://api.one.example https://api.two.example; do
    id="$(docker run -d --rm -e "OPENLINKER_API_BASE_URL=$address" "$LOCAL/web:$VERSION")"
    body=''
    for _ in $(seq 20); do
      body="$(docker exec "$id" wget -qO- http://127.0.0.1:8080/config.js 2>/dev/null)" && break
      sleep 0.5
    done
    docker stop -t 1 "$id" >/dev/null
    [[ "$body" == *"\"$address\""* ]] || fail "the panel did not take $address at start: $body"
  done
  if docker run --rm -e 'OPENLINKER_API_BASE_URL=https://a"b' "$LOCAL/web:$VERSION" nginx -t >/dev/null 2>&1; then
    fail "the panel accepted an API address with a quote in it"
  fi
  echo "release-images: one web image served two API addresses"
}

# Fails on a critical vulnerability that has a fix. The full list goes to $OUT.
scan_one() {
  local image="$1" platform="$2" file="$1-${2//\//-}" fixable
  docker run --rm --network host -v ol-release-grype:/db -e GRYPE_DB_CACHE_DIR=/db -e GRYPE_DB_AUTO_UPDATE=false \
    "$GRYPE_IMAGE" "registry:$LOCAL/$image:$VERSION" --platform "$platform" -q -o json > "$OUT/$file.vulnerabilities.json" ||
    { echo "release-images: the scan of $file did not run" >&2; return 1; }
  docker buildx imagetools inspect "$LOCAL/$image:$VERSION" \
    --format "{{ json (index .SBOM \"$platform\").SPDX }}" > "$OUT/$file.spdx.json"
  [ "$(jq '.packages | length' "$OUT/$file.spdx.json")" -gt 0 ] ||
    { echo "release-images: $file has no SBOM" >&2; return 1; }
  jq -r --arg f "$file" '[.matches[].vulnerability.severity] | "== \($f): \(map(select(. == "Critical")) | length) critical, \(map(select(. == "High")) | length) high"' \
    "$OUT/$file.vulnerabilities.json"
  fixable="$(jq -r '.matches[] | select(.vulnerability.severity == "Critical" and .vulnerability.fix.state == "fixed")
    | "   \(.vulnerability.id) \(.artifact.name) \(.artifact.version) -> \(.vulnerability.fix.versions | join(", "))"' "$OUT/$file.vulnerabilities.json" | sort -u)"
  [ -z "$fixable" ] || { echo "release-images: critical with a fix available in $file:"$'\n'"$fixable" >&2; return 1; }
}

scan() {
  local image platform pid pids=() failed=0
  # Once, up front: the scans below run side by side and share it.
  docker run --rm -v ol-release-grype:/db -e GRYPE_DB_CACHE_DIR=/db "$GRYPE_IMAGE" db update -q
  for image in "${IMAGES[@]}"; do
    for platform in ${PLATFORMS//,/ }; do
      scan_one "$image" "$platform" & pids+=($!)
    done
  done
  for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
  [ "$failed" = 0 ] || fail "the scan failed, see above and $OUT/"
}

publish() {
  [ -n "$TARGET" ] || fail "publish needs a target, for example ghcr.io/openlinker-project"
  local image tag source
  local tags=("$VERSION" "sha-$(git rev-parse --short=7 HEAD)")
  # shortcut: a fix release of an OLDER line would also move `latest`; publish
  # it by hand until release/x.y branches are in use (RELEASING.md).
  [[ "$VERSION" == *-* ]] || tags+=("${VERSION%.*}" latest)
  for image in "${IMAGES[@]}"; do
    source="$LOCAL/$image@$(digest "$image")"
    local args=()
    for tag in "${tags[@]}"; do args+=(-t "$TARGET/$image:$tag"); done
    docker buildx imagetools create "${args[@]}" "$source"
    # By digest: a tag can be moved later, the signed content cannot.
    # shellcheck disable=SC2086 # intentionally split into arguments
    cosign sign --yes ${OL_COSIGN_ARGS:-} "$TARGET/$image@$(digest "$image")"
  done
}

case "$MODE" in
  check) check ;;
  publish) publish ;;
  *) fail "usage: release-images.sh check|publish <version> [registry/namespace]" ;;
esac
