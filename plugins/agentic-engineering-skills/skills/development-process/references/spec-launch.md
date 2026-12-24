# Spec Launch

The approved spec drives implementation: `plan-implement` starts from it and derives the slices itself. These steps run when the work is about to start, not while the design is being settled.

## When a separate plan is needed

Write a plan with [`writing-plans`](../../writing-plans/SKILL.md) before launch when the work:

- migrates or irreversibly changes stored data;
- changes who can access what (authentication, authorization, roles, tenancy);
- spans several repositories;
- or the owner asks for one.

The plan then carries the base, tasks, and design review, and replaces the `## Launch` section below. Everything else launches from the spec.

In the other process documents, "plan" means the governing document: the separate plan when there is one, otherwise the spec with its `## Launch` section. The spec's identifier is then the plan identifier in mandates, `Plan: <id>` lines, and reports.

## Launch steps

1. **Verify the base.** Record the SHA of the target branch, and check the contracts, ADRs, and dependencies already integrated there. Read the code the spec touches: entry points, existing path, consumers, tests. If the base contradicts the spec or the contracts map, fix that document first; a change to an approved requirement goes to the owner.
2. **Derive the slices.** One row per slice, covering every `REQ-NNN`; name both ends of each contract that crosses slices. Record outcomes and boundaries; the implementer designs the code.
3. **Design review.** A separate fresh-context reviewer attacks the spec and the slice table against the real code: states, concurrency, cancellation and partial failure, authorization, privacy, and the environment the change runs in. Close each finding in the requirements or the slice table before the first slice.

Launch is complete when every requirement belongs to a slice, the review is closed, and the recorded SHA is still the verified base. If the target branch moves materially, verify it again and reopen the review.

Record it at the end of the spec, on the working branch:

```md
## Launch

**Base:** <branch> @ <sha>

| Slice | Outcome | REQ | Risk | Files and contracts | After |
| --- | --- | --- | --- | --- | --- |
| 1 | <observable result> | REQ-001, REQ-002 | standard or high | <owned paths; contract endpoints> | <slices it needs> |

### Design Review

<reviewer, date, each finding with severity and how it was closed>
```

`high` marks authorization, privacy, persistence, concurrency, or a shared contract: that slice gets its own review before others build on it.
