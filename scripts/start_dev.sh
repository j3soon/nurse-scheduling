#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Johnson Sun
# This file is mostly AI generated.

set -euo pipefail

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  cat <<'USAGE'
Usage: scripts/start_dev.sh
Start the frontend, optimizer, and AI backend with PostgreSQL chat history.
Configure the provider in docker/.env or set AI_ENV_FILE.
Override ports with DEV_FRONTEND_PORT, DEV_OPTIMIZER_PORT, and DEV_AI_PORT.
Ctrl+C stops the app servers and leaves PostgreSQL running.
Stop PostgreSQL with scripts/start_postgres.sh --stop.
USAGE
  exit 0
fi
if (($#)); then
  echo 'Usage: scripts/start_dev.sh' >&2
  exit 2
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
host=127.0.0.1
frontend_port="${DEV_FRONTEND_PORT:-3000}"
optimizer_port="${DEV_OPTIMIZER_PORT:-8000}"
ai_port="${DEV_AI_PORT:-${AI_BACKEND_PORT:-8001}}"

python - "$host" "$frontend_port" "$optimizer_port" "$ai_port" <<'PY'
import socket
import sys

host, *ports = sys.argv[1:]
addresses = set()
for service, port in zip(("Frontend", "Optimizer", "AI backend"), ports, strict=True):
    if not port.isascii() or not port.isdecimal() or not 1 <= int(port) <= 65535:
        raise SystemExit(f"{service} port must be between 1 and 65535.")
    address = (host, int(port))
    if address in addresses:
        raise SystemExit("Choose a different port for each service.")
    addresses.add(address)
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(address)
        except OSError as error:
            raise SystemExit(f"{service} cannot listen on {host}:{port}. {error.strerror}") from None
PY

# Give each launcher its own process group, including reload and log processes.
set -m
declare -A services=() pending_urls=() deadlines=()
# The EXIT trap invokes this function.
# shellcheck disable=SC2329
cleanup() {
  for pid in "${!services[@]}"; do
    kill -TERM -- "-$pid" 2>/dev/null || true
  done
  for pid in "${!services[@]}"; do
    wait "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_service() {
  local name="$1" url="$2" timeout="$3"
  shift 3
  (
    set +m
    # Wait for the pipeline to finish when cleanup signals the group.
    trap ':' TERM
    "$@" </dev/null 2>&1 | sed -u "s/^/[$name] /"
  ) &
  local pid=$!
  services[$pid]="$name"
  pending_urls[$pid]="$url"
  deadlines[$pid]=$((SECONDS + timeout))
}

wait_for_services() {
  local pid deadline url
  while ((${#pending_urls[@]})); do
    for pid in "${!services[@]}"; do
      if ! kill -0 "$pid" 2>/dev/null; then
        echo "${services[$pid]} exited during startup." >&2
        return 1
      fi
    done
    for pid in "${!pending_urls[@]}"; do
      deadline=${deadlines[$pid]}
      url=${pending_urls[$pid]}
      if ((SECONDS >= deadline)); then
        echo "${services[$pid]} did not become ready at $url." >&2
        return 1
      fi
      if curl -fs --max-time 2 "$url" >/dev/null; then
        unset 'pending_urls[$pid]'
      fi
    done
    if ((${#pending_urls[@]})); then
      sleep 1
    fi
  done
}

# Uvicorn waits for open responses before it stops, and a browser tab keeps its
# event stream open. Limit that wait so that cleanup cannot hang.
shutdown_timeout=(--timeout-graceful-shutdown 3)
start_service Optimizer "http://$host:$optimizer_port/ready" 30 \
  "$script_dir/start_backend.sh" --host "$host" --port "$optimizer_port" "${shutdown_timeout[@]}"
# The AI backend builds a new sandbox template before it answers, which can take minutes.
start_service 'AI backend' "http://$host:$ai_port/health" 600 \
  "$script_dir/start_ai_backend.sh" --with-postgres --optimizer-url "http://$host:$optimizer_port" \
  --host "$host" --port "$ai_port" "${shutdown_timeout[@]}"
start_service Frontend "http://$host:$frontend_port/ai-assistant" 60 \
  "$script_dir/start_frontend.sh" --hostname "$host" --port "$frontend_port"
wait_for_services

if [[ $optimizer_port == 8000 ]]; then
  add_optimizer='click Add localhost'
else
  add_optimizer="double-click \"Double-click to add URL\" and enter http://localhost:$optimizer_port"
fi
echo "Dev stack ready. Open http://localhost:$frontend_port/ai-assistant and select http://localhost:$ai_port as the AI server."
echo "The AI backend uses the optimizer at http://$host:$optimizer_port."
echo "To use it in Optimize and Export, $add_optimizer in the Backend table."

exited=""
wait -n -p exited "${!services[@]}" || true
echo "${services[${exited:-0}]:-A dev service} exited. Stopping the app servers." >&2
exit 1
