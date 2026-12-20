#!/usr/bin/env bash
# Mock commands are written in single quotes so that they expand when they run.
# shellcheck disable=SC2016

set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fixture_root="$(mktemp -d)"
export AFFECTED_TEST_PYTHON
AFFECTED_TEST_PYTHON="$(command -v python)"
trap 'rm -rf -- "$fixture_root"' EXIT

assert_line() {
  if ! rg -Fxq -- "$2" <<< "$1"; then
    printf 'Missing selection line: %s\n%s\n' "$2" "$1" >&2
    exit 1
  fi
}

assert_no_line() {
  if rg -Fxq -- "$2" <<< "$1"; then
    printf 'Unexpected selection line: %s\n%s\n' "$2" "$1" >&2
    exit 1
  fi
}

write_fixture() {
  mkdir -p -- "$(dirname "$fixture_root/$1")"
  printf 'baseline\n' > "$fixture_root/$1"
}

mkdir -p -- "$fixture_root/scripts"
cp -- "$script_dir/affected_test_common.sh" "$script_dir/test_core_affected.sh" \
  "$script_dir/test_frontend_affected.sh" "$script_dir/test_frontend_e2e_affected.sh" \
  "$script_dir/check_terminology.sh" "$script_dir/test_ai_postgres.sh" "$fixture_root/scripts/"
for path in \
  core/nurse_scheduling/ai/pi/read.py \
  core/nurse_scheduling/ai/prompts/steps/role-and-truthfulness.md \
  core/nurse_scheduling/ai/prompts/system-steps.json \
  core/tests/test_ai_basic.py \
  core/tests/test_ai_eval_runner.py \
  core/tests/test_ai_ladder_audit.py \
  core/tests/test_ai_prefix_cache_probe.py \
  core/tests/test_ai_provider_preflight.py \
  core/tests/test_ai_read_batch_benchmark.py \
  core/tests/test_ai_provider.py \
  core/tests/test_ai_testcases.py \
  core/tests/test_preference_audit.py \
  core/tests/test_scheduler.py \
  core/tests/ai_eval/cases/basics/case.json \
  core/tests/ai_fixtures/chat-export.json \
  core/tests/ai/testcases/basics/case.yaml \
  web-frontend/src/app/page.tsx \
  web-frontend/src/app/page.test.tsx \
  web-frontend/e2e/page.spec.ts \
  web-frontend/e2e/helpers.ts \
  web-frontend/vitest.config.ts; do
  write_fixture "$path"
done

cp -- "$script_dir/../core/tests/collection.py" "$fixture_root/core/tests/collection.py"

git -C "$fixture_root" init -q
git -C "$fixture_root" config user.name 'Affected Test Fixture'
git -C "$fixture_root" config user.email 'affected-test-fixture@example.invalid'
git -C "$fixture_root" add .
git -C "$fixture_root" commit -qm 'test: seed affected-test fixture'

output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'tests: none'
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'tests: none'
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list)"
assert_line "$output" 'tests: none'

write_fixture thirdparty/opencc/cn2t.js
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_chat_export.py'
assert_line "$output" 'test: tests/test_ai_chat_archive.py'
assert_no_line "$output" 'test: tests/test_ai_basic.py'
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'related: src/app/ai-assistant/chineseConversion.ts'
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list)"
assert_line "$output" 'spec: e2e/ai-assistant-rendering.spec.ts'
rm -- "$fixture_root/thirdparty/opencc/cn2t.js"

write_fixture core/nurse_scheduling/ai/chat_styles.css
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list)"
assert_line "$output" 'spec: e2e/ai-assistant-rendering.spec.ts'
rm -- "$fixture_root/core/nurse_scheduling/ai/chat_styles.css"

printf 'change\n' >> "$fixture_root/core/nurse_scheduling/ai/pi/read.py"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_basic.py'
assert_line "$output" 'test: tests/test_ai_provider.py'
assert_no_line "$output" 'test: tests/test_scheduler.py'

for legacy in test_ai_eval_runner.py test_ai_ladder_audit.py test_ai_prefix_cache_probe.py test_ai_provider_preflight.py test_ai_read_batch_benchmark.py; do
  assert_no_line "$output" "test: tests/$legacy"
done
output="$("$fixture_root/scripts/test_core_affected.sh" --list core/tests/test_ai_eval_runner.py)"
assert_line "$output" 'tests: none'

