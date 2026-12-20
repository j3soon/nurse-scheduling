---
name: triage-review-findings
description: Decide which verified review findings are worth fixing, ask the user only about general boundaries, and stop review rounds at an agreed bar. Use with adversarial-review-against-dev and resolve-review-comments, and for repeated review-and-fix rounds. Do not use to find defects, which the review skills cover.
---

<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Johnson Sun -->
<!-- This file is mostly AI generated. -->

# Triage Review Findings

Reviewers, including review bots and review agents, always find something
more. The implementer decides what is worth fixing and when to stop.

## Ask about boundaries, not findings

- Group the verified findings by the boundary that they test, such as "what
  an unchanged edit may change" or "what anonymization removes".
- Ask the user one short question for each open boundary. State the proposed
  rule, one concrete example, and your recommendation.
- Do not list the findings for the user to judge one by one.
- Add each confirmed rule to [Confirmed rules](#confirmed-rules), so later
  rounds apply it without asking.

## Confirmed rules

1. **Round trip.** Opening an entry in a form and saving it without changes
   keeps the same YAML. Only trimmed whitespace and dropped values that equal
   the backend default may differ. For a beta feature, the backend accepts only
   keys that the form can edit. Fix a violation.
2. **Frontend subset.** The web frontend supports a subset of the backend
   Schedule Spec format. The AI Assistant's validator for that subset and the
   browser importer must agree on which Schedule Specs they accept.
3. **Transparent anonymization.** A privacy transform sends a placeholder for
   data that the result shows and restores the original in the result, as the
   person ID restoration does. Removing data that the result shows is a
   defect.
4. **Unreleased formats.** A format that existed only in an unmerged branch
   gets no compatibility code. Remove that code before the merge. If a released
   beta Export Layout needs its values reinterpreted, use Defaults and warn
   when loading it, as with retired style and count rules.

## Working defaults

Confirm a change to these defaults with the user.

- Fix: a wrong schedule or workbook content, a silent change to user data, a
  crash or a blocked workflow on realistic input, a security issue, or a
  regression against `dev` or a tagged release.
- Skip: style, naming, refactoring, extra tests for covered behavior, limits
  that no realistic input reaches, races between separate tabs or terminals,
  and cosmetic normalization. Give a one-line reason.
- Ask: a product, UX, or policy choice that no rule covers.

## Review rounds

1. A review agent reports verified findings with how a user reaches each one
   and what goes wrong.
2. Check the findings that change a decision. Apply the confirmed rules.
3. Ask the open boundary questions in one short message, then wait.
4. Fix and commit the confirmed findings. Give the next review agent the
   declined findings so that it does not report them again.
5. Stop when a round has nothing that the rules mark Fix and the user agrees.
