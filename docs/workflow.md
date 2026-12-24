# Workflow

A new chat explicitly invoking `master-orchestrator` starts the available non-implementation graph workflow. The master turns the request into ready, scoped nodes, delegates investigation and deliverables to distinct agents, and updates dependencies and decisions from filtered reports. For large design programs it also maintains decision and contract maps through its conditional `coordinating-design` reference. User-visible child chats and persistent state require host capability and authorization. For an approved implementation program, invoke `coordinating-implementation-plans` in a new chat: it dispatches visible plan threads using `plan-implement`, coordinates dependencies and integration, and respects host capability and authorization. A single plan can use `plan-implement` directly. This task graph is distinct from Graphify’s semantic codebase graph.

Seven phases form a composable path. Not every skill runs on every task; choose only skills matching risk and scope. The [workflow philosophy](philosophy.md) defines decision gates, required evidence, optional-tool fallbacks, and owner authority over publication.

This guide is the relevant-stage backlink and conditional routing surface for every included public skill. Each skill appears under the phase where it can contribute; its presence is an option, not a mandate. Select it only when task scope, risk, and the philosophy's evidence gates justify that route.

## Project context and instructions

A workflow skill describes a reusable process; project instructions and documentation provide the local facts, constraints and decisions that process needs. Review existing documentation first, then introduce only what is missing. Arrange links by the work that requires them, so agents can select relevant material without reading the entire documentation tree for every task.

### Entry points

