---
name: coordinating-implementation-specs
disable-model-invocation: true
description: Coordinate an approved contracts map of implementation specs, running compatible spec threads in parallel and managing dependencies, integration, and closeout.
---

# Coordinating Implementation Specs

Coordinate an approved multi-spec programme; you are the sole author of its
contracts map. Delegate spec execution and verification to subordinate spec
threads (`spec-implement`). For a standalone spec, invoke `spec-implement`
directly with the host's native invocation command.

At launch and on every resume, read
[master–spec dialogue](references/master-spec-dialogue.md) and the shared
[programme messages](../spec-implement/references/programme-messages.md)
definition; each spec thread follows its side in
[reporting to the master](../spec-implement/references/reporting-to-master.md).
The master decides routing, readiness, and resumption within the mandate and
escalates only reserved choices to the owner.

Run-conduct and spec/package lifecycle rules live in one place:
[Program orchestration](../development-process/references/program-orchestration.md).
Apply them and point briefs there without restating them. At programme start,
when the repository provides a host preflight script, run it on every machine
before its first gate or push, present the owner once with the list of planned
pushes and merges, and create the `integration/<map>` branch.

## 1. Sources, dependencies, and parallelism

Read repository instructions, workflow docs, the contracts map, and the approved
specs. On resume, reconcile these sources against ledgers, threads,
branches, and live PRs; document recency or unchecked boxes never prove
integration.

For each dependency, identify consumer, component, producer, target with
revision, and availability proof. A commit only in the producer's feature
branch does not unblock the consumer. Preserve enough state to resume partial
integrations cleanly.

**Launch compatible spec threads in parallel** when prerequisites are met: use
the contracts map to verify absence of collisions or explicit handling
(ownership, compatibility, coordination). Apply map order and stop points only
to affected specs; keep independent specs moving. Respect host capacity limits.

Preserve checkouts, forks, sessions, and processes outside the programme,
including during cleanup. Bring to the owner a changed
requirement, a behavior the specs leave open, or a reserved decision; use
already-granted mandate authority for the rest.

The contracts map is the boundary between specs. For every shared file and
contract it names one holder spec, and a conflict there belongs to that spec.
You manage it: threads report the conflict to you and never settle it among
themselves. Decide, have the holder's thread make the change, update the map
and the mandates, and notify the affected threads. If the map names no holder,
name one first. A contract adjustment that stays inside the map's specs and
touches no reserved decision is not an owner decision, before or during
closeout. A change to a requirement goes to the owner.

Authorize spec threads only within the perimeter of the contracts map and
the approved specs. Each out-of-perimeter request requires explicit user
approval; one granted exception never authorizes subsequent requests.

## 2. Assign one visible thread per spec

Create **one user-visible spec thread** that invokes `spec-implement` with the
host's native command and receives the paths of the spec and the contracts map. The
thread runs [spec launch](../development-process/references/spec-launch.md).
Each spec thread coordinates its own slice-implementer and high-risk review
subagents under `spec-implement`, and owns its ledger, full PR phase,
authorized merge, and cleanup.

Spec coordination requires visible subordinate threads, **not substitute CLI
loops**. If the host cannot create them, report `blocked`. Repository gate and
review commands remain allowed. The master does not launch a duplicate PR
verification thread for a spec PR; the package closeout thread of section 4
is not a duplicate.

Before delegating a spec thread, commit the
[spec mandate document](../spec-implement/references/spec-mandate.md) in its
branch and, on `pkg/*`, commit or update the
[package manifest](references/package-manifest.md) in the same step that
updates the contracts map ([dialogue procedure](references/master-spec-dialogue.md)).
When the thread sends its launch, commit the revision that fixes `paths` and
reply with it: the first slice waits for that revision.
Never choose or drop CI gates: the project's versioned map selects them.

Include in each spec brief:

- the master's reachable address, spec mandate (path and revision), and
  reserved decisions;
