# Spec Mandate Document

The master commits this document in the spec branch before the first message
to the spec thread (`spec-implement`). The consumer fixes the directory. It is
the written perimeter: a thread that has lost its context recovers it from here,
not from memory or chat.

A new revision changes boundaries, base, or decisions; it never unlocks the
next slice of the spec.

The slices are not known until [spec launch](../../development-process/references/spec-launch.md).
The first revision therefore covers the spec file, where the thread records the
launch, and the area the contracts map assigns to the spec. After launch the
thread pushes the spec and sends the master its path and SHA; the master commits
the revision that fixes `paths`, and the first slice waits for it. Keep the spec
file in `paths` in every revision.

Grant folders (`backend/src/sources/**`), not lists of their files: a file the
work turns out to need in a granted folder then takes no new revision. Files of
another spec inside that folder go under `shared` with their holder. List single
files only where active specs split one folder between them.

## Who reads it

- The spec thread reads it at launch and after every resume, and passes its
  path to every slice subagent together with the spec's own reachable address.
- Every slice subagent reads it at launch and after every resume, cites its path
  and `revision` before its first step, and cites the `revision` again in its
  handoff.
- A change of mandate is a new commit of this document with `revision`
  incremented and `supersedes` set to the previous revision. A chat message
  alone does not change the mandate: ask for the updated document, through the
  spec thread when you are a slice subagent, up to the master.
- The consumer's check reads the mandate from the base of a spec PR: editing
  or deleting it inside the PR does not change the perimeter that PR is
  checked against.

## Overlap rule

If a step needs a path outside `paths`, or a path listed under `shared` with a
holder other than this spec, stop that step and send a question that names the
file, the holder, and the blocked step, with the fields of
[programme messages](programme-messages.md). A slice subagent sends it to its
spec thread; the spec thread sends it to the master (or to its original
commissioner when it received no master address). Do not edit the file. Continue
only independent authorized work.

Stop only on a file the contracts map assigns to another spec. A file assigned
to no spec is added by a mandate revision on the thread's request, without
stopping at every step.

## Gates

Never choose which gates run, and never drop or substitute one. The project's
versioned map selects them, and selects the full suite when a path is
unmapped, a shared file changes, or the diff or the map cannot be read. A PR to
`main` runs the full suite unless the consumer's diff-exception label was
applied by an owner account after the current head was pushed. A new push voids
the label; a chat reply never replaces it.

## Required sections

1. **Perimeter** — the spec, with its revision.
2. **Paths** — the machine-readable block below.
3. **Parallel specs** — active specs, their paths, and shared files with holders.
4. **Overlap rule** — as above, plus any project-specific contact.
5. **Contended resources** — resource, holder, who assigns it. Gate machines behind a self-queuing gate runner are not listed.
6. **Reserved decisions** — what only the owner decides.
7. **Stop criteria** — when the spec stops and reports.

## Machine-readable block

Exactly one fenced `json` block; consumers check diffs against it. The key
`plan` is the name those checks read: it holds the spec identifier.

```json
{
  "plan": "K4-A",
  "branch": "feat/k4-a-sources",
  "base": "pkg/k4-sources",
  "revision": 1,
  "supersedes": null,
  "paths": ["docs/work/specs/k4-a-sources.mdx", "backend/src/sources/**", "backend/test/sources/**"],
  "shared": [{ "path": "backend/package.json", "holder": "K4-B" }]
}
```
