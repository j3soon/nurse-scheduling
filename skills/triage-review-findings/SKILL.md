---
name: triage-review-findings
description: Decide which verified review findings are worth fixing, ask the user only about general boundaries, and decide after each round whether to stop the review loop. Use with adversarial-review-against-dev and resolve-review-comments, and for repeated review-and-fix rounds. Do not use to find defects, which the review skills cover.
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
   Schedule Spec format. The browser importer converts legacy formats to the
   current format. It keeps syntax that the backend accepts but the web UI
   cannot edit, and warns about it. It rejects input that the backend rejects,
   such as a misspelled value. The AI Assistant's validator accepts only valid
   Schedule Specs in the current format of that subset. It need not accept
   legacy formats. Every Schedule Spec that the AI Assistant's validator
   accepts must load in the browser importer with the same meaning.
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
  and cosmetic normalization. Give a one-line reason. Fix races that can lose
  data or delete work, and races that repository guidance requires the code to
  handle, such as Clear history across tabs.
- Ask: a product, UX, or policy choice that no rule covers.

Split the Fix findings into two levels. The stop rule counts only the first.

- **Blocking:** a user reaches the defect in ordinary use, with realistic input
  and a documented workflow, or the finding breaks a confirmed rule.
- **Minor:** every other Fix finding, such as a stale doc sentence, an unclear
  message, or a defect that needs rare input.

A finding that a follow-up approved by the user already covers is not blocking,
even when it breaks a confirmed rule. Add it to that follow-up.

## Review rounds

1. A review agent reports verified findings with how a user reaches each one
   and what goes wrong. Give it the confirmed rules, the declined findings, the
   approved follow-ups, and the user's request. Describe each follow-up by the
   class of defect that it covers, not by one example. From round 2 on, ask
   it for blocking findings in the whole range and for minor findings only in
   the commits after the previous round.
2. Check the findings that change a decision. Apply the confirmed rules.
3. Ask the open boundary questions in one short message, then wait.
4. Record minor findings as pending, then apply the [stop rule](#stop-rule)
   before you fix anything. It decides which findings to fix, or whether to
   ask a design question instead.
5. Fix and commit the findings that the stop rule keeps. Give the next review
   agent the declined findings so that it does not report them again.

## Stop rule

Apply this rule after each round. Do not ask the user whether to continue.

- **Continue** when the round found at least one blocking finding. Fix those
  findings, then start the next round.
- **Stop** when the round found no blocking finding. Fix pending minor findings
  from this and earlier rounds if each fits one small commit. Leave a finding
  that an approved follow-up covers to that follow-up. Report the rest and end
  the loop. Do not start another round.
- **Stop and ask** when the loop does not converge. That is the case when a
  round finds at least as many blocking findings as the round before, and most
  of them are in code that the previous round's fixes added. The fixes then add
  special cases. Ask one design question instead of fixing them.

Open questions and the user's answers do not start a full round. After you
implement an answer or a change that the user requests, review only those
commits once. Then apply the stop rule to that review.

Start each round report with the decision and its reason, for example:
"Stop: round 3 found no blocking finding. 2 minor fixes, 3 skipped." Do not
offer another round after a stop. If the user asks for one, give the stop
reason in one sentence and wait. Run the round only when the user repeats the
request or names a concern to check. A named concern gets a review of that area
only.
