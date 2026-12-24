# Spec Launch

`spec-implement` takes an approved spec to its first slice. Run these steps when the work is about to start, not while the design is being settled.

1. **Approval.** The spec records who approved it and when. If it does not, ask the owner, or whoever the mandate delegates, instead of launching. When a [behavior model](behavior-model.md) exists, its approval is the owner's own and its recorded hash must still match.
2. **Base.** Record the SHA of the target branch. Read the code, contracts, and ADRs the spec touches there, and check that its dependencies are integrated. If they contradict the contracts map, have the map corrected first.
3. **Slices.** One row per slice, together covering every requirement. A requirement listed in several slices is closed by the one that lists the others under `After`; they prove their part. Record outcomes and boundaries; the implementer designs the code.
4. **Design review.** A separate fresh-context reviewer attacks the spec and the slices against the real code: states, concurrency, cancellation and partial failure, authorization, privacy, recovery, and the environment the change runs in. Close every finding before the first slice.

Only the owner adds, drops, or changes a requirement, or settles a behavior the spec leaves open. Technical choices are yours. If the target branch moves materially, repeat steps 2 to 4.

Record the launch at the end of the spec, on the working branch:

```md
## Launch

**Base:** <branch> @ <sha>

| Slice | Outcome | REQ | Risk | Files and contracts | After |
| --- | --- | --- | --- | --- | --- |
| 1 | <observable result> | REQ-001, REQ-002 | standard or high | <owned paths; both ends of each contract> | <slices it needs> |

### Design Review

<reviewer, date, each finding with severity and how it was closed>
```

Under a master, push the spec, send its path and SHA, and wait for the [mandate](../../spec-implement/references/spec-mandate.md) revision that fixes `paths` before the first slice, and again if a new launch changes them.

`high` marks authorization, privacy, persistence, concurrency, or a shared contract: that slice gets its own review before others build on it.

An implementation plan approved before specs replaced plans stays valid: treat it as the launch section of its spec.