write_fixture core/nurse_scheduling/ai/pi/read.py
printf 'change\n' >> "$fixture_root/core/nurse_scheduling/ai/prompts/steps/role-and-truthfulness.md"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_basic.py'
assert_line "$output" 'test: tests/test_ai_provider.py'
assert_no_line "$output" 'test: tests/test_scheduler.py'
write_fixture core/nurse_scheduling/ai/prompts/steps/role-and-truthfulness.md

printf 'change\n' >> "$fixture_root/core/nurse_scheduling/ai/prompts/system-steps.json"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_basic.py'
assert_line "$output" 'test: tests/test_ai_provider.py'
assert_no_line "$output" 'test: tests/test_scheduler.py'
write_fixture core/nurse_scheduling/ai/prompts/system-steps.json

printf 'change\n' >> "$fixture_root/core/tests/ai_fixtures/chat-export.json"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_basic.py'
assert_line "$output" 'test: tests/test_ai_provider.py'
assert_no_line "$output" 'test: tests/test_scheduler.py'
write_fixture core/tests/ai_fixtures/chat-export.json

printf 'change\n' >> "$fixture_root/core/tests/ai_eval/cases/basics/case.json"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_basic.py'
assert_line "$output" 'test: tests/test_preference_audit.py'
assert_no_line "$output" 'test: tests/test_scheduler.py'
write_fixture core/tests/ai_eval/cases/basics/case.json

printf 'change\n' >> "$fixture_root/core/tests/ai/testcases/basics/case.yaml"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_testcases.py'
assert_no_line "$output" 'test: tests/test_ai_basic.py'
assert_no_line "$output" 'tests: primary core suite (CP-SAT and CBC)'
write_fixture core/tests/ai/testcases/basics/case.yaml

rm -- "$fixture_root/core/tests/ai/testcases/basics/case.yaml"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_testcases.py'
assert_no_line "$output" 'tests: primary core suite (CP-SAT and CBC)'
write_fixture core/tests/ai/testcases/basics/case.yaml

printf 'change\n' >> "$fixture_root/core/nurse_scheduling/ai/pi/read.py"

git -C "$fixture_root" add core/nurse_scheduling/ai/pi/read.py
git -C "$fixture_root" commit -qm 'test: change AI fixture'
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'tests: none'
output="$("$fixture_root/scripts/test_core_affected.sh" --list --base HEAD^)"
assert_line "$output" 'test: tests/test_ai_basic.py'

write_fixture core/uv.lock
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'tests: primary core suite (CP-SAT and CBC)'
rm -- "$fixture_root/core/uv.lock"

rm -- "$fixture_root/core/tests/test_ai_provider.py"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_basic.py'
assert_no_line "$output" 'test: tests/test_ai_provider.py'
assert_no_line "$output" 'tests: primary core suite (CP-SAT and CBC)'
write_fixture core/tests/test_ai_provider.py

rm -- "$fixture_root/core/nurse_scheduling/ai/pi/read.py"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'test: tests/test_ai_basic.py'
assert_no_line "$output" 'tests: primary core suite (CP-SAT and CBC)'
write_fixture core/nurse_scheduling/ai/pi/read.py

rm -- "$fixture_root/core/tests/test_scheduler.py"
output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
assert_line "$output" 'tests: primary core suite (CP-SAT and CBC)'
write_fixture core/tests/test_scheduler.py

# The ordinary pytest discovery omits the fixed assignment replay.
for path in \
  core/tests/testcases/real/ward.yaml \
  core/tests/testcases/real/ward.assignment-01.csv \
  core/tests/testcases/real/ward.assignment-01.meta.json \
  core/tests/real/assignment_fixture.py; do
  write_fixture "$path"
  output="$("$fixture_root/scripts/test_core_affected.sh" --list)"
  assert_line "$output" 'test: tests/real/schedule_score_ground_truth.py'
  assert_line "$output" 'tests: primary core suite (CP-SAT and CBC)'
  rm -- "$fixture_root/$path"
done

printf 'change\n' >> "$fixture_root/web-frontend/src/app/page.tsx"
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'related: src/app/page.tsx'
set +e
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list 2>&1)"
status=$?
set -e
if [[ $status -ne 2 ]]; then
  printf 'Expected E2E source-change selection to fail with 2, got %d\n' "$status" >&2
  exit 1
fi
assert_line "$output" 'Pass relevant E2E spec paths explicitly, or use --full.'
write_fixture web-frontend/src/app/page.tsx

