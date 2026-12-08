#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# This file is mostly AI generated.
set -euo pipefail

if [[ $# != 1 ]]; then
    echo "Usage: $0 FRONTEND_URL" >&2
    exit 2
fi

exec bash "$(dirname "$0")/run_browser_e2e.sh" direct "$1"