- `AGENTS.md`: Keep the repository-wide entry point short. State genuinely cross-cutting working rules, then describe which documents to consult for each relevant task. Include operational boundaries or verification pointers when these are important across the project. Avoid duplicating full policies.
- `README.md`: Explain the product, prerequisites and starting points for people and agents; link to authoritative guides instead of repeating them.
- For Codex, check the [AGENTS.md discovery and precedence rules](https://learn.chatgpt.com/docs/agent-configuration/agents-md) and verify what was loaded in a fresh session. Recent Claude Code versions can read `AGENTS.md` directly, depending on configuration and the presence of `CLAUDE.md`; where needed, a `CLAUDE.md` can import it with `@AGENTS.md`. Consult [Claude Code's instruction-loading documentation](https://code.claude.com/docs/en/memory#agents-md) and verify your session. Do not assume the two hosts discover files identically.

### Development guidance

- `CODING_STANDARDS.md`: Record shared coding conventions, repository workflow and relevant verification expectations. Keep one canonical location for each rule and link to tools or procedures for details.
- `BACKEND.md` and `FRONTEND.md`: Describe area-specific boundaries, entry points, conventions and checks when those areas exist. Split or combine guides according to project size.

### Architecture and decisions

- `OVERVIEW.md`: Map key components, responsibilities and dependencies. Explain where to find the code and more detailed decisions without duplicating implementation details.
- `adr/`: Record significant architectural decisions, their context, consequences and status. Supersede or update decisions explicitly when they change; identify which accepted decisions still constrain work.

### Operations and current work

- `LOCAL_SETUP.md`: Describe prerequisites and reproducible steps to start the project locally. Note environment limitations and which instructions were actually verified.
- `DEVELOPMENT_OPERATIONS.md`: Record available tests, checks and development procedures, including prerequisites and how to interpret results. Keep commands current with the repository.
- `specs/`: Capture the intended behavior, scope and acceptance criteria of significant changes.
- `plans/`: Separate plans for the work that needs one, with steps, dependencies and verification; distinguish planned work from shipped behavior.
- `reports/`: Record what was actually checked, the relevant revision or environment, results and limitations. Historical evidence does not by itself establish current behavior.

### Keep the map useful

Add or refine instructions when a recurring project-specific need is observed. Remove obsolete pointers, resolve contradictions, and keep linked documents current with code and configuration. Validate that links resolve and that the relevant host sees the intended entry point. For representative tasks, check whether agents find and use the right documents; revise instructions that add overhead without helping.

## Understand

`graphify` follows the project Graphify protocol and queries an existing graph before broad source exploration. Check graph findings against current source. Build or update a graph on explicit request. `brainstorming` clarifies intent before creative changes. `grilling` pressure-tests uncertain proposals. Invoke `caveman` for compact communication.

Before adopting Graphify, weigh its indexing and upkeep costs against the time and tokens spent finding code. The [README guidance](../README.md#when-graphify-is-useful) treats 100,000 lines as a rough heuristic, not a requirement.

## Design

`domain-modeling` sharpens vocabulary and boundaries. `codebase-design` deepens module interfaces. `improve-codebase-architecture` finds structural opportunities. Invoke `impeccable` for frontend visual, interaction, accessibility, and design-system decisions. Invoke `marketing-screenshots` to capture real product UI for inspectable marketing assets. `writing-for-agents` shapes skills, agent instructions, and referenced documents.

Start a small or simple design with `brainstorming`, and a structured or complex feature or component with `grilling`. When behavior depends on state or on the order of events, design also produces a [behavior model](../plugins/agentic-engineering-skills/skills/development-process/references/behavior-model.md): a `statechart` diagram that the owner approves before implementation.

## Plan

`wayfinder` maps work larger than one session. `to-spec` captures agreed behavior. `handoff` saves a compact continuation document when work moves between agents. An approved spec goes straight to `plan-implement`, following [spec launch](../plugins/agentic-engineering-skills/skills/development-process/references/spec-launch.md). `writing-plans` adds a separate plan with testable tasks, risk tags, and slice boundaries when the work migrates data, changes access, or spans repositories, or when the owner asks for one. `setup-goal` turns an agreed outcome into a runbook and activates the host-native Goal only after approval.

## Implement

Repository instructions determine worktree isolation and merge approval. `development-process` holds the general process rules split between `references/daily-workflow.md` (mandate and Git boundaries, L1–L3 verification, PR phase, closing report) and `references/program-orchestration.md` (multi-package delegation, plan and package lifecycle, convergence limits). `test-driven-development` drives red-green-refactor and bug red-reproduction. `plan-implement` coordinates an approved spec, or a separate plan where one is needed, using one persistent slice-implementer subagent per module slice, verifies deterministic `final_state` checks, dispatches clean-room native review checkpoints on `risk: high` slices and shared contracts, and commits accepted slices when authorized. Independent slices overlap only in isolated worktrees with disjoint ownership. Model and reasoning effort are selected from host, plan, or operator workspace options rather than hardcoded defaults. Authorized multi-agent work uses the host's available delegation tools and repository routing.

## Verify

For new behavior and bug fixes, `test-driven-development` requires an observed behavioral failure before implementation and passing tests afterward, matching the oracle (unit, cross-package contract, property-based, or real-runtime) to the obligation. For refactoring or behavior already implemented, follow its coverage and recovery guidance. For high-risk stateful flows, protocols, retries, or concurrency invariants where tests reach the least, invoke `statechart` (to model-check a TLA+ spec with TLC and inspect the behavioral statechart and shortest bug paths), `create-formal-verification-skill` (to build and prove a project-local formal verification skill under ADR 0009), and `maintain-formal-verification-skill` (to resync models after code changes and distinguish drift from bugs). `mdx-to-html` creates standalone review pages from explicit MDX inputs. `setup-harness-evaluation` and `setup-workflow-comparison` collect independent run evidence for the user’s manual evaluation.

## Review

`plan-implement` dispatches clean-room native review checkpoints on `risk: high` slices and runs the full-diff PR review once on the integrated head. `grilling` can challenge consequential design decisions before publication. `retro` guides a retrospective after a coding session, including promoting recurring review findings into deterministic L1–L3 checks.

The PR phase in `development-process` runs `simplify` when the PR diff meets the file and line thresholds in the PR phase, for behavior-preserving cleanup, after the fast checks and before the independent native review. It checks quality concerns such as reuse, efficiency, and abstraction level; it does not replace correctness review.

## Clean

`cleaning-repo-with-knip` removes verified dead code and records false positives. `plan-implement` keeps slice implementation diffs separate from accepted slice commits and runs cleanup checks before the plan PR gate.

`deslopping-cleanup` coordinates a cleanup campaign through complementary macro-runs and coherent batches. Independent reviewers check exploration claims and batch diffs; the controller checks decision-bearing source evidence before selecting batches, actual diffs and check evidence before committing, and the verified output baseline before run handoff. Before batch approval, the controller presents a separate justified proposal for every file/action, including evidence, expected behavior or wiring impact and uncertainty. Incomplete proposals block approval; material changes require renewed approval of the affected proposal. Each approved, verified batch updates its run report and receives a separate local commit before the next batch. Missing required evidence keeps the candidate uncertain or its batch open; publishing and merging follow repository approval gates. After discovery, the campaign can continue with branch integration, operational residue and workspace closure, where every action outside files needs its own owner approval. See [dependencies and publication review](deslopping-cleanup.md).

## Routing and evidence gates

```mermaid
flowchart TD
  Q[Incoming work] --> S{Scope and intent clear?}
  S -->|No, broad| W[wayfinder]
  S -->|No, consequential| G[grilling]
  S -->|No, bounded| B[brainstorming]
  W --> D[Durable specification]
  G --> D
  B --> D
  S -->|Yes| D
  D --> P[Launch: base, slices, design review]
  P --> I[Isolated test-first implementation]
  I --> E[Independent verification and review]
  E --> C[Public-surface, provenance, and cleanup checks]
  C --> A{Explicit owner approval?}
  A -->|Yes| X[Push, PR, merge, visibility change, or release]
  A -->|No| L[Retain local evidence]
```

Optional integrations strengthen these stages but never become hidden dependencies. If orchestration, worktrees, GitHub CLI, browser tooling, Graphviz, or Knip is unavailable, use a documented manual fallback in the [workflow philosophy](philosophy.md) only where the selected workflow permits it, and report what actually ran. A workflow requiring visible subordinate threads is `BLOCKED` if the host cannot create them.

## Implementation role routing

`plan-implement` does not hardcode model names or effort presets. It selects models and reasoning effort only from options actually available in the host, the approved plan, or the operator's workspace configuration, keeping `risk: high` or architecture-sensitive slices on a high-reasoning profile and recording effective routing. Effective model routing remains subject to host support; never silently substitute an unavailable provider or model.

Return to [README](../README.md).
