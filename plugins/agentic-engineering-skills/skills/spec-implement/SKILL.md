---
name: spec-implement
description: Implement an approved spec from launch to PR using slice-implementer subagents, L1-L3 verification, high-risk review checkpoints, and a single spec PR.
---

# Spec Implement

The main thread coordinates implementation from the approved spec and, in a programme, its contracts map. It manages slice-implementer and clean-room review subagents or subordinate threads; it does not implement task code itself. Use the lightest workspace and tracking model that keeps concurrent mutations isolated and the run verifiable.

Start with [spec launch](../development-process/references/spec-launch.md): check the approval, verify the base, derive the slices, and get the design review closed.

The thread brings **every slice of the spec** to completion. There is no assigned subset.

## Slice formation and dispatch

1. Follow the slices declared at launch in the `## Launch` table, each a coherent change in one module or area. Keep slices disjoint in file ownership and shared-contract surfaces before running them in parallel in isolated worktrees.
   Together the slices cover every requirement of the spec, and `spec-implement` orchestrates them. A slice is suspended only for an unavailable dependency, a stop point of the contracts map, or an owner decision; it stays in the ledger with its cause and unblock condition and resumes when the condition holds.
2. Assign **one persistent slice-implementer subagent** per slice so context stays warm across the whole slice. Do not add a nested sub-packet layer inside a slice.
3. Open each slice brief with the slice's expected outcome, then pass the spec path, mapped `REQ-NNN` requirements, allowed files, risk level (`standard` or `high`), and [slice contract](references/slice-contract.md). Resolve any source disagreement on behavior or acceptance before dispatch. When a [behavior model](../development-process/references/behavior-model.md) exists, pass its path too; a change or gap in modelled behavior goes to the owner under its `Behavior changes` section, never into a recorded assumption.
4. Select role-appropriate models and reasoning effort only from options available in the host, spec, or operator workspace configuration; keep high-risk or architecture-sensitive slices on a high-reasoning profile and record effective routing.

## Verification, checkpoints, and commits

- **Standard slices (`risk: standard`):** the slice-implementer subagent follows `test-driven-development` and the repository's deterministic L1–L3 checks, then hands back an uncommitted diff with objective check evidence. `spec-implement` verifies the diff, `REQ-NNN` coverage, and `final_state` checks, and commits the accepted slice to the spec branch when commit authority is granted.
- **High-risk slices (`risk: high` or shared-contract changes):** before accepting and committing the slice, dispatch a separate fresh-context clean-room review subagent using the host's native code-review capability. Pass only the slice's expected outcome (with any approved amendments), spec path, exact diff, and objective command evidence; exclude implementer conclusions. Resolve valid findings through the slice implementer (or authorized fixer), rerun affected `final_state` checks, and commit only after acceptance.
- **Open the spec PR with `gh pr create --draft`:** once the implementation is finished (every slice of the spec accepted and committed on the spec branch, or each missing slice suspended with a recorded cause) and the spec's expected outcome is verified on the integrated candidate head, push the spec branch and open one spec PR yourself by running `gh pr create --draft` in a shell tool (Bash or PowerShell) from the target repository worktree, toward the branch the mandate authorizes. Link the PR by full URL, watch that URL if waiting on results, and unwatch at closeout when those host capabilities are available. The implementation is not finished until that PR exists, unless the spec mandate or the owner explicitly says no PR. Do not open or ready the PR through an MCP tool, the API or the browser: the plugin hook sees only `gh` commands run in the target repository shell; generic PR tools without a `repository` parameter also risk selecting another repo in a multi-repository workspace. The hook launches the repository’s `gates:pr` on `gh pr ready`.
- **Spec PR phase (once on the integrated head):** run [PR phase](../development-process/references/daily-workflow.md#pr-phase) once — lint, quick checks and relevant tests on the integrated diff, and their fixes → conditional `simplify` and `cleaning-repo-with-knip` per PR phase → only then an independent native review of the full diff → confirmed P0–P2 fixes in one commit → delta-only review if code changed → `gh pr ready <number>` as a standalone command with the actual PR number from the target repository worktree → verify the gates on that head SHA (the gate statuses the repository declares; verify again if the head changes). After two fix rounds without convergence, deliver `partial` with the exact conflict.
- **Spec coverage:** with any slice suspended the delivery is `partial`, never `done`, even when its PR is merged. When dependencies force delivery in waves, each intermediate PR states the slices it contains and the ones left; the thread stays active and continues the same spec without a new mandate.

## Programme coordination and references

For every delivery, including manually launched specs, use the [delivery report](references/programme-messages.md#delivery-report).

Process rules live in one place; this skill and its briefs point to them and do not restate them: [Daily workflow](../development-process/references/daily-workflow.md) (`Verification` and `PR Phase`) and [Program orchestration](../development-process/references/program-orchestration.md) (`Run Conduct`, `Spec and Package Lifecycle`, and `Specs and Convergence Limits`).

- **Required:** read [runtime protocol](references/runtime-protocol.md) before dispatch or resume; pass [slice contract](references/slice-contract.md) to every slice-implementer subagent.
- When assigned by a master (`coordinating-implementation-specs`) or resuming as its subthread, read [reporting to the master](references/reporting-to-master.md) and [programme messages](references/programme-messages.md) at launch and after resume. When given a [spec mandate](references/spec-mandate.md), reread it at launch and after resume, pass its path and your reachable address to slice subagents, and never choose or drop gates.
- When the owner or spec explicitly routes an implementation slice to DeepSeek/Vibe, consult [T3 DeepSeek routing](references/t3-deepseek-routing.md) and [DeepSeek Vibe execution profile](references/deepseek-vibe-profile.md) before checking tools or dispatching.
