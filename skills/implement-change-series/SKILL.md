---
name: implement-change-series
description: Implement a user-authorized batch of small repository changes with an upfront plan and self-contained commits. Group related items, validate each slice, and maintain a reviewable commit series. Do not use for single changes, planning-only requests, or when the user asks to leave changes uncommitted.
---

# Implement Change Series

Turn a batch of small changes into a coherent, verified commit series. Preserve
the user's requested scope and let repository instructions govern Git, testing,
and style details.

Check `test -f /.dockerenv` and follow the root `AGENTS.md` environment rules
before choosing setup and validation commands.

## Plan the series

Before editing:

1. Read the repository instructions and the instructions for every affected
   module.
2. Inspect the worktree, current branch, configured Git identity, and the narrow
   code paths likely involved. Identify unrelated work and record the current
   `HEAD` as the series base. Track each commit created for the series so
   unrelated commits can be excluded later.
3. Present a concise plan that maps the requested changes to proposed commits.
   Call out any grouping that depends on what the implementation reveals.

Choose commit boundaries by behavior and revertability:

- Combine changes that implement one user-visible behavior, share a mechanism
  and its representative usage, or require the same validation path.
- Separate changes that can be understood, validated, and reverted
  independently.
- Do not group items merely because they touch the same file or module.
- Do not force one commit per requested bullet when a smaller coherent grouping
  is easier to review.
- Keep tests and directly related documentation with the behavior they verify.
  Update browser tests in the first commit that changes the behavior they
  check, even if a later commit improves the same UI.
- Fold minor whitespace, wording, marker, or metadata corrections into their
  related commit rather than making standalone cleanup commits.
- Keep commit bodies focused on rationale and behavior. Include validation only
  when it materially helps review, not as a routine successful-check summary.
- Apply the repository's plain technical English rule to commit titles and
  bodies. Explain the problem and resulting behavior before the mechanism.

For a refactor that crosses interfaces, map the affected producers and consumers
before porting code. Record the request/event fields, state ownership, stored
formats, and behavior that must survive each commit. Include the test selectors
that check those boundaries. Keep this map in the review artifact and limit it
to interfaces that change.

Review contract and migration decisions before implementation. Check failure
ordering, reconnect/idempotence, data preservation, and rollback where relevant.
Use an authorized review agent when it would help. This is a short design check,
not an approval gate or a replacement for a requested final adversarial review.

Use the reference branch as source material. Adapt one complete slice with its
callers and tests instead of copying whole modules whose interfaces differ.

## WIP mode

Use work-in-progress (WIP) mode only when the user opts in for the series.
Record its starting commit so the next turn can distinguish checkpoints from
existing work. Save
small, local `wip:` commits. Inspect the diff and keep the usual attribution.
Do not run lint or tests just to save a checkpoint. Run a check if the user asks
or if it is needed to diagnose a failure. Report the checkpoint as unvalidated
and leave it local.

When the user asks to prepare review commits, switch to the normal validation
workflow below:

1. Record the checkpoint tip in a temporary recovery reference. Rebuild the
   series as self-contained commits in an isolated checkout if the user is
   still reviewing the preview. Keep the tests and documentation with the
   behavior they cover.
2. Run full lint for the affected modules and the relevant tests at each
   proposed review commit. Fix failures in the commit that introduces them.
3. Compare the final tree with the approved checkpoint. Verify and report any
   intentional differences. Run the full local validation required for the
   series on the final tree before pushing. Keep CI enabled.

## Implement one slice at a time

For each planned commit:

1. For a regression, reproduce it with a focused testcase before fixing it.
   Record the specific failing assertion, then require the same testcase to pass
   with the fix. Run baseline comparisons in an isolated checkout with its own
   processes. Do not swap source files while another check or server reads them.
   Implement the smallest complete slice, including its necessary tests and
   documentation.
2. Run the narrow affected checks before committing. Confirm the command
   selected the intended tests because a successful run with every relevant
   test deselected is not validation. Diagnose missing tools or dependencies
   directly instead of rerunning a broad suite for more output. Use a small
   fixture for export edge cases. If a presentation change could affect the
   assignments or score shown in the export, replay a saved representative
   schedule and verify both without running the optimizer again.
   If checks and committing share a shell command, stop on a failed check.
