# Daily Workflow

Portable process rules for everyday work in repositories that adopt this workflow. No session hook enforces them; repositories keep only automated Git hooks and CI gates.

## Mandate and Git

- Discovery, audit, and planning are read-only for source code (index and archive edits under `docs/work/` are documentation).
- Implementation, commit, push, PR, and live operations are separate scopes: act only within the authorized scope. Available tools or credentials do not expand the mandate.
- Exhaust legitimate paths within the mandate before asking the owner. Ask only for product or contract decisions, missing permissions, or credentials.
- Deployments, cloud resources, credentials, and product decisions require explicit owner approval.
- Default path for substantial changes: settled decisions → spec → owner review (with the [behavior model](behavior-model.md) when behavior depends on state or event order) → [launch](spec-launch.md) → scoped implementation → verification and review → authorized integration.
- Edit code, configuration, and tests in a dedicated branch and worktree (`<repo-root>/.worktrees/<name>`); keep the `main` checkout for reading current state. Docs-only edits are exempt.
- Stage only touched paths; never `git add .`. No direct pushes to `main`, force-pushes, or destructive resets.
- Preserve others' work: check status, branch, SHA, and diff before editing or committing. Close worktrees and branches you open when done, or list them in the closing report with path, branch, and state. Inventory all worktrees of a repository with `scripts/worktrees.mjs`; remove only your own merged clean ones, by name (`--remove <worktree>`); another session's needs owner authorization, because one just created also reads `merged-clean`.
- Active work index: when the repository keeps `docs/work/ACTIVE.md` (open specs, dependencies, shared contracts) and `docs/work/archive/`, read the index before starting. Update it when a spec opens or closes. At closure, move closed or superseded documents to the archive with `git mv` only once closure is demonstrable (merged PR or recorded decision), then fix the index and every link to the moved file in the same commit; references pinned to a commit or hash stay on the original path.
- Merging into `main` requires explicit owner authorization for that PR. Merging into non-`main` branches is within agent authority unless restricted by a mandate.

## Verification

Follow the repository's deterministic layers from cheapest to deepest before claiming completion:

1. **L1 — Types, schemas, and structural contracts:** typecheck, schema/codegen drift checks, and boundary contracts. Verify that touched test and helper paths are actually covered by the typecheck config rather than silently excluded.
2. **L2 — Static analysis and dead code:** fast lint on edit, type-aware lint, import/architecture boundaries, and unused-code checks. Do not bypass rules with inline disables or type escapes without a documented reason.
3. **L3 — Behavioral, contract, and real-runtime checks:** unit/behavioral tests, cross-package producer/consumer contract tests, property-based tests for invariants, and real persistence, browser, or asset-decoding checks when the contract is operational. Never replace persistence, browser, or external-service proofs with mocks.

Anti-green-washing rules:

- Claim an action complete only after verifying its result. Report merges with PR number and base branch; report pushes with the SHA present on `origin`.
- Skipped checks, timeouts, partial environments, or excluded paths are **unverified**, never green. Never weaken a gate to pass.
- An isolated rerun of one test never turns a failed suite or job green: rerun the failed gate as a whole on the final state.
- Keep evidence classes distinct: `process` (historical RED observed before the fix) versus `final_state` (re-run after the last relevant edit and bound to the final commit SHA or exact uncommitted diff).
- Keep delivery states distinct: verified locally, pushed to `origin`, integrated in target, verified on running SHA.
- Red gate: reproduce it, fix diff-introduced regressions within scope, and record unrelated issues separately. Classify a failure as **pre-existing** only if reproduced on the base revision in the same environment, and **flaky** only if repeated runs on the same revision disagree.
- **Promote mechanical defects to L2:** when verification or review uncovers a repeatable mechanical error (banned API, missing await, unsafe cast, broken import shape), propose a deterministic lint or static check in the repository instead of adding another line of prose.
- **Live-verification hygiene:** health-check a running instance (process, port, build, auth) before driving it and after any unexpected failure; tear down only processes started by your run without deleting proof artifacts; observe what a dry-run or test mode actually skips rather than trusting its name.
- Never include tokens, personal transcripts, or raw noisy tool dumps in messages, evidence, or PR comments.

## PR Phase

Order on every PR (single PR, spec into `pkg/*`, or package into `main`):

