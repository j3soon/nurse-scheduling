#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE_DIR="${REPO_ROOT}/core"
AI_ENV_FILE="${AI_ENV_FILE:-${REPO_ROOT}/docker/.env}"

# Options before the uvicorn arguments.
with_postgres=false
optimizer_url=''
while (($#)); do
  case $1 in
    --with-postgres)
      with_postgres=true
      shift
      ;;
    --optimizer-url)
      if (($# < 2)); then
        echo 'Usage: --optimizer-url URL' >&2
        exit 2
      fi
      optimizer_url=$2
      shift 2
      ;;
    *)
      break
      ;;
  esac
done

if [[ -f "${AI_ENV_FILE}" ]]; then
  # Exported variables take precedence over the file, as in Docker Compose.
  # Indexed arrays keep this working in the Bash 3.2 of macOS.
  exported_names=()
  exported_values=()
  while IFS= read -r name; do
    exported_names+=("$name")
    exported_values+=("${!name}")
  done < <(compgen -e)
  set -a
  # shellcheck disable=SC1090
  source "${AI_ENV_FILE}"
  set +a
  for ((i = 0; i < ${#exported_names[@]}; i++)); do
    name=${exported_names[i]}
    if [[ ${!name+x} != x || ${!name} != "${exported_values[i]}" ]]; then
      export "$name=${exported_values[i]}"
    else
      # Bash can export read-only variables such as SHELLOPTS.
      export "${name?}"
    fi
  done
  # The file names the Sentry environment of its Compose deployment, such as
  # production. A local run reports as development unless the shell exports one.
  if [[ " ${exported_names[*]-} " != *" SENTRY_ENVIRONMENT "* ]]; then
    export SENTRY_ENVIRONMENT=development
  fi
fi

if [[ -x "${CORE_DIR}/.venv/bin/python" && -f "${CORE_DIR}/.venv/bin/activate" ]]; then
  # shellcheck disable=SC1091
  source "${CORE_DIR}/.venv/bin/activate"
fi

if ! command -v uvicorn >/dev/null 2>&1; then
  echo "Error: 'uvicorn' is not installed. Rebuild docker/Dockerfile.dev or run scripts/setup_env.sh." >&2
  exit 1
fi

if [[ -z "${AI_PROVIDER_API_KEY:-}" && -z "${AI_PROVIDER_PROFILES:-}" && -t 0 ]]; then
  read -rsp "AI provider API key: " AI_PROVIDER_API_KEY
  echo
fi
if [[ -z "${AI_PROVIDER_API_KEY:-}" && -z "${AI_PROVIDER_PROFILES:-}" ]]; then
  echo "AI_PROVIDER_API_KEY or AI_PROVIDER_PROFILES is required." >&2
  exit 1
fi
if [[ -z "${AI_PROVIDER_BASE_URL:-}" ]]; then
  echo "AI_PROVIDER_BASE_URL is required." >&2
  exit 1
fi

if "$with_postgres" && [[ -z "${AI_HISTORY_POSTGRES_URL:-}" ]]; then
  AI_HISTORY_POSTGRES_URL="$("${REPO_ROOT}/scripts/start_postgres.sh")"
  export AI_HISTORY_POSTGRES_URL
fi
export AI_PROVIDER_API_KEY
export AI_PROVIDER_BASE_URL
export AI_PROVIDER_MODEL="${AI_PROVIDER_MODEL:-local-model}"
export AI_BACKEND_PORT="${AI_BACKEND_PORT:-8001}"
export AI_COOKIE_SECURE="${AI_COOKIE_SECURE:-0}"
# Match Compose. The service has no sandbox by default and refuses to start.
export AI_SANDBOX_BACKEND="${AI_SANDBOX_BACKEND:-e2b}"
# --optimizer-url replaces the optimizer that the environment file or shell names.
if [[ -n $optimizer_url ]]; then
  if [[ -n ${AI_OPTIMIZER_BASE_URL:-} && ${AI_OPTIMIZER_BASE_URL%/} != "${optimizer_url%/}" ]]; then
    echo "Ignoring the configured AI_OPTIMIZER_BASE_URL. Using the optimizer at $optimizer_url." >&2
  fi
  export AI_OPTIMIZER_BASE_URL="$optimizer_url"
fi

cd "${CORE_DIR}"
exec uvicorn nurse_scheduling.ai_serve:app \
  --reload \
  --host 0.0.0.0 \
  --port "${AI_BACKEND_PORT}" \
  --no-access-log \
  "$@"