rm -- "$fixture_root/web-frontend/src/app/page.tsx"
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'tests: full Vitest suite'
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list)"
assert_line "$output" 'tests: full Playwright suite (isolated server)'
write_fixture web-frontend/src/app/page.tsx

printf 'change\n' >> "$fixture_root/web-frontend/vitest.config.ts"
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'tests: full Vitest suite'
write_fixture web-frontend/vitest.config.ts

printf 'change\n' >> "$fixture_root/web-frontend/e2e/helpers.ts"
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list)"
assert_line "$output" 'tests: full Playwright suite (isolated server)'
write_fixture web-frontend/e2e/helpers.ts

printf 'change\n' >> "$fixture_root/web-frontend/e2e/page.spec.ts"
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list)"
assert_line "$output" 'spec: e2e/page.spec.ts'
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'tests: none'
rm -- "$fixture_root/web-frontend/e2e/page.spec.ts"
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list)"
assert_line "$output" 'tests: full Playwright suite (isolated server)'
write_fixture web-frontend/e2e/page.spec.ts

write_fixture web-frontend/public/example.yaml
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'tests: full Vitest suite'
rm -- "$fixture_root/web-frontend/public/example.yaml"

write_fixture 'web-frontend/src/utils/spaced file.ts'
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'related: src/utils/spaced file.ts'
rm -- "$fixture_root/web-frontend/src/utils/spaced file.ts"

output="$("$fixture_root/scripts/test_core_affected.sh" --list \
  "$fixture_root/core/tests/test_scheduler.py")"
assert_line "$output" 'test: tests/test_scheduler.py'
output="$(AI_TEST_POSTGRES_BIN=/missing "$fixture_root/scripts/test_ai_postgres.sh" --list)"
assert_line "$output" 'test: tests/test_ai_history.py'
assert_line "$output" 'test: tests/test_ai_reconnect.py'
output="$(AI_TEST_POSTGRES_BIN=/missing "$fixture_root/scripts/test_ai_postgres.sh" --list \
  core/tests/test_ai_history.py::selected_case)"
assert_line "$output" 'test: tests/test_ai_history.py::selected_case'
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list --full)"
assert_line "$output" 'tests: full Playwright suite (isolated server)'

write_fixture web-frontend/src/app/ai-assistant/page.tsx
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list web-frontend/e2e/page.spec.ts)"
assert_line "$output" 'spec: e2e/page.spec.ts'
assert_no_line "$output" 'spec: e2e/ai-assistant-rendering.spec.ts'
rm -- "$fixture_root/web-frontend/src/app/ai-assistant/page.tsx"

set +e
output="$("$fixture_root/scripts/test_core_affected.sh" --list --base missing-ref 2>&1)"
status=$?
set -e
if [[ $status -ne 2 ]]; then
  printf 'Expected invalid Git base to fail with 2, got %d\n' "$status" >&2
  exit 1
fi
assert_line "$output" 'Unknown Git base: missing-ref'

mkdir -p -- "$fixture_root/bin"
printf '%s\n' \
  '#!/usr/bin/env bash' \
  'printf "mock ruff: %s\n" "$*"' \
  > "$fixture_root/bin/ruff"
printf '%s\n' \
  '#!/usr/bin/env bash' \
  'printf "mock ty: %s\n" "$*"' \
  > "$fixture_root/bin/ty"
printf '%s\n' \
  '#!/usr/bin/env bash' \
  'printf "mock pytest: %s\n" "$*"' \
  'if [[ ${MOCK_REPLAY_FAIL:-} == 1 && ${!#} == tests/real/schedule_score_ground_truth.py ]]; then exit 1; fi' \
  > "$fixture_root/bin/pytest"
printf '%s\n' \
  '#!/usr/bin/env bash' \
  'if [[ ${1:-} == */tests/collection.py ]]; then exec "$AFFECTED_TEST_PYTHON" "$@"; fi' \
  'printf "mock python: %s\n" "$*"' \
  'if [[ ${MOCK_SOLVER_PREFLIGHT_FAIL:-} == 1 && ${SKIP_UNAVAILABLE_SOLVERS:-} != true ]]; then exit 2; fi' \
  > "$fixture_root/bin/python"
printf '%s\n' \
  '#!/usr/bin/env bash' \
  'printf "mock bun: %s\n" "$*"' \
  > "$fixture_root/bin/bun"