- workflow pointers; readable spec and map paths with revisions/SHAs;
- the whole spec, never a subset; its dependencies and stop points from the
  contracts map;
- `spec-implement`, project, branch, base SHA, and worktree constraints;
- `pr_base`; `integration_target` only when explicitly planned;
- authorizations, limits, known base failures, and required closing report.

Resolve missing references before launch. On new runs the spec thread creates
its branch and worktree; on resume it reconciles existing ones against its
ledger. Pass sources and constraints without injecting implementation code or
rewriting behavior.

## 3. Track threads and update the map

Use host notifications or compact snapshots. On wake, reconcile open questions,
decisions awaiting delivery, and arrived results; verify receipt before
resending, and ensure a duplicate response produces only one step. Record spec,
confirmed ID, host, branch/worktree, revisions, and status in canonical state.
Keep provisional IDs distinct: pending launches occupy a slot without counting
as confirmed running threads.

Timeouts, queued messages, and turn endings do not complete a spec. For missing
evidence, continue on the same thread. If waiting on the owner, state the exact
action needed and hold the slot. Create a replacement thread only after a
confirmed failure or closure, reconciling identity, output, and Git state.
Never bypass a denial through another thread. Compatible specs continue in
available slots.

Verify reports against actual commits, targets, worktrees, and check results;
distinguish invoked skills, completed work, and applied fixes. Route fixes and
re-verification back to the same spec thread. For blockers, identify root
cause, owner, and unblock condition, applying only authorized retries.

Update the contracts map after merges, decisions, or dependency changes with
evidence and revisions; notify affected threads. When a merge unblocks a
dependency, notify the spec thread that waits on it: it resumes its suspended
slices without a new mandate. When adding a spec or opening
its PR, update the package manifest in the same step; a perimeter change is a
new committed revision of the spec mandate. Conflicts between specs follow
section 1; during package closeout the closeout thread owns the conflicts
with `main`.

## 4. Verify readiness, authorize, and close

Each spec thread follows [PR phase](../development-process/references/daily-workflow.md#pr-phase)
with any more specific rules of the receiving repository. Keep concrete
commands and procedures in repository documents.

Receive PR URL, base, final head SHA, readiness evidence, and blockers; slice
acceptance does not substitute for spec-level PR readiness. Verify the
authorized integration path and record head and perimeter before proposing an
action; readiness and merge authorization remain distinct and open obligations
stay visible.

A spec thread merges its own ready PR into a non-`main` branch within mandate
order, dependencies, and stops; only merges into `main` wait for explicit owner
authorization. After merge, the spec thread updates the target, runs the
integration branch check, and finishes required cleanup and index updates.

When every spec of the package reports complete coverage, or each residual
requirement has an owner deferral, and the last spec thread has delivered the
integration update, assign the
[package closeout](../development-process/references/package-closeout.md):
open one visible closeout thread for a package with more than one spec, or
assign it to the spec's thread through a mandate revision when the package has
one spec. That thread owns the PR from `pkg/*` to `main`, its PR phase, and
the fixes that belong to no single spec, including contract adjustments inside
the map's specs; record each in the map, notify affected threads,
and list them when asking the owner for the merge. Route a finding that
belongs to one spec back to its thread under a new mandate revision. Specs that
cannot both hold, a fix outside them, or a reserved decision go to
the owner. Never edit product code or close a package yourself.

Master-declared readiness never widens the mandate: respect explicit owner
approval for `main` and repository command gates, reusing valid green statuses.
Verify integration SHA, checks, and cleanup in the closing report; update the
map and archive a thread only after verified closure. A spec thread that
belongs to a package stays open until that package is in `main`; once it has
delivered it holds no capacity slot. Unblock dependent items
immediately per the map without waiting for unrelated specs.

Report status per spec/package, next actions, blockers, and decisions needed,
separating pass, fail, and not run as well as implementation, integration, and
release. Close the programme when every planned unit and closure is verified or
the owner re-scopes the programme.
