#!/usr/bin/env bash
set -euo pipefail

requested_root="${1:-$PWD}"
if ! repo_root="$(cd -- "$requested_root" 2>/dev/null && pwd)"; then
  printf 'error: %s is not the repository root\n' "$requested_root" >&2
  exit 2
fi

if [[ ! -d "$repo_root/core" || ! -d "$repo_root/web-frontend" ]]; then
  printf 'error: %s is not the repository root\n' "$repo_root" >&2
  exit 2
fi

set -x

(
  cd "$repo_root"
  python -m unittest discover -s scripts -p test_check_vendor.py
  python scripts/check_vendor.py
  python -m unittest discover -s scripts -p test_check_docs_links.py
  python -m unittest discover -s scripts -p test_add_worktree.py
  python -m unittest discover -s scripts -p test_preview_worktree.py
  python -m unittest discover -s skills/upgrade-dependencies/scripts -p 'test_*.py'
  python skills/upgrade-dependencies/scripts/dependency_inventory.py --check
  git ls-files -z -- '*.sh' | xargs -0 shellcheck
  git ls-files -z -- '*.py' ':!:core/' ':!:thirdparty/' | xargs -0 ruff check --config core/pyproject.toml
  actionlint
)

(
  cd "$repo_root/core"
  ruff format --check nurse_scheduling tests
  ruff check nurse_scheduling tests
  ty check --python "$(command -v python)"
  pytest \
    -q --tb=short --disable-warnings --maxfail=1 \
    --cov=nurse_scheduling \
    --solver-profile=primary --durations=20 \
    tests
)

(
  cd "$repo_root/web-frontend"
  bun run lint
  bun run build
  bun run test:coverage
  bunx playwright test --reporter=dot --quiet --max-failures=1
)