printf '%s\n' \
  '#!/usr/bin/env bash' \
  'for arg in "$@"; do' \
  '  case "$arg" in' \
  '    --outputFile.json=*)' \
  '      if [[ ${MOCK_VITEST_ALL_SKIPPED:-} == 1 ]]; then' \
  '        printf "{\"numTotalTests\":2,\"numPassedTests\":0}\n" > "${arg#--outputFile.json=}"' \
  '      else' \
  '        printf "{\"numTotalTests\":0,\"numPassedTests\":0}\n" > "${arg#--outputFile.json=}"' \
  '      fi ;;' \
  '  esac' \
  'done' \
  'echo "No test files found, exiting with code 0"' \
  > "$fixture_root/bin/bunx"
chmod +x "$fixture_root/bin/ruff" "$fixture_root/bin/ty" "$fixture_root/bin/pytest" \
  "$fixture_root/bin/python" "$fixture_root/bin/bun" "$fixture_root/bin/bunx"

output="$(MOCK_SOLVER_PREFLIGHT_FAIL=1 PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_core_affected.sh" \
  core/tests/test_scheduler.py)"
assert_line "$output" 'mock ruff: format --check nurse_scheduling tests'
assert_line "$output" 'mock ruff: check nurse_scheduling tests'
assert_line "$output" "mock ty: check --python $fixture_root/bin/python"
assert_line "$output" 'mock pytest: -q --tb=short --disable-warnings --maxfail=1 tests/test_scheduler.py'
assert_no_line "$output" 'mock python: - pulp/highs'
output="$(PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_core_affected.sh" --full)"
assert_no_line "$output" 'mock python: - pulp/highs pulp/scip'
assert_line "$output" 'mock pytest: -q --tb=short --disable-warnings --maxfail=1 --solver-profile=primary tests'

write_fixture core/tests/testcases/real/ward.yaml
set +e
output="$(MOCK_REPLAY_FAIL=1 PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_core_affected.sh" 2>&1)"
status=$?
set -e
if [[ $status -ne 1 ]]; then
  printf 'Expected failed assignment replay to stop the affected check, got %d\n' "$status" >&2
  exit 1
fi
assert_line "$output" 'mock pytest: -q --tb=short --disable-warnings --maxfail=1 tests/real/schedule_score_ground_truth.py'
assert_no_line "$output" 'mock pytest: -q --tb=short --disable-warnings --maxfail=1 --solver-profile=primary tests'
rm -- "$fixture_root/core/tests/testcases/real/ward.yaml"

set +e
output="$(MOCK_SOLVER_PREFLIGHT_FAIL=1 PATH="$fixture_root/bin:$PATH" \
  "$fixture_root/scripts/test_core_affected.sh" core/tests/test_serve.py 2>&1)"
status=$?
set -e
if [[ $status -ne 2 ]]; then
  printf 'Expected unavailable solver preflight to fail with 2, got %d\n' "$status" >&2
  exit 1
fi
assert_line "$output" 'mock python: - pulp/highs'
assert_no_line "$output" 'mock pytest: -q --tb=short --disable-warnings --maxfail=1 tests/test_serve.py'
output="$(MOCK_SOLVER_PREFLIGHT_FAIL=1 PATH="$fixture_root/bin:$PATH" \
  "$fixture_root/scripts/test_core_affected.sh" --skip-unavailable-solvers core/tests/test_serve.py)"
assert_line "$output" 'mock python: - pulp/highs'
assert_line "$output" 'mock pytest: -q --tb=short --disable-warnings --maxfail=1 --skip-unavailable-solvers tests/test_serve.py'
output="$(MOCK_SOLVER_PREFLIGHT_FAIL=1 PATH="$fixture_root/bin:$PATH" \
  "$fixture_root/scripts/test_core_affected.sh" \
  core/tests/test_serve.py::test_optimization_runner_reports_invalid_input)"
assert_line "$output" 'mock pytest: -q --tb=short --disable-warnings --maxfail=1 tests/test_serve.py::test_optimization_runner_reports_invalid_input'

set +e
output="$(PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_frontend_affected.sh" \
  web-frontend/src/app/page.tsx 2>&1)"
status=$?
set -e
if [[ $status -ne 2 ]]; then
  printf 'Expected zero related tests to fail with 2, got %d\n' "$status" >&2
  exit 1
fi
assert_line "$output" 'mock bun: run lint --concurrency 2'
assert_line "$output" 'No related Vitest tests passed. Pass test paths explicitly or use --full.'

