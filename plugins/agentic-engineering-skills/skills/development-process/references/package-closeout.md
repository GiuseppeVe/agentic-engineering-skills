# Package Closeout

Package closeout is the work between the last plan merge into `pkg/*` and the
merge of `pkg/*` into `main`. Exactly one thread owns it: it brings the package
to a green PR against `main` and fixes what belongs to no single plan. The
master never edits product code and never closes a package itself.

## Who closes

- **Package with more than one plan:** when every plan reports complete
  coverage, the last plan PR is merged into `pkg/*`, and that plan's thread has delivered its integration update, green
  or stopped on a red or conflict that is not its own, the master opens one
  user-visible closeout thread for the package.
  That thread invokes `development-process` and follows this reference. It is
  not a duplicate PR verification thread: no plan thread owns the PR to `main`.
- **Package with one plan:** that plan's thread closes the package; no new
  thread is opened. The master first commits on `pkg/*` a new revision of the
  plan mandate that makes the PR from `pkg/*` to `main` the delivery, then
  sends the brief below, which cites that revision. The mandate still bounds
  the paths: the master adds in a further revision any path that a fix against
  `main` requires. The thread keeps working under its own skill, so fixes
  still go through its subagents. Every fix is its own: the first row of the
  routing table does not apply.
- The master keeps every plan thread of the package reachable until the
  package is in `main`, because closeout findings return to them. A plan thread
  that has delivered and only waits there holds no capacity slot.

## Closeout brief

The master sends the brief as the first closeout message and records the
thread, the brief, and its revision in the contracts map. A change to the
brief is a new recorded revision, not a chat-only message. Include:

- the master's reachable address and the reserved decisions;
- package, `pkg/*` branch and head SHA, `integration/<map>` SHA with its last
  suite result, and the package manifest path;
- the contracts map with its specs and plans, at their revisions or SHAs: they
  are the closeout perimeter;
- each plan ID of the package with its merged PR and mandate path;
- workflow pointers, authorizations in the owner's own words, limits, and the
  required closing report.

## What the closeout thread does

0. **Coverage check, blocking.** For each plan of the package manifest, compare
   the tasks of the plan with the tasks delivered and the tasks deferred by an
   owner decision with an issue. Any other task makes the closeout `blocked`
   before the PR to `main` is opened: report the uncovered tasks per plan to
   the master. The closing report includes a coverage table per plan: total
   tasks, delivered, deferred with issue link.
1. Check that `integration/<map>` contains the `pkg/*` head, then read its
   suite result. The master routes here every integration red or merge
   conflict of this package that belongs to no single plan, and the closeout
   thread fixes it. When the cause lies in another package, report it to the
   master and open the PR only after the master confirms that this package
   holds no cause of that red.
2. When `main` has moved and the PR conflicts, or the repository requires an
   up-to-date head, merge `main` into `pkg/*` and resolve the conflicts. No
   rebase, reset, or force-push: the plan merge commits stay in the history
   that the package manifest check reads.
3. Open the single PR from `pkg/*` to `main` with `gh pr create --draft` and
   follow [PR phase](daily-workflow.md#pr-phase) on the whole package diff,
   with `Plan: none` in the PR body. Wherever the PR phase says to fix, route
   the finding first with the table below. Its `simplify` and Knip step covers
   only what spans plans. The two-round limit counts the closeout thread's own
   fix rounds.
4. After each push to `pkg/*`, merge `pkg/*` into `integration/<map>` and rerun
   the integration suite, as plan threads do after their merges. Resolve on
   `integration/<map>` a conflict that this merge produces; when the resolution
   needs a change in another package, send the master a question.
5. After review is closed, run `gh pr ready <number>`, verify the gates on the
   final head, and deliver the status line of
   [Program orchestration](program-orchestration.md#child-delivery) to the
   master, with the list of contract adjustments made. The master asks the
   owner for the merge into `main` and shows that list. The closeout thread
   merges only after the owner's authorization for that PR and head, verifies
   the merge on `main`, and completes the authorized cleanup.

## Routing a finding

A finding belongs to one plan when the fault is in that plan's own work: the
plan fails one of its requirements or acceptance criteria, or code that it
delivered is defective on its own, even when no stated requirement names the
defect. When every plan is sound on its own and they fail only together, or
only against `main`, the finding belongs to no single plan, even when the fix
edits files inside a plan's paths.

| Finding | Who fixes it |
| --- | --- |
| Belongs to one plan | That plan's thread. The closeout thread reports file, check, and evidence to the master, who routes it under a new mandate revision. The plan thread fixes on a branch from the current `pkg/*` head and merges a new PR into `pkg/*` with `Plan: <id>`, with its usual PR phase and integration update; the package manifest keeps the plan's original PR. The closeout thread leaves that plan's paths alone until the fix lands, then re-verifies the new head, since a new push voids earlier proofs. |
| Belongs to no single plan: a conflict with `main`, plans that fail only together, or a contract of the contracts map that must be adjusted for the plans to work together | The closeout thread, on `pkg/*`, as long as the fix stays inside the specs and plans of the map and touches no reserved decision of the brief. It reports each contract adjustment to the master when it pushes it; the master records it in the contracts map and notifies the affected threads. No owner decision is needed. |
| Specs and plans of the map cannot both hold, the fix needs behavior outside them, or it touches a reserved decision | Nobody yet. The closeout thread stops that fix and sends the master a question that names the conflicting texts and the blocked step; the master brings the decision to the owner. Independent closeout work continues; deliver `blocked` only when nothing else can proceed. |
