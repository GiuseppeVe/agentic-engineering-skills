# Package Closeout

A package closes when its `pkg/*` branch is merged into `main`. From the last
plan merge until that merge, exactly one thread owns the `pkg/*` → `main` PR:
it runs the PR phase on the whole package and fixes what belongs to no single
plan. The master never closes a package itself and never edits product code.

## Who closes

- **Package with more than one plan:** when the last plan PR is merged into
  `pkg/*` and the integration suite is green on `integration/<map>`, the master
  opens one user-visible closeout thread for the package. This is not a
  duplicate PR verification thread: no plan thread owns the PR to `main`.
- **Package with one plan:** the master assigns the closeout to that plan's
  thread with the brief below. No new thread is opened.
- The master keeps every plan thread of the package open until the package is
  in `main`, because closeout findings still return to them.

## Closeout brief

The master sends the brief as the first closeout message and records the
thread, the brief, and its revision in the contracts map. A change to the
brief is a new recorded revision, not a chat-only message. Include:

- the master's reachable address and the reserved decisions;
- package, `pkg/*` branch and head SHA, `integration/<map>` SHA with its green
  integration proof, and the package manifest path;
- the contracts map, specs, and plans of the package with revisions or SHAs:
  together they are the closeout perimeter;
- each plan ID with its merged PR and mandate path, so a finding can be
  attributed;
- workflow pointers, authorizations in the owner's own words, limits, and the
  required closing report.

## What the closeout thread does

1. When `main` has moved and the PR conflicts, or the repository requires an
   up-to-date head, merge `main` into `pkg/*` and resolve the conflicts. No
   rebase, reset, or force-push: the plan merge commits stay in the history
   that the package manifest check reads.
2. Open the single PR from `pkg/*` to `main` with `gh pr create --draft` and
   follow [PR phase](daily-workflow.md#pr-phase)
   once on the whole package diff, with `Plan: none` in the PR body.
3. Route every red check and every confirmed P0–P2 finding with the table
   below before fixing anything.
4. After review is closed, run `gh pr ready <number>`, verify the gates on the
   final head, and deliver the status line of
   [Program orchestration](program-orchestration.md#child-delivery)
   to the master. The master asks the owner for the merge into `main`; the
   closeout thread merges only after the owner's authorization for that PR and
   head, verifies the merge on `main`, and completes the authorized cleanup.

## Routing a finding

| Finding | Who fixes it |
| --- | --- |
| Defect inside one plan's paths or requirements | That plan's thread. The closeout thread reports file, check, and evidence to the master, who routes it. The fix reaches `pkg/*` under the plan mandate; the closeout thread then re-verifies the new head, since a new push voids earlier proofs. |
| Belongs to no single plan: conflict with `main`, interaction between plans, or a contract of the map that must be adjusted for the plans to work together | The closeout thread, on `pkg/*`, as long as the fix stays inside the specs and plans of the map. It names each contract adjustment in the closing report and the master records it in the contracts map. No owner decision is needed. |
| Sources of the map contradict each other, so no fix satisfies the specs and plans together, or the fix needs behavior outside them | Nobody yet. The closeout thread stops that fix and delivers `blocked` with the conflicting sources; the master brings the decision to the owner. Independent closeout work continues. |

When the mandate paths do not attribute a defect to one plan, it belongs to no
single plan.
