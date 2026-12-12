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
Use the main clone to keep Git metadata in the container. The container runs as
an account with your host UID and GID, so files that it creates belong to you.
  --build  Build the selected image for your account before starting the container.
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
# --init runs a minimal init as PID 1. Without it, a command such as `t3 serve`
# becomes PID 1, never reaps the exited processes of agent runs, and fills the
# process table.
run_args=(--rm -it --init --network=host -e GH_TOKEN -v "$(pwd):/app")
if "$gpu"; then
  image=j3soon/nurse-scheduling:dev-cuopt
  dockerfile=docker/Dockerfile.dev.cuopt
  run_args+=(--gpus all)
fi

# The image account `user` has the host UID and GID. Rootless Docker maps
# container root to the host account and other container accounts to unrelated
# host UIDs, so it keeps root as the account, like a root host account does.
host_uid="$(id -u)"
host_gid="$(id -g)"
uid=$host_uid
gid=$host_gid
home=/home/user
security_options="$(docker info --format '{{.SecurityOptions}}' 2> /dev/null || true)"
if ((uid == 0)) || [[ $security_options == *rootless* ]]; then
  uid=0
  gid=0
  home=/root
fi

if "$build"; then
  docker build --build-arg "USER_UID=$uid" --build-arg "USER_GID=$gid" --build-arg "USER_HOME=$home" \
    -f "$dockerfile" -t "$image" .
fi

labels='{{index .Config.Labels "nurse-scheduling.dev.uid"}}:{{index .Config.Labels "nurse-scheduling.dev.gid"}}'
if [[ "$(docker image inspect --format "$labels" "$image" 2> /dev/null)" != "$uid:$gid" ]]; then
  echo "The $image image is missing or was built for another account. Add --build to build it for UID $uid and GID $gid." >&2
  exit 1
fi

# Root containers, including those of other projects, share ~/docker. The
# account keeps its own state, so root never adds files there that the account
# cannot change.
state_dir="$HOME/docker"
if ((uid != 0)); then
  state_dir="$HOME/docker/user"
  if [[ ! -e $state_dir ]]; then
    existing=()
    for path in .codex .claude .claude.json opencode pi .gemini .config/antigravity .t3; do
      if [[ -e $HOME/docker/$path ]]; then existing+=("$path"); fi
    done
    if ((${#existing[@]})); then
      echo "Dev containers that run as your account keep coding tool state in $state_dir. Containers that run as root keep theirs in ~/docker." >&2
      echo 'Copy the existing state to keep your logins, then rerun:' >&2
      printf '  (cd %q && mkdir user && sudo cp -a --parents %s user/ && sudo chown -R %s:%s user)\n' \
        "$HOME/docker" "${existing[*]}" "$host_uid" "$host_gid" >&2
      echo 'Or start with empty state:' >&2
      printf '  mkdir %q\n' "$state_dir" >&2
      exit 1
    fi
  fi
fi
mkdir -p "$state_dir/"{.codex,.claude,opencode/.config/opencode,opencode/.local/share/opencode,pi/agent,.gemini,.config/antigravity,.t3}
touch "$state_dir/.claude.json"

# Dev containers that ran as root left root-owned files, such as Git objects,
# node_modules, and coding tool state, that the account cannot change. Skip
# package contents for speed. Skip PostgreSQL clusters too, because each one
# belongs to its server account. scripts/start_postgres.sh checks their parent.
if ((host_uid != 0)); then
  other="$(find . "$state_dir" -xdev -path '*/artifacts/dev-postgres/*' -prune -o ! -user "$host_uid" -print -quit -o \( -name node_modules -o -name .next \) -prune 2> /dev/null || true)"
  if [[ -n $other ]]; then
    echo "Another account owns $other, probably from an earlier dev container that ran as root." >&2
    echo 'The container account cannot change such files. Take ownership of the clone and the coding tool state, then rerun:' >&2
    printf '  sudo chown -R %s:%s %q %q\n' "$host_uid" "$host_gid" "$PWD" "$state_dir" >&2
    exit 1
  fi
fi

run_args+=(
  -v "$state_dir/.codex:$home/.codex"
  -v "$state_dir/.claude:$home/.claude"
  -v "$state_dir/.claude.json:$home/.claude.json"
  -v "$state_dir/opencode/.config/opencode:$home/.config/opencode"
  -v "$state_dir/opencode/.local/share/opencode:$home/.local/share/opencode"
  -v "$state_dir/pi/agent:$home/.pi/agent"
  -v "$state_dir/.gemini:$home/.gemini"
  -v "$state_dir/.config/antigravity:$home/.config/antigravity"
  -v "$state_dir/.t3:$home/.t3"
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
