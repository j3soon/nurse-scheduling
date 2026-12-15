#!/usr/bin/env bash

set -euo pipefail

frontend_e2e_select() {
  # Keep the browser selection separate from the unit selection when running both.
  local affected_base=HEAD affected_full=false affected_list=false affected_forward_options=true
  local -a affected_paths=() affected_tool_args=() changed_files=() rendering_changes=()
  local app_changed=false path file relative
  affected_parse_args "$ROOT_DIR" "$@"

  e2e_specs=()
  e2e_full="$affected_full"
  e2e_list="$affected_list"
  e2e_tool_args=("${affected_tool_args[@]}")
  if ((${#affected_paths[@]} > 0)); then
    for path in "${affected_paths[@]}"; do
      path="${path#"$ROOT_DIR"/}"
      e2e_specs+=("${path#web-frontend/}")
    done
  elif [[ "$e2e_full" == false ]]; then
    mapfile -d '' changed_files < <(affected_changed_files "$ROOT_DIR" web-frontend)
    for file in "${changed_files[@]}"; do
      relative="${file#web-frontend/}"
      case "$relative" in
        e2e/*.spec.ts)
          e2e_specs+=("$relative")
          ;;
        src/*.test.ts | src/*.test.tsx | src/test/*)
          ;;
        src/* | public/*)
          app_changed=true
          ;;
        AGENTS.md | *.md | .gitignore | eslint.config.mjs | vitest.config.ts)
          ;;
        *)
          e2e_full=true
          ;;
      esac
    done

    if ! git -C "$ROOT_DIR" diff --no-renames --quiet --diff-filter=D "$affected_base" -- \
      web-frontend/e2e web-frontend/src web-frontend/public; then
      e2e_full=true
    fi

    # Export rendering crosses Python, frontend components, and their shared CSS.
    mapfile -d '' rendering_changes < <(
      affected_changed_files "$ROOT_DIR" thirdparty/opencc
      affected_changed_files "$ROOT_DIR" ':(glob)core/nurse_scheduling/ai/chat_*'
      affected_changed_files "$ROOT_DIR" core/tests/ai_fixtures/chat-rendering.json
      affected_changed_files "$ROOT_DIR" core/tests/chat_rendering_helper.py
      affected_changed_files "$ROOT_DIR" web-frontend/src/app/ai-assistant
      affected_changed_files "$ROOT_DIR" web-frontend/src/app/globals.css
    )
    if ((${#rendering_changes[@]} > 0)); then
      e2e_specs+=("e2e/ai-assistant-rendering.spec.ts")
    fi
  fi

  if ((${#e2e_specs[@]} > 0)); then
    mapfile -d '' e2e_specs < <(printf '%s\0' "${e2e_specs[@]}" | LC_ALL=C sort -zu)
  fi

  if [[ "$e2e_full" == false && "$app_changed" == true ]]; then
    echo "App source or public assets changed. Browser coverage cannot be inferred from imports." >&2
    echo "Pass relevant E2E spec paths explicitly, or use --full." >&2
    return 2
  fi
}

frontend_e2e_print_selection() {
  if [[ "$e2e_full" == true ]]; then
    echo "tests: full Playwright suite (isolated server)"
  elif ((${#e2e_specs[@]} > 0)); then
    printf 'spec: %s\n' "${e2e_specs[@]}"
  else
    echo "tests: none"
  fi
  if ((${#e2e_tool_args[@]} > 0)); then
    echo "playwright args: ${e2e_tool_args[*]}"
  fi
}

frontend_e2e_run() {
  local -a playwright_args=(--reporter=dot --quiet --max-failures=1 "${e2e_tool_args[@]}")
  if [[ "$e2e_full" == true ]]; then
    echo "Shared E2E files changed; running the compact full browser suite."
  elif ((${#e2e_specs[@]} > 0)); then
    playwright_args+=("${e2e_specs[@]}")
  else
    echo "No changed frontend E2E specs; skipping Playwright."
    return 0
  fi
  bunx playwright test "${playwright_args[@]}"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" &> /dev/null && pwd)"
  ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
  source "$SCRIPT_DIR/affected_test_common.sh"
  frontend_e2e_select "$@"
  if [[ "$e2e_list" == true ]]; then
    echo "lint: bun run lint"
    frontend_e2e_print_selection
    exit 0
  fi
  affected_prepare_frontend "$ROOT_DIR/web-frontend"
  frontend_e2e_run
fi
