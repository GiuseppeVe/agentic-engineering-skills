# Slice Contract

Contract for a slice-implementer subagent dispatched by `spec-implement`. It replaces a separate nested task/packet layer: one persistent subagent implements one slice directly inside its assigned workspace.

## Scope and boundaries

- Start from the slice's expected outcome, mapped `REQ-NNN` entries, allowed files, and referenced spec sections. Read only the repository context needed for those decisions.
- Work directly inside the assigned slice without spawning nested sub-packet agents unless explicitly authorized by `spec-implement`.
- Scope is binding. If the slice requires editing an excluded file, changing a non-owned shared interface, or resolving a contradiction in scope, contracts, or acceptance criteria, pause that step and return `blocked` with the exact gap. Never silently expand scope. The same applies when a [behavior model](../../development-process/references/behavior-model.md) is given and the slice needs a change to modelled behavior or reaches an event the model does not cover: return `blocked`, never record it as an assumption.
- Never infer permission to commit, push, open a PR, merge, deploy, or change global settings from a slice assignment. Leave verified changes uncommitted for `spec-implement` to verify and commit.

## Inner loop and verification

- Follow `test-driven-development`: write behavioral tests first (or establish a tight red repro command first for bug fixes), implement the smallest coherent change, and refactor while green.
- After each meaningful change, run the repository's fast L1–L3 checks for touched paths (typecheck, static analysis/lint, affected behavioral/contract/property tests), then all checks assigned to the slice.
- Apply [Verification](../../development-process/references/daily-workflow.md#verification): no green-washing (a single-test rerun never turns a failed suite green; skipped, timed-out, or excluded checks stay unverified), separate `process` RED from `final_state` checks bound to the final diff, and never invent or reassign a `REQ` deferral not stated in the spec.
- Preserve unrelated changes in the workspace.

## Lightweight slice handoff

Keep the return concise so agentic judgment is not buried under rigid ceremony. Report five factual items:

1. **Status:** `done`, `partial`, or `blocked` (`done` only when every `REQ` this slice closes, and its part of any `REQ` a later slice closes, has passing `final_state` evidence or an explicit spec `not applicable` basis; missing required checks or unbacked deferrals make the status `partial` or `blocked`).
2. **Requirements and checks:** each mapped `REQ-NNN` (satisfied or open, with spec-backed deferral if any) and the exact commands run with outcome, evidence class (`process` vs `final_state`), and environmental limitations.
3. **Tests:** `none`, with the existing tests or checks that cover the change, or:
   - **Each new test, or test whose inputs or assertions changed:** the production break that turns it red and the failure message observed. For a test that was green when written, follow [Recovery](../../test-driven-development/SKILL.md#recovery-when-implementation-already-exists) to make the break and restore the code. A parametrized table counts once; mechanical edits such as renames share one line.
   - **Each new test:** also the existing test it replaces, or why the existing ones do not catch that break.
   - **Each removed test:** what now covers its behavior, or why the behavior is gone.
   - **A break that could not be run:** mark the test `unverified` with the reason. Drop a new test that no realistic break turns red; keep an existing test that only lacks evidence.
4. **Diff state:** changed files, base SHA, branch, and worktree path (uncommitted diff ready for `spec-implement` verification and commit).
5. **Risks or blockers:** assumptions made, scope/contract conflicts, or L2 static-check candidates noticed during work.

*(This lightweight handoff is intentionally minimal; tighten structure only when real runs show concrete ambiguity.)*
