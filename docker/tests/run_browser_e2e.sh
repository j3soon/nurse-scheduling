#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# This file is mostly AI generated.
set -euo pipefail

mode="$1"
url="$2"
docker_env=()
case "$mode" in
    direct) ;;
    ai)
        : "${AI_BROWSER_TOKEN:?Set AI_BROWSER_TOKEN to the frontend AI Assistant token}"
        docker_env=(--env AI_BROWSER_TOKEN)
        ;;
    *) exit 2 ;;
esac

repo_root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
image_file="$(mktemp)"
trap 'rm -f -- "$image_file"' EXIT
docker build --target runner --tag nurse-scheduling-browser-e2e:local --iidfile "$image_file" \
    --file "$repo_root/docker/tests/Dockerfile.browser-e2e" "$repo_root"
docker run --rm --network host "${docker_env[@]}" "$(cat "$image_file")" "browser-e2e/$mode.mjs" "$url"
