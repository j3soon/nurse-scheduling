#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun

set -euo pipefail

# Get the directory of this script.
# Reference: https://stackoverflow.com/q/59895
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" &> /dev/null && pwd)"
ROOT_DIR="$SCRIPT_DIR/.."

build=false
gpu=false
x11=false
while (($#)); do
  case "$1" in
    --build) build=true ;;
    --gpu) gpu=true ;;
    --x11) x11=true ;;
    -h|--help)
      cat <<'EOF'
Usage: scripts/run_dev_container.sh [--build] [--gpu] [--x11] [-- COMMAND [ARG ...]]
Use the main clone to keep Git metadata in the container.
  --build  Build the selected image before starting the container.
  --gpu    Use the cuOpt image with GPU access.
  --x11    Forward the host X11 display.
EOF
      exit 0
      ;;
    --)
      shift
      break
      ;;
    *)
      echo "Unknown option: $1. Use --help for usage." >&2
      exit 2
      ;;
  esac
  shift
done

if [[ ! -f "$ROOT_DIR/docker/Dockerfile.dev" ]]; then
  echo "Missing Dockerfile: $ROOT_DIR/docker/Dockerfile.dev" >&2
  exit 2
fi

if [[ ! -d "$ROOT_DIR/.git" ]]; then
  echo "Warning: this checkout is outside the main clone root. Git metadata may be outside the container mount." >&2
  printf 'Continue? [y/N] ' >&2
  if ! read -r answer || [[ "$answer" != [yY] ]]; then
    exit 1
  fi
fi

cd "$ROOT_DIR"

image=j3soon/nurse-scheduling:dev
dockerfile=docker/Dockerfile.dev
run_args=(--rm -it --network=host -e GH_TOKEN -v "$(pwd):/app")
if "$gpu"; then
  image=j3soon/nurse-scheduling:dev-cuopt
  dockerfile=docker/Dockerfile.dev.cuopt
  run_args+=(--gpus all)
fi

if "$build"; then
  docker build -f "$dockerfile" -t "$image" .
fi

state_dir="$HOME/docker"
mkdir -p "$state_dir/"{.codex,.claude,opencode/.config/opencode,opencode/.local/share/opencode,pi/agent,.gemini,.config/antigravity,.t3}
touch "$state_dir/.claude.json"
run_args+=(
  -v "$state_dir/.codex:/root/.codex"
  -v "$state_dir/.claude:/root/.claude"
  -v "$state_dir/.claude.json:/root/.claude.json"
  -v "$state_dir/opencode/.config/opencode:/root/.config/opencode"
  -v "$state_dir/opencode/.local/share/opencode:/root/.local/share/opencode"
  -v "$state_dir/pi/agent:/root/.pi/agent"
  -v "$state_dir/.gemini:/root/.gemini"
  -v "$state_dir/.config/antigravity:/root/.config/antigravity"
  -v "$state_dir/.t3:/root/.t3"
  -v /etc/localtime:/etc/localtime:ro
  -v /etc/timezone:/etc/timezone:ro
)

if "$x11"; then
  : "${DISPLAY:?Set DISPLAY to forward an X11 display.}"
  xhost +local:docker
  run_args+=(-e "DISPLAY=$DISPLAY" -v /tmp/.X11-unix:/tmp/.X11-unix)
fi

command_args=()
if (($#)); then
  # The dev images use Bash as their entrypoint.
  command_args=(-c 'exec "$@"' bash "$@")
fi
exec docker run "${run_args[@]}" "$image" "${command_args[@]}"
