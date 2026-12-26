---
name: development-process
description: General engineering process rules — mandate and Git boundaries, L1-L3 verification, PR phase, closing report, and multi-spec orchestration.
---

# Development Process

Single source of portable process rules. These are guidance: no session hook enforces them. Other skills point here instead of restating them.

Read only the reference needed for the task:

- [Daily workflow](references/daily-workflow.md): mandate and Git boundaries, L1–L3 verification and anti-green-washing rules, PR phase, closing report, and process budget.
- [Occasional formal verification](references/formal-verification.md) covers the draft-PR filter, product boundary inventory, and separate verifier.
- [Behavior model](references/behavior-model.md): for behavior that depends on state or event order — model and diagram at design, owner approval, acceptance criteria, review against code.
- [Spec launch](references/spec-launch.md): from approved spec to implementation — approval, base check, slices, design review.
- [Program orchestration](references/program-orchestration.md): loaded only for several specs or multi-package programmes — subagent delegation, run conduct, spec/package lifecycle, child delivery, and convergence limits.
- [Package closeout](references/package-closeout.md): who owns the PR from a package to `main` and who fixes what it finds.

Repository-specific instructions override where more specific: exact gate commands, status names, static-analysis configs, and document paths live in the receiving repository. Operator-local defaults (workspace index, machines, model routing, report language) live in the operator workspace, not here.

For a repository's linked worktree inventory: `node scripts/worktrees.mjs` (read-only). `--remove <worktree>` removes one you own, by name, and refuses it when unmerged, dirty, or holding links or ignored files. A worktree just created by another session also reads `merged-clean`: never remove from that class in bulk.