3. Review the diff and whitespace. Stage or unstage entries as needed so the
   commit contains only the current slice. Preserve unrelated work.
4. Commit only after the slice is coherent and its affected checks pass. Follow
   the repository's identity, message, attribution, and post-commit inspection
   rules.

If inspection changes the natural grouping, briefly update the user before
proceeding. Do not accumulate work from later independent slices in an earlier
commit.

When integration checks fail, collect the failures from the focused deterministic
suite once without stopping at its first failure. Group them by shared interface
or invariant, fix each group, and rerun its failed cases and contrasting controls.
Use this diagnostic pass on the relevant unit/integration tests, not a full CI,
browser, or live evaluation run. Do not rerun a broad suite after each individual
fix. Broaden validation when the slice is coherent or a failure exposes a wider
dependency. Keep the final affected checks before committing.

While editing, run named tests directly. Use affected wrappers for the finished
slice and confirm they honor the intended filters. Group related browser specs
into one invocation to avoid rebuilding between specs. When both frontend
checks are needed, use the combined command in `web-frontend/AGENTS.md` to run
dependency reconciliation and lint once.

For AI backend or client changes, use the
[AI validation ladder](references/ai-validation.md) to choose focused, affected,
browser, and live checks. Run the tiers that cover the changed behavior.

## Incorporate corrections safely

Apply feedback to uncommitted work directly. Fold minor corrections into their
owning commit in an active, user-authorized unpublished series. Authorization to
commit that series includes these minor local rewrites. Keep independent behavior
changes as separate commits. Require explicit rewrite authorization for published
history or commits outside the active series.

When the user requests an amendment, fold the validated correction into the named
commit and update its description. Replay later commits in their original order.
Do not leave the correction as a separate follow-up commit.

For an authorized local history rewrite:

1. Immediately before rewriting, enumerate the complete commit path from the
   target through `HEAD` and ensure the worktree is suitable. Include commits
   added since the original task or plan.
2. Create a temporary recovery reference before changing history.
3. Fold the correction into the intended commit and replay descendants in their
   original order. If the correction was authored against the later tree,
   resolve it at the target to the behavior appropriate at that point and let
   descendants reapply their own changes.
   Inspect the target's net diff against its parent. Confirm that discarded
   settings or other abandoned changes are absent. Final tree equality alone
   does not show that each change belongs to the intended commit.
4. Once the recovery reference contains the intended final content, compare the
   rewritten final tree with it and require no content difference. If the
   rewrite intentionally changes content, inspect and validate that difference.
5. Inspect every changed commit message that could now be inaccurate. Update a
   target subject or body whose scope changed. Read each affected description
   against its parent in the rewritten history. Describe previous behavior
   directly instead of relying on discarded commits or removed implementation
   names. Confirm real paragraph breaks, required attribution, and nothing after
   the final attribution line.
6. Report the old-to-new hash mapping because all descendants may change. Remove
   the temporary recovery reference only after verification succeeds.

For a message-only rewrite, verify that each rewritten commit has the same
file tree as its original. Reuse recorded results for checks that do not
read Git metadata. When regrouping commits, validate intermediate commits
whose behavior or test coverage changes. Do not rerun checks on an unchanged
final tree only because the commit hash changed.

Never force-push rewritten history unless the user separately authorizes that
external change.

## Finish the batch

After the last slice:

1. Use the recorded commit list to identify every path affected by the series,
   then run appropriate combined validation. A contiguous series may use
   `base..HEAD`. If unrelated commits landed, derive the paths from the tracked
   commits instead. Do not rely on a helper that only sees uncommitted changes
   after the slices have already been committed. When the series changes
   `web-frontend/`, include the full E2E suite that its `AGENTS.md` requires
   before pushing.
2. Run the repository whitespace check over the contiguous series range or its
   tracked commits, then inspect the final worktree state.
3. Report the ordered commits, validation evidence, intentionally skipped
   expensive checks, and any remaining uncertainty.

Keep progress updates concise. The final report must stand alone without
requiring the user to reconstruct results from earlier updates.
