# Plan Mandate Document

The master commits this document in the plan branch before the first message
to the plan thread (`plan-implement`). The consumer fixes the directory. It is
the written perimeter: a thread that has lost its context recovers it from here,
not from memory or chat.

The mandate always covers the whole plan. It bounds where the plan may write
and what it shares with other plans; it never selects tasks. A new revision is
needed only to change paths, base, shared files, or decisions, never to unlock
the next task of the same plan.

## Who reads it

- The plan thread reads it at launch and after every resume, and passes its
  path to every slice subagent together with the plan's own reachable address.
- Every slice subagent reads it at launch and after every resume, cites its path
  and `revision` before its first step, and cites the `revision` again in its
  handoff.
- A change of mandate is a new commit of this document with `revision`
  incremented and `supersedes` set to the previous revision. A chat message
  alone does not change the mandate: ask for the updated document, through the
  plan thread when you are a slice subagent, up to the master.
- The consumer's check reads the mandate from the base of a plan PR: editing
  or deleting it inside the PR does not change the perimeter that PR is
  checked against.

## Overlap rule

The contracts map sets the boundary between plans: `paths` covers every file
the plan needs, derived once from the plan and the map, and `shared` lists the
files the map assigns to another plan.

- A path listed under `shared` with a holder other than this plan: stop that
  step and send a question that names the file, the holder, and the blocked
  step, with the fields of [programme messages](programme-messages.md). Do not
  edit the file.
- A path outside `paths` that the map assigns to no other plan: ask for a
  mandate revision that adds it, and keep working on every other slice while
  it is pending.

A slice subagent sends questions to its plan thread; the plan thread sends them
to the master (or to its original commissioner when it received no master
address). Continue only independent authorized work.

## Gates

Never choose which gates run, and never drop or substitute one. The project's
versioned map selects them, and selects the full suite when a path is
unmapped, a shared file changes, or the diff or the map cannot be read. A PR to
`main` runs the full suite unless the consumer's diff-exception label was
applied by an owner account after the current head was pushed. A new push voids
the label; a chat reply never replaces it.

## Required sections

1. **Perimeter** — the whole plan and its spec, with their revisions.
2. **Paths** — the machine-readable block below, covering every file the plan needs.
3. **Parallel plans** — active plans, their paths, and the files the contracts map assigns to another plan, with holders (`shared`).
4. **Overlap rule** — as above: stop only on a file held by another plan; ask for a revision for an unassigned file; plus any project-specific contact.
5. **Contended resources** — resource, holder, who assigns it. Gate machines behind a self-queuing gate runner are not listed.
6. **Reserved decisions** — what only the owner decides.
7. **Stop criteria** — when the plan stops and reports.

## Machine-readable block

Exactly one fenced `json` block; consumers check diffs against it.

```json
{
  "plan": "K4-A",
  "branch": "feat/k4-a-sources",
  "base": "pkg/k4-sources",
  "revision": 1,
  "supersedes": null,
  "paths": ["backend/src/sources/**", "backend/test/sources/**"],
  "shared": [{ "path": "backend/package.json", "holder": "K4-B" }]
}
```
