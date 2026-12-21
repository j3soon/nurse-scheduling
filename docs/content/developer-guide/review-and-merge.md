<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Johnson Sun -->
<!-- This file is mostly AI generated. -->

# Review and Merge Guidelines

This repository combines human-written core logic with coding-agent-assisted
changes. Not every file carries the same correctness or operational risk. These
guidelines define how much human review each area requires before merging,
especially for large multi-commit branches.

## Core standard

This workflow adapts Google's
[Standard of Code Review](https://google.github.io/eng-practices/review/reviewer/standard.html)
to an agent-assisted repository:

- Approve a change once it clearly improves the overall health and capability of
  the system, even if it is not perfect.
- Spend human line-by-line review time where subtle defects have the highest
  impact. Validate lower-risk layers through outcomes, tests, and interactive
  checks instead.
- Separate blocking issues from optional polish. Log minor follow-ups instead of
  stalling a sound change.

## Review tiers

Match review depth to the area changed. When one commit spans multiple tiers,
apply the highest tier to the files that belong to it.

| Tier | Areas in this repository | Human review level | Primary validation |
| --- | --- | --- | --- |
| **Tier 1: Line-by-line human review** | Core solver logic (OR-Tools CP-SAT and PuLP/cuOpt solvers on solving the Schedule Spec), core test inputs (Schedule Spec YAMLs and CSVs under `core/tests/`), AI testcases (`core/tests/ai/testcases`), and Docker Compose files (`docker/compose*.yml`). | Full line-by-line diff review before merge. | Full affected and CI tests, plus solver benchmarks when solver logic changes. |
| **Tier 2: Contract and interface review** | Schedule Spec YAML schema (`core/nurse_scheduling/models.py`) and API entrypoints between components (FastAPI routes, request and response boundaries, CLI entrypoints). | Review schema entries, field names, defaults, and interface contracts. Line-by-line review of internal helper implementations is not required. | Automated tests and end-to-end behavior checks. |
| **Tier 3: Outcome and behavior verification** | CLI and exporter (`cli.py`, `exporter.py`, `export_defaults.py`), generated `.xlsx` fixtures, `web-frontend/` UI and state, compatibility and migration helpers (`compat.py`, `web-frontend/src/compat/`), privacy/anonymization/auth/sandbox implementations (`optimizer_privacy.py`, `restorePeopleIdsInXlsx.ts`, server auth and sandbox code), `AGENTS.md`, and `.github/workflows/`. | No line-by-line code review required. Review actual outcomes, UI behavior, and policy intent. | Interactive browser preview, sample-based `.xlsx` inspection (including real spreadsheet recalculation for formula changes), unit and E2E tests, and security scans when relevant. |
| **Tier 4: Experimental** | `core/nurse_scheduling/ai/` implementation (AI Assistant prompts, tools, and orchestration). | No line-by-line code review required. | Actual AI Assistant behavior, chat traces, and the human-reviewed `core/tests/ai/testcases`. |

Notes on specific areas:

- **Compatibility and migrations:** Compatibility helpers and browser migrations
  sit in Tier 3. They are validated by tests and behavior rather than
  line-by-line review, and backward compatibility is sometimes intentionally
  changed (for example, beta sections such as Export Layout fall back to
  defaults instead of converting values). Follow
  [Deployment and Compatibility](compatibility.md) for what contracts must
  remain intact.
- **Generated `.xlsx` fixtures:** Regenerated binary `.xlsx` fixtures cannot be
  fully verified one by one. Treat them as generated outputs and rely on
  sample-based validation at most.

### Documentation tiers

Documentation also follows a tiered review model based on who reads it:

| Documentation category | Examples | Human review level | Primary validation |
| --- | --- | --- | --- |
| **User-facing and narrative docs** | Root `README.md`, `docs/content/user-guide/`, `docs/content/timeline.md`, and `docs/content/developer-guide/design-rationale.md`. | Human review in general. | Strict docs build, link checker, terminology check, and screenshot accuracy. |
| **AI Assistant reference docs** | Docs consumed by the AI Assistant, such as `core/nurse_scheduling/ai/references/`. | Human glance to confirm schema descriptions and rules stay accurate. | Schema tests (`core/tests/test_ai_schema.py`) and AI Assistant behavior. |
| **Developer and agent notes** | `AGENTS.md` files, nested `README.md` files, and internal developer notes. | Review the policy intent of `AGENTS.md` changes. Other notes need no human review. | Strict docs build, link checker, and terminology check. |

## AI-generated file markers

New files written almost entirely by a coding agent carry a marker comment near
the top (`# This file is mostly AI generated.`,
`// This code is mostly AI generated.`, or
`<!-- This file is mostly AI generated. -->`).

The marker signals that the file was generated by an agent and has not undergone
line-by-line human review. Treat it as a hint, not a guarantee: some existing
files may have a missing or misplaced marker. Use the tier table above and the
actual diff to decide what needs close review.

## Merging large multi-commit branches

Large feature branches often iterate across dozens of commits, where later
commits replace earlier designs. Follow these steps to reduce merge risk without
reading every intermediate diff line by line:

1. **Inspect Tier 1 and Tier 2 files by final diff.**
   Compare the branch tip against `dev` for high-impact paths first, for example
   `git diff dev...HEAD -- core/nurse_scheduling/models.py 'docker/compose*.yml'`.
   Reviewing the final state avoids spending time on intermediate commits that
   were later rewritten.
2. **Flag policy and tooling changes.**
   Keep a change to `AGENTS.md`, `skills/`, CI workflows, or shared scripts
   with the implementation that it describes. Move a policy or tooling change
   that is unrelated to the branch into its own small pull request. Call out
   the remaining policy and tooling changes at the top of the pull request
   description.
3. **Require a Merge Readiness Summary.**
   Before asking for human sign-off on a large branch, have the coding agent
   provide a concise summary covering:
   - Every **Tier 1** and **Tier 2** file changed.
   - Any schema, compatibility, or migration impact on saved Schedule Specs,
     browser storage, Undo history, or tagged release frontends.
   - Any security, privacy, or untrusted-input changes.
   - Checks that automated CI did not cover, such as real Excel or LibreOffice
     recalculation, interactive preview checks, or manual walkthrough steps.
4. **Use adversarial agent review and triage as a pre-filter.**
   Run `skills/adversarial-review-against-dev` with
   `skills/triage-review-findings` before human review to catch logic bugs,
   edge cases, and missing tests in Tier 2 and Tier 3 code. Use the triage
   confirmed rules and stop rule to decide which findings to fix, ask only
   about open boundaries, and stop once no blocking findings remain. Treat
   agent review as a filter that improves the diff, not a replacement for
   Tier 1 human review.
5. **Verify real outcomes once on the final tree.**
   Run local CI (`skills/run-ci`) and do a short interactive smoke test in a
   [worktree preview](software-factory.md#4-preview-the-worktree). For exporter
   or formula changes, follow
   [Verify live XLSX formulas](compatibility.md#verify-live-xlsx-formulas) to
   run the Calc regression and check cached values and live recalculation in a
   real spreadsheet app.

## Block vs. approve criteria

**Block the merge** when any of the following holds:

- A **Tier 1** file has an unreviewed diff or a correctness defect.
- A **Tier 2** schema or API entrypoint introduces an unintended breaking change
  or unclear contract.
- Automated checks fail, or required outcome checks (such as real spreadsheet
  recalculation or browser preview) reveal broken behavior.
- The branch introduces a feature, scope, or policy change that you do not want
  in the repository.

**Approve the merge** (and optionally record follow-up tasks) when:

- All Tier 1 diffs, Tier 2 contracts, and Tier 3/4 outcome checks pass.
- Remaining comments are limited to minor Tier 3 UI polish, internal code style
  in behavior-verified modules, or non-blocking refactors.
