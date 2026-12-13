#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# This file is mostly AI generated.
set -euo pipefail

if [[ $# != 1 ]] || [[ $1 != up && $1 != down && $1 != logs && $1 != config-id ]]; then
    echo "Usage: $0 {up|down|logs|config-id}" >&2
    exit 2
fi

repo_root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
checkout_id="${BROWSER_E2E_PROJECT:-$(printf '%s' "$repo_root" | sha256sum | cut -c1-12)}"
export COMPOSE_PROJECT_NAME="nurse-browser-e2e-$checkout_id"
export API_BUILD_CONTEXT="$repo_root"
export API_DOCKERFILE=docker/Dockerfile.api.staging
export APP_VERSION
APP_VERSION="$(git -C "$repo_root" describe --tags --always)"
# Compose interpolates this field in the base file. No tunnel is started.
export CLOUDFLARE_TUNNEL_TOKEN=unused
export E2B_TEMPLATE="${E2B_TEMPLATE:-nurse-scheduling-browser-e2e-local}"

compose=(docker compose --env-file /dev/null
    -f "$repo_root/docker/compose.backend.yml"
    -f "$repo_root/docker/tests/compose.browser-e2e.yml")
case "${BROWSER_E2E_PROVIDER:-scripted}" in
    scripted) compose+=(-f "$repo_root/docker/tests/compose.browser-e2e.scripted.yml") ;;
    live)
        if [[ $1 == up ]]; then
            : "${AI_PROVIDER_BASE_URL:?Set AI_PROVIDER_BASE_URL for live AI}"
            : "${AI_PROVIDER_API_KEY:?Set AI_PROVIDER_API_KEY for live AI}"
            : "${AI_PROVIDER_MODEL:?Set AI_PROVIDER_MODEL for live AI}"
            : "${E2B_API_KEY:?Set E2B_API_KEY for live AI}"
        fi
        ;;
    *) echo "BROWSER_E2E_PROVIDER must be scripted or live." >&2; exit 2 ;;
esac

case "$1" in
    up)
        "${compose[@]}" build api frontend >&2
        "${compose[@]}" up --no-build --wait --wait-timeout 300 frontend >&2
        address="$("${compose[@]}" port frontend 80)"
        printf 'http://%s\n' "$address"
        ;;
    down) "${compose[@]}" down --volumes ;;
    logs) "${compose[@]}" logs --no-color --tail 80 frontend nginx api ai postgres redis ;;
    config-id)
        # Hash the resolved frontend project and its dependencies without printing settings.
        "${compose[@]}" config --format json frontend |
            python3 -c 'import hashlib, sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())'
        ;;
esac