set +e
output="$(MOCK_VITEST_ALL_SKIPPED=1 PATH="$fixture_root/bin:$PATH" \
  "$fixture_root/scripts/test_frontend_affected.sh" web-frontend/src/app/page.tsx 2>&1)"
status=$?
set -e
if [[ $status -ne 2 ]]; then
  printf 'Expected all-skipped related tests to fail with 2, got %d\n' "$status" >&2
  exit 1
fi
assert_line "$output" 'No related Vitest tests passed. Pass test paths explicitly or use --full.'

printf '%s\n' \
  '#!/usr/bin/env bash' \
  'printf "mock bunx: %s; reuse=%s\n" "$*" "${E2E_REUSE_EXISTING_SERVER:-unset}"' \
  'if [[ $1 == vitest ]]; then' \
  '  if [[ ${MOCK_VITEST_FAIL:-} == 1 ]]; then exit 17; fi' \
  '  for arg in "$@"; do' \
  '    if [[ $arg == --outputFile.json=* ]]; then' \
  '      printf "{\"numPassedTests\":1}\n" > "${arg#--outputFile.json=}"' \
  '    fi' \
  '  done' \
  'elif [[ ${MOCK_PLAYWRIGHT_FAIL:-} == 1 ]]; then exit 18' \
  'fi' \
  > "$fixture_root/bin/bunx"
output="$(PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_frontend_e2e_affected.sh" \
  web-frontend/e2e/page.spec.ts)"
assert_line "$output" 'mock bun: run lint --concurrency 2'
assert_line "$output" 'mock bunx: playwright test --reporter=dot --quiet --max-failures=1 e2e/page.spec.ts; reuse=unset'
output="$(PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_frontend_e2e_affected.sh" \
  web-frontend/e2e/page.spec.ts -g 'one test' --reporter=line)"
assert_line "$output" 'mock bunx: playwright test --reporter=dot --quiet --max-failures=1 -g one test --reporter=line e2e/page.spec.ts; reuse=unset'
output="$("$fixture_root/scripts/test_frontend_e2e_affected.sh" --list --full -g 'one test')"
assert_line "$output" 'playwright args: -g one test'

combined_args=(web-frontend/src/app/page.tsx --e2e web-frontend/e2e/page.spec.ts -g 'one test')
output="$(PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_frontend_affected.sh" --list "${combined_args[@]}")"
assert_line "$output" 'related: src/app/page.tsx'
assert_line "$output" 'spec: e2e/page.spec.ts'
assert_line "$output" 'playwright args: -g one test'
assert_no_line "$output" 'mock bun: run lint --concurrency 2'
output="$(PATH="$fixture_root/bin:$PATH" "$fixture_root/scripts/test_frontend_affected.sh" "${combined_args[@]}")"
[[ $(rg -Fxc 'mock bun: install --frozen-lockfile --silent' <<< "$output") == 1 ]]
[[ $(rg -Fxc 'mock bun: run lint --concurrency 2' <<< "$output") == 1 ]]
rg -q '^mock bunx: vitest related .* src/app/page\.tsx; reuse=unset$' <<< "$output"
assert_line "$output" 'mock bunx: playwright test --reporter=dot --quiet --max-failures=1 -g one test e2e/page.spec.ts; reuse=unset'

set +e
output="$(MOCK_VITEST_FAIL=1 PATH="$fixture_root/bin:$PATH" \
  "$fixture_root/scripts/test_frontend_affected.sh" "${combined_args[@]}" 2>&1)"
status=$?
set -e
[[ $status == 17 ]]
if rg -q '^mock bunx: playwright ' <<< "$output"; then
  echo 'Expected combined check to stop after Vitest failed.' >&2
  exit 1
fi
set +e
output="$(MOCK_PLAYWRIGHT_FAIL=1 PATH="$fixture_root/bin:$PATH" \
  "$fixture_root/scripts/test_frontend_affected.sh" "${combined_args[@]}" 2>&1)"
status=$?
set -e
[[ $status == 18 ]]

printf 'change\n' >> "$fixture_root/web-frontend/src/app/page.tsx"
git -C "$fixture_root" add web-frontend/src/app/page.tsx
git -C "$fixture_root" commit -qm 'test: change frontend fixture'
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list)"
assert_line "$output" 'tests: none'
output="$("$fixture_root/scripts/test_frontend_affected.sh" --list --base HEAD^)"
assert_line "$output" 'related: src/app/page.tsx'

echo 'Affected-test selection checks passed.'
