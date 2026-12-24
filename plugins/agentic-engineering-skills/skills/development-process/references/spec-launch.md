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

Under a contracts map, one spec can feed several plans. Each plan then keeps the identifier and the `REQ-NNN` that the map assigns to it, and records its launch in its own file beside the spec, `<spec name>-launch-<plan id>.mdx`, so parallel branches never edit the same section. Its scope below is those requirements, not the whole spec.

## Launch steps

1. **Check the approval.** The spec records who approved it and when; the approver is the owner or whoever the mandate delegates. Without that record, ask for approval instead of launching. If an older approved spec has no `REQ-NNN` table, or defers details to planning, write the table from its obligations and settle those details here.
2. **Verify the base.** Record the SHA of the target branch, and check the contracts, ADRs, and dependencies already integrated there. Read the code the spec touches: entry points, existing path, consumers, tests. If the base contradicts the spec or the contracts map, fix that document first.
3. **Derive the slices.** One row per slice, covering every `REQ-NNN` in scope; name both ends of each contract that crosses slices. Record outcomes and boundaries; the implementer designs the code.
4. **Design review.** A separate fresh-context reviewer attacks the spec and the slice table against the real code: states, concurrency, cancellation and partial failure, authorization, privacy, and the environment the change runs in. Close each finding in the slice table or the requirements before the first slice.

At every step, a change to what an approved requirement means goes to the owner. A finding that needs one stays open until the owner decides, and the new approval is recorded in the spec.

Launch is complete when every requirement in scope belongs to a slice, the review is closed, and the recorded SHA is still the verified base. If the target branch moves materially, verify it again and reopen the review.

Record it on the working branch, at the end of the spec or in the plan's launch file:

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
