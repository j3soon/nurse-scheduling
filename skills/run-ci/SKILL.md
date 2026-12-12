---
name: run-ci
description: Run and fix the repository's local CI checks when asked to "Run CI", "Run all CI", or verify all CI locally. Runs offline vendor integrity checks, documentation link-checker, worktree helper, and worktree preview tests, dependency pin checks, ShellCheck, actionlint, Ruff lint of the Python outside core, core lint and type checks, and the primary core pytest suite with coverage for CP-SAT and CBC, excluding optional backend sweeps and explicit real-scenario tests, then runs frontend lint, build, unit coverage, and Playwright E2E tests. Fix failures and rerun until the full script passes.
---

# Run CI

Run the bundled script from any directory by calling it with an absolute path
to the skill folder:

```bash
bash /path/to/skills/run-ci/scripts/run-ci.sh /path/to/repository
```

Resolve `scripts/run-ci.sh` relative to this skill directory, not the target
repository. When the repository path is omitted, the script uses the current
working directory.

Check `test -f /.dockerenv` first, per the root `AGENTS.md` environment
rules. Pass the repository root from `git rev-parse --show-toplevel`
(`/app` in a dev container), and never create another virtual environment
inside a dev container, where the active `/opt/venv` holds the locked packages.

The script intentionally:

- Runs offline vendor integrity checks and their regression tests, followed by
  documentation link-checker, worktree helper, and worktree preview regression
  tests and the dependency pin check, before the module checks.
  The Check Vendor Integrity workflow separately compares the pinned upstream
  npm package. Local CI does not require that network request.
- Runs ShellCheck on tracked `*.sh` files and actionlint on the GitHub
  workflows. Core's `lint` uv group installs both tools.
- Runs Ruff lint with the core settings on tracked Python files outside
  `core/` and the vendored `thirdparty/`, such as `scripts/` and the skill
  scripts. Without `--config`, Ruff finds no settings there and uses its
  defaults.
- Uses `--solver-profile=primary` for the complete CP-SAT and CBC schedule
  fixture sweeps, CP-SAT workbook fixtures, and low-level OR-Tools adapters.
  Other backend sweeps remain available with `--solver-profile=all`.
- Does not explicitly run the three `core/tests/real/schedule_*.py` scenarios.
- Runs core Ruff format checking, Ruff lint, the ty type check, and the
  remaining normal pytest suite with coverage.
- Uses compact test output flags to keep CI output small. pytest uses the
  flags from `scripts/test_core_affected.sh`
  (`-q --tb=short --disable-warnings --maxfail=1`). Playwright uses
  `--reporter=dot --quiet --max-failures=1`, matching
  `scripts/test_frontend_e2e_affected.sh`. Vitest coverage uses
  `text-summary` reporting instead of the per-file text table. Run focused
  tests with
  `--log-cli-level=INFO` when solver or job logs are needed.
- Runs frontend lint, build, unit coverage, and every E2E test. Skip the optional
  minified-bundle coverage report. Unit coverage already executes those tests,
  so do not run a duplicate unit test command.
- Does not upload coverage or artifacts.

When validating AI persistence, configure an isolated PostgreSQL test database
before running the script. Follow the
[container recipe](references/postgresql.md)
and export `AI_HISTORY_TEST_POSTGRES_URL` in the shell that starts CI. The script
inherits that setting. Without it, the PostgreSQL tests skip. Report that limit
instead of claiming that a green CI run validated database recovery.

Dev images can omit optional solver packages. The Python 3.14 cuOpt image omits
`highspy`, because no wheel exists for that version. pytest then skips the
matching `requires_solver` checks automatically. Report that limit, and rely on
GitHub CI or the standard dev image for that solver coverage. An installed but
broken runtime still fails, so do not pass `--skip-unavailable-solvers` to
silence it or build the missing package from source.

Do not replace the script with affected-test commands or add optional solver
sweeps. When a check fails, diagnose and fix the underlying error while
preserving repository conventions and unrelated user changes. Run a focused
check when useful to verify the fix, then rerun the bundled script from the
beginning. Repeat until the full script passes.

If Playwright reports only that `config.webServer` could not start, inspect
`web-frontend/playwright.config.ts` and run its build step directly with the same
environment. Save stdout and stderr under the repository-root `artifacts/`
directory. The compact `--quiet` output can hide build and TypeScript errors.
Fix the reported cause before repeating the full script.

Do not weaken, skip, or alter checks merely to make CI pass. If a required
dependency or Playwright browser is missing, install it using the repository's
documented setup commands, then rerun the script. Report a blocker only when
the failure cannot be fixed locally.
