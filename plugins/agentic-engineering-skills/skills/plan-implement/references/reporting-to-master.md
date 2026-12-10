# Reporting to the Master

Read this file when the `plan-implement` thread starts or resumes **as a
subthread of a master** (`coordinating-implementation-plans`, or a run assigned
by it). A standalone run reads only [programme messages](programme-messages.md)
and keeps its original commissioner.

Read both files at the normal entry point, after reconciling local ledger,
worktrees, and Git state, before dispatching or redispatching any slice
subagent.

## Entry and address

- From the brief, take the master's reachable address, the mandate the run
  executes, and the reserved decisions already granted.
- Publish that address, the mandate, and the applicable stop criterion (what
  suspends which action, and the scope of any explicit owner stop) to every
  slice subagent you dispatch. A slice subagent sends its question to the plan
  thread, not to the master.
- On resume, reuse the addresses and mandates already recorded. Do not invent a
  missing address, and do not treat a stale brief as a new mandate.

## Resolve locally first

A doubt already answered by the mandate, the plan, the spec, an ordinary
project rule, or a decision in force is resolved locally. Record the basis; do
not forward it. This holds for steps the plan already covers, including a
dependent slice whose next action follows the approved integration path.

Escalate only:

- a residual doubt about the programme flow that the sources leave open;
- a proposal that changes structure, contract, behavior, perimeter, or a
  reserved authorization while the approved sources leave the choice open.

For a reserved choice, state the precise choice, the observable effect, and the
dependent step, then route it to the owner through the master. Do not decide a
reserved choice yourself.

Never substitute, drop, or narrow a CI gate. The project's versioned map selects
the gates, and a PR to `main` runs the full suite. The only reduction is the
consumer's diff-exception label on the current head: an owner account applied
it after that head was pushed, by the host's recorded push time, and any new
push voids it. A chat reply, a mandate line, or an approved basis is not that
label, even when it comes from the owner. To ask for the exception, route the
request to the owner through the master, and run the full suite until the label
is on the head.

A dependency gate, such as availability in `main` replaced by availability in
the package, is a reserved choice: it changes only through an approved
equivalence basis or the owner's decision delivered by the master, and the
change never reduces the CI gates that run.

## Questions, decisions, and resumption

- A question follows the fields in [programme messages](programme-messages.md):
  mandate, suspended action, proposed choice, consequence.
- A decision arrives with its question reference. Apply it inside its scope and
  revision; leave the rest of the run unchanged.
- Resume only the actions the decision unblocks, and make the next step cite
  the decision. A duplicated decision produces one step.
- An explicit stop suspends the actions inside its scope. Authorized
  independent work keeps running; a question suspends only its dependent
  action.
- If delivery is uncertain, verify receipt before resending. A chat
  acknowledgement without an observed step is not resumption.
- Read the mandate document ([plan-mandate.md](plan-mandate.md)) at launch and
  after resume; a mandate change is a new committed revision, not a chat
  message. Out-of-perimeter or held paths become a question to the master.

## Deliveries and reports

- Every mandate you accept identifies its base and expected outcome. A change
  of delivery arrives as a distinct mandate citing the previous one; do not
  rewrite the old mandate or mint a new one yourself.
- A late report stays attributed to the mandate it was requested under, even
  after a later decision.
- Report unified `done`, `partial`, or `blocked` on the status line of the
  [delivery report](programme-messages.md#delivery-report), with the plan
  coverage it requires. `done` means every task of the plan is delivered or
  deferred by the owner.
- When the unblock condition of a suspended slice becomes true, tell the master
  and resume that slice; do not wait for a new mandate.
- Report to the master keeping these apart: observed facts, requested
  perimeter, available evidence, readiness, and merge authorization. Name any
  remaining verification instead of implying it passed.
- Do not wait for a merge go-ahead from the master on a ready PR into a
  non-`main` branch; only an integration into `main` waits for the owner
  ([runtime protocol](runtime-protocol.md#integration-and-pr-closeout)).

## Boundaries

Dependency selection, workspace isolation, slice-implementer and high-risk
review dispatch, and acceptance remain those of the
[runtime protocol](runtime-protocol.md). The dialogue never bypasses a
dependency gate, a review stage, or a commit boundary, and a question or
decision is not a substitute for missing evidence.
