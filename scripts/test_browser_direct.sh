#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# This file is mostly AI generated.
set -euo pipefail

if [[ $# != 1 ]]; then
    echo "Usage: $0 FRONTEND_URL" >&2
    exit 2
fi

repo_root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
image="nurse-scheduling-browser-e2e:local"
docker build --target runner --tag "$image" --file "$repo_root/docker/tests/Dockerfile.browser-e2e" "$repo_root"
docker run --rm --network host "$image" browser-e2e/direct.mjs "$1"
