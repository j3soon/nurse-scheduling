#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" &> /dev/null && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
FRONTEND_DIR="$ROOT_DIR/web-frontend"
source "$SCRIPT_DIR/affected_test_common.sh"

# Unit selection comes before --e2e, and browser selection after it.
unit_args=()
while (($# > 0)) && [[ "$1" != --e2e && "$1" != -- ]]; do
  unit_args+=("$1")
  shift
done
with_e2e=false
if [[ "${1:-}" == --e2e ]]; then
  with_e2e=true
  shift
else
  unit_args+=("$@")
fi
affected_parse_args "$ROOT_DIR" "${unit_args[@]}"
if [[ "$with_e2e" == true ]]; then
  source "$SCRIPT_DIR/test_frontend_e2e_affected.sh"
  frontend_e2e_select "$@"
  if [[ "$e2e_list" == true ]]; then
    affected_list=true
  fi
fi

related_files=()
run_full_suite="$affected_full"
if ((${#affected_paths[@]} > 0)); then
  for file in "${affected_paths[@]}"; do
    file="${file#"$ROOT_DIR"/}"
    related_files+=("${file#web-frontend/}")
  done
elif [[ "$run_full_suite" == false ]]; then
  mapfile -d '' changed_files < <(
    affected_changed_files "$ROOT_DIR" web-frontend
    affected_changed_files "$ROOT_DIR" thirdparty/opencc
  )
  for file in "${changed_files[@]}"; do
    relative="${file#web-frontend/}"
    case "$relative" in
      thirdparty/opencc/*)
        related_files+=(src/app/ai-assistant/chineseConversion.ts)
        ;;
      src/test/setup.ts | src/app/globals.css)
        run_full_suite=true
        ;;
      src/*)
        related_files+=("$relative")
        ;;
      e2e/* | AGENTS.md | *.md | .gitignore | eslint.config.mjs)
        ;;
      *)
        run_full_suite=true
        ;;
    esac
  done

  if ! git -C "$ROOT_DIR" diff --no-renames --quiet --diff-filter=D "$affected_base" -- \
    web-frontend/src; then
    run_full_suite=true
  fi
fi

if ((${#related_files[@]} > 0)); then
  mapfile -d '' related_files < <(printf '%s\0' "${related_files[@]}" | LC_ALL=C sort -zu)
fi

if [[ "$affected_list" == true ]]; then
  echo "lint: scripts/check_terminology.sh"
  echo "lint: bun run lint"
  if [[ "$run_full_suite" == true ]]; then
    echo "tests: full Vitest suite"
  elif ((${#related_files[@]} > 0)); then
    printf 'related: %s\n' "${related_files[@]}"
  else
    echo "tests: none"
  fi
  if [[ "$with_e2e" == true ]]; then
    echo "browser selection:"
    frontend_e2e_print_selection
  fi
  exit 0
fi

"$SCRIPT_DIR/check_terminology.sh"
affected_prepare_frontend "$FRONTEND_DIR"

vitest_args=(--reporter=dot --silent=passed-only --bail=1)
if [[ "$run_full_suite" == true ]]; then
  echo "Shared frontend changes detected; running the compact full unit/component suite."
  bunx vitest run "${vitest_args[@]}"
elif ((${#related_files[@]} > 0)); then
  # Vitest related exits 0 when it finds no tests, so check its structured report.
  report_file="$(mktemp)"
  trap 'rm -f -- "$report_file"' EXIT
  bunx vitest related --run "${vitest_args[@]}" --reporter=json \
    "--outputFile.json=$report_file" "${related_files[@]}"
  if ! node -e '
    const report = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit(report.numPassedTests > 0 ? 0 : 1);
  ' "$report_file"; then
    echo "No related Vitest tests passed. Pass test paths explicitly or use --full." >&2
    exit 2
  fi
else
  echo "No changed frontend source or shared test files; skipping Vitest."
fi

if [[ "$with_e2e" == true ]]; then
  frontend_e2e_run
fi
