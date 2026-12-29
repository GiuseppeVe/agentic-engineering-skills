# Spec Implement Runtime Protocol

## Inputs and startup

Start from the approved spec and any contracts map or programme mandate. Complete [spec launch](../../development-process/references/spec-launch.md) and verify its closed Design Review is recorded before dispatching the first slice.

If the spec is assigned by a master (`coordinating-implementation-specs`) or resumes as its subthread, read [reporting to the master](reporting-to-master.md) and [programme messages](programme-messages.md) after reconciling local Git state, worktrees, and open checkpoints, before dispatching any slice. When a [spec mandate](spec-mandate.md) exists, reread it at launch and after resume, and honor its `paths`, `shared`, and overlap rules.

When the repository provides a host preflight script, run it on each machine before its first gate or push; when no master is present, present the owner once with the preflight summary and planned pushes/merges.

## Workspace and isolation

Use the lightest workspace layout that isolates concurrent mutations:

- One dedicated branch and worktree for the spec (`<repo-root>/.worktrees/<name>`).
- Parallel slices may run concurrently **only** when their prerequisites are integrated and their allowed files, ownership, and shared-contract surfaces are completely disjoint. Give each parallel slice its own isolated worktree branched from the verified base SHA; cap concurrency to available host capacity.
- Materialize every accepted prerequisite into a dependent slice's workspace through its accepted commit or verified diff before dispatching that dependent slice. Never let a dependent slice build on unverified or missing upstream state.
- Preserve unrelated worktrees, branches, and working-tree changes.

## Slice grouping and dispatch

1. Use the slices declared at launch in the `## Launch` table.
2. Dispatch **one persistent slice-implementer subagent** per slice so it keeps warm context across the whole slice. Supply:
   - the slice's expected outcome (or derived outcome from mapped `REQ-NNN` for older specs),
   - spec path, allowed files, constraints, and `risk` level (`standard` or `high`),
   - [slice contract](slice-contract.md), plus the spec thread's reachable address and mandate path when under a master.
3. Match models and reasoning effort to slice risk using only options available in the host, spec, or operator workspace configuration; keep `risk: high` or architecture-sensitive slices on a high-reasoning profile and record effective routing. Never silently substitute an unavailable provider or model.
4. Keep `spec-implement` as controller: do not write task implementation code directly in the controller thread unless the host cannot run subagents and the owner authorized inline fallback.

For a delegate launched asynchronously through a tool call, record its task ID and follow the tool's returned next action. Use the delegate's completion notification to resume, then check its status by task ID if the wake does not include the result. A blocking thread wait that is not attached to the delegate does not reliably wait for the task. Use a delegate-aware wait only when the launch tool explicitly returns one.

## Verification, high-risk checkpoints, and acceptance

- **Standard slices (`risk: standard`):** verify the slice implementer's uncommitted diff against allowed files, contracts, mapped `REQ-NNN`, and objective `final_state` L1–L3 check evidence (following [Verification](../../development-process/references/daily-workflow.md#verification)). No separate intermediate review subagent is required.
- **High-risk slices (`risk: high` or shared-contract changes):** before accepting the slice, dispatch a separate fresh-context clean-room review subagent using the host's native code-review capability. Pass only:
  1. the slice's expected outcome as amended by any parent- or owner-approved amendment,
  2. the spec path and approved amendments,
  3. the exact diff and objective command evidence.
  Exclude the slice implementer's conclusions, self-verdict, and prior review verdicts.
- If a high-risk review finds valid in-scope defects, route fixes back to the slice implementer (or an authorized fixer), rerun affected `final_state` checks, and verify the updated diff. Earlier `final_state` evidence is stale after any code edit.
- **Acceptance criteria:** accept a slice only when every `REQ-NNN` it closes is satisfied, and its part of any `REQ-NNN` a later slice closes is proven, with appropriate `final_state` evidence or an explicit spec `not applicable` basis, all required checks passed, the handoff's **Tests** item complete (a break marked `unverified` with its reason counts as complete; the `REQ-NNN` still needs its own evidence), and no blocker remains. A `done` report with unverified required items is `partial` and rejected for acceptance. A gap may remain deferred to a named later slice **only** when the launch table assigns it there; neither an implementer, a reviewer, nor an owner chat remark can reassign a deferral ad hoc.
- **Commit boundary:** slice implementers leave verified diffs uncommitted. After accepting a slice (and passing any required `risk: high` review checkpoint), `spec-implement` stages only the slice's paths and creates one local commit on the spec branch when commit authority is granted. Without commit authority, record the verified uncommitted diff state explicitly.
- **Convergence limits:** two negative reviews on the same module trigger one unified redesign with a state/event matrix rather than another patch loop; three failed attempts on the same slice escalate to the owner; a reviewer never prescribes the next unit of work.

## Integration and PR closeout

Integrate accepted slices in dependency order without replacing remote work or using force-push/reset. Verify the target SHA after each integration step.

Complete the spec only after every required `REQ-NNN` is closed with evidence or a supported `not applicable` basis, every slice is accepted, and the spec's expected outcome is verified on the integrated result. An open deferred `REQ` prevents spec completion.

When the assignment includes a PR, open one spec-level PR (not per-slice PRs) on the integrated candidate head by running `gh pr create --draft` in a shell tool toward the authorized branch, and follow [PR phase](../../development-process/references/daily-workflow.md#pr-phase) once: lint, quick checks and relevant tests on the integrated diff, and their fixes; conditional `simplify` and Knip per PR phase; only then an independent full-diff native review; confirmed P0–P2 fixes in one commit; delta-only review if fixes touched code; `gh pr ready <number>` as a standalone command; gates verified on that head SHA. After two fix rounds without convergence, stop and deliver `partial`.

A ready PR targeting a non-`main` branch is merged by the spec thread within mandate order, dependencies, and stops, followed by the continuous integration branch update in [Program orchestration](../../development-process/references/program-orchestration.md#spec-and-package-lifecycle). Any merge into `main` waits for explicit owner authorization. Complete authorized cleanup without deleting worktrees still holding unfinished work.

A spec that belongs to a package stays reachable until the package is in `main`: a finding that belongs to this spec on the package PR returns here through the master under a new mandate revision, and its fix reaches `pkg/*` through a new PR with `Spec: <id>`. When a mandate revision makes this thread close a single-spec package, follow [package closeout](../../development-process/references/package-closeout.md).

## Escalation and reporting

Ask the human (or master, when coordinated) only for structural contradictions, missing or conflicting acceptance criteria that change scope, unreadable required artifacts, a missing workspace, an unresolved subagent launch after safe checks, or missing authority for an assigned external action. Record assumptions for ordinary bounded choices.

Report each slice's base SHA, accepted commit (or exact verified uncommitted diff), mapped `REQ-NNN` status, checks and outcomes, findings, assumptions, blockers, and any PR, integration, or cleanup results. Use unified status `done`, `partial`, or `blocked`; never report `done` without verified final-state evidence.