1. **Open draft PR** with `gh pr create --draft` in a shell tool, from the target repository's worktree, on the working branch toward the authorized target branch. In a multi-repository workspace, set the shell working directory to that worktree for both PR creation and readiness. Generic PR tools without a `repository` parameter can select the wrong repository and bypass the shell hooks. Link the PR using its full URL when the host supports linking. Include in the PR body: `ADR impact: none | NNNN | new`, `Spec: none | <id>`, and `Docs: none | <spec and ADR paths>`. Reviewers and fixers read document paths from the PR body instead of repeating them in briefs.
2. **Fast checks on the integrated diff, and their fixes:** the repository's lint checks, the repository's L1/L2 quick checks, and the L3 tests relevant to the touched files. Fix what fails and push.
3. **Conditional `simplify` pass.** After the fast-check fixes, run `simplify` once if the draft-opening hook emitted a `[simplify-review]` notice. The hook checks for at least 2 product files and at least 150 lines (additions plus deletions) via `git diff --numstat` on the draft diff. Run `cleaning-repo-with-knip` when warranted. Push any changes before independent review.
   - If the repository has a boundary inventory, follow [occasional formal verification](formal-verification.md) before independent review and pass its outcome to the reviewer.
4. **Independent review of the full diff**, only after steps 2 and 3, so the reviewer reads the checked and simplified diff: a fresh read-only context using the host's native code-review capability, one independent review per SHA. Focus review on contracts, states, concurrency, auth/privacy, test-oracle integrity, and L2 gaps — do not duplicate what L1/L2 already enforce. When the change has a [behavior model](behavior-model.md), the reviewer also gets its path and runs its code review check here, before `gh pr ready` and the gates. When the diff adds or changes tests, the reviewer also runs a **break check**: break the production code and confirm the tests turn red, for every added or changed test on security, privacy, or permissions, plus three others of their choice (all of them when fewer). Read-only covers the PR worktree and the hosting platform; the breaks happen in a disposable copy of the head in a temporary folder, which the reviewer deletes afterwards. A test that stays green is a P2 finding; so is a new test that repeats an existing one. Report each break and its result. When the reviewer cannot write or run tests, the coordinating thread runs the break check in such a copy before `gh pr ready`; a break that nobody can run is listed as unverified in the PR. Output P0–P3 findings with `file:line` and failure scenario.
5. **Fixes in one commit.** Evaluate each finding against code, contract, and evidence: fix the confirmed P0–P2 findings, or reject them with reasoning. For a red test, compare the expectation with the requirement, reproduce it on the base revision to establish a pre-existing defect, and rerun it on the same commit to establish flakiness. One thread fixes, reruns the affected checks, and makes one push.
6. **Delta-only review** if step 5 changed code, configuration, or tests: the second review covers only the changes, and repeats the break check on the tests they add or change. A [behavior model](behavior-model.md) check of those fixes finishes before `gh pr ready`.
7. **Gates on the final commit.** Once review is closed, run `gh pr ready <number>` as a standalone shell command with the actual PR number from the same repository worktree. If waiting for gate results or reviews on a host with PR watches, watch the full PR URL. Unwatch it when the PR work closes. The plugin hook then launches the repository's `gates:pr` script, if defined. Where the hook does not run, invoke the repository's gate command explicitly. Launching is not an outcome: verify the result on that head SHA in the gate statuses the repository declares, whether hosted CI or its own machines publish them, and react to every final result, including red or timed-out runs. If an outcome is missing, check the jobs still running before starting a missing gate. Proof is the commit status on the hosting platform, backed by the result file when produced. A hosted check that the repository declares out of use is ignored: do not investigate it, wait for it, or report it. Hosted CI in use follows the same split: it skips every gate job while the PR is a draft, starts on `ready_for_review`, and runs on pushes to `main` only, so the full CI runs once per final head; a fallback that reads hosted runs passes over a run whose jobs were all skipped. A skipped check from a draft run is not evidence: wait for the run that `ready_for_review` starts.
8. **Merge condition:** dependencies satisfied, review closed, and the required gates green on the final head. Only the repository's gate statuses count: a red hosted check that the repository declares out of use is not a blocker. Merging into `main` still needs the owner's authorization for that PR; verify the merge on the target.

Limits:

- After two fix rounds without convergence, stop and deliver `partial` with the open conflicts.
- A non-normative docs-only PR (touching no path read by test suites or CI guards) passes with documentation guards and agent verification: no full suites, no independent review.
- Every new head requires fresh step-7 gates: if the head changes, verify the required gates on the new head.

## Closing Report

For every substantial session report: context (repository, branch, SHA), modified paths, integration state (local, pushed, integrated) with commit or PR, checks run with command and outcome, checks not run and why, residual risks, and next step. List any left-open worktrees, branches, or temporary files.

## Process Budget

A new process hook or script enters only with the metric it aims to improve and by removing an existing one.
