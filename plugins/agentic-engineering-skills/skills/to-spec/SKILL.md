---
name: to-spec
description: Use when the user asks to turn an existing conversation, wayfinder map, or planning context into a standalone MDX spec.
---

> **Adaptation:** Based on `mattpocock/skills`; adapted for portable Codex and Claude Code use and explicit tracker-publication authorization.

Turn what is already known into a short spec that `spec-implement` can launch from. Say what must be true when the work is done, and why. Leave how to build it to the implementer, who reads the code. Do not interview the user.

## Process

1. Read only what you need to describe the current system. Use the project's glossary and respect its ADRs. If it keeps a log of recurring gaps, check this area.
2. Write one `.mdx` file per unit that can be built and merged on its own, in the repository's spec folder or, without one, `docs/superpowers/specs/YYYY-MM-DD-<feature-name>.mdx`. When the repository keeps `docs/work/ACTIVE.md`, read it first and update it under the [daily workflow](../development-process/references/daily-workflow.md#mandate-and-git).
3. For a wide design, deliver several specs, the ADRs for architectural or contract decisions, and a contracts map. For each contract or file that specs share, the map names the producer, the consumers, the first concrete proof, and the one spec that holds it.
4. When behavior depends on state or on the order of events, follow the [behavior model](../development-process/references/behavior-model.md).
5. Reread it as someone who never saw the chat. Every obligation has a requirement, every acceptance check can fail, and unknowns or unaccepted proposals sit in Open Questions.
6. Deliver the spec and ask for approval. Publish it to the issue tracker only with authorization for that write, which this skill does not grant; without it, or without tracker access, deliver the local spec and the prepared issue text. Apply `ready-for-agent` only to an approved spec.

The slices, the verified base, and the design review are added at [spec launch](../development-process/references/spec-launch.md).

## Keep it light

- Skip any section that would be empty. Add a diagram or table only when it is clearer than prose.
- No task lists, file lists, commands, or code. Exception: a schema, type, or state machine that states a decision more precisely than words.
- State each rule once, in the requirement it belongs to.

<spec-template>

# <Feature Name> Spec

**Status:** Draft | Approved by <who>, <date>

## Expected Outcome

<One to three sentences: who gains what, and what observable result shows it works.>

## Context

<The problem, how the system behaves today, and links to the map, tickets, and related specs, each with its decision in one line.>

## Requirements

| ID | Type | Obligation | Acceptance | Evidence |
| --- | --- | --- | --- | --- |
| REQ-001 | behavior | <what the system must do> | <observable check that would fail if it did not> | fixture |
| REQ-002 | constraint | <what must always hold> | <objective check> | artifact |
| REQ-003 | contract | <producer, consumer, and what passes between them> | <test exercising both real ends> | integration |

## Decisions

<Agreed choices and their reasons: contracts, data shapes, existing test seams.>

## Out of Scope

## Open Questions

<Each with a proposed default and its reason. Mark the ones that block implementation.>

</spec-template>

## Rules for the template

- **Requirements** are the only source of obligations. One verifiable obligation per row; identifiers never change.
- **Evidence** is the weakest proof that satisfies the obligation: `artifact` (static), `fixture` (simulated), `integration`, or `real-runtime`. A live proof is a requirement of its own that names the authority it needs.
- **Migrations, access changes, and work across repositories** also need requirements for the order of the steps, the way back or recovery if one fails, and the proof on the real target.
- **Approved** means that the user, or whoever the mandate delegates, approved this content, the owner approved any behavior model, and no open question blocks implementation. Changing a requirement returns the spec to Draft.
