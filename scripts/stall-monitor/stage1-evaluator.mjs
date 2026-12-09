// Pure, deterministic Stage 1: decides from live state alone, spending no model tokens.
import { createHash } from 'node:crypto';

/** Statuses meaning a turn is still in flight. `waiting` is a turn parked on background work. */
export const LIVE_STATUSES = new Set(['preparing', 'queued', 'starting', 'running', 'waiting']);
const HEALTHY_RUN_STATUSES = new Set([null, undefined, 'ok', 'success', 'succeeded', 'completed', 'running']);
const TERMINAL_GATES = new Set(['success', 'failure', 'error']);

export const isLive = (thread) => LIVE_STATUSES.has(thread.status);
const isPullRequestWatch = (task) => String(task.taskId).startsWith('pull-request-watch:');
/** Pending tasks that are real work. A pull request watcher only waits for the gates checked here anyway. */
export const backgroundWork = (thread) => (thread.pendingBackgroundTasks ?? []).filter((task) => !isPullRequestWatch(task));
/** Live, except a turn that is `waiting` on nothing but pull request watchers. */
export const isWorking = (thread) => isLive(thread) && (thread.status !== 'waiting' || backgroundWork(thread).length > 0);
const isHealthyRunningChild = (child) => isWorking(child) && (child.pendingRequestCount ?? 0) === 0;
const iso = (ms) => new Date(ms).toISOString();

export function childrenOf(pinnedThread, threads) {
  return threads.filter((thread) => thread.parentThreadId === pinnedThread.threadId);
}

function clockState(tasks, threadId, nowMs, toleranceMs) {
  const bound = tasks.filter((task) => task.enabled === true && task.boundThreadId === threadId);
  const healthy = bound.filter((task) => {
    const next = Date.parse(task.nextRunAt);
    return HEALTHY_RUN_STATUSES.has(task.lastRunStatus) && Number.isFinite(next) && nowMs <= next + toleranceMs;
  });
  return { healthy: healthy.length > 0, broken: bound.length - healthy.length };
}

function fingerprint(thread, children, prs, flags, offline) {
  const sorted = (rows) => rows.map((row) => JSON.stringify(row)).sort();
  return createHash('sha256').update(JSON.stringify([
    thread.threadId,
    thread.lastTurnId,
    thread.status,
    sorted(children.map((c) => [c.threadId, c.status, c.lastTurnId ?? null, c.pendingRequestCount ?? 0])),
    sorted(prs.map((pr) => [pr.repo, pr.prNumber, pr.sha, pr.aggregateState])),
    flags.brokenClock,
    flags.expiredPendingGate,
    flags.childPendingRequest,
    [...offline].sort(),
  ])).digest('hex');
}

export function evaluateStage1({
  pinnedThread,
  allReachableThreads,
  offlineEnvironmentIds = [],
  lastKnownRemoteChildren = [],
  scheduledTasks = [],
  gateSummary = { prs: [], localGateStatus: { available: false }, errors: [] },
  nowMs,
  config,
}) {
  const children = childrenOf(pinnedThread, allReachableThreads);
  const prs = (gateSummary.prs ?? []).filter((pr) => pr.state === 'OPEN');
  const local = gateSummary.localGateStatus ?? {};
  const clock = clockState(scheduledTasks, pinnedThread.threadId, nowMs, config.clockToleranceMs);

  const pendingGates = prs.filter((pr) => pr.aggregateState === 'pending');
  // A pending gate with no usable start time cannot be aged, so it is treated as expired.
  const isRecent = (pr) => Number.isFinite(pr.pendingSinceMs) && nowMs - pr.pendingSinceMs <= (pr.explicitTimeoutMs ?? config.gatePendingTimeoutMs);

  const flags = {
    brokenClock: !clock.healthy && clock.broken > 0,
    expiredPendingGate: pendingGates.some((pr) => !isRecent(pr)),
    childPendingRequest: children.some((c) => (c.pendingRequestCount ?? 0) > 0),
  };
  const stage1Fingerprint = fingerprint(pinnedThread, children, prs, flags, offlineEnvironmentIds);
  const warnings = [];
  if (clock.broken > 0) warnings.push(`${clock.broken} scheduled task(s) bound to this thread failed or are overdue`);
  if (flags.expiredPendingGate) warnings.push('a pending gate is older than its timeout');
  warnings.push(...(gateSummary.errors ?? []));

  const snapshotForStage2 = {
    ...flags,
    thread: { threadId: pinnedThread.threadId, status: pinnedThread.status, blockedOnThreadWait: pinnedThread.blockedOnThreadWait === true },
    children: children.map((c) => ({ threadId: c.threadId, status: c.status, pendingRequestCount: c.pendingRequestCount ?? 0 })),
    gates: prs,
    localGateStatus: local,
    scheduledTasks: scheduledTasks.filter((task) => task.boundThreadId === pinnedThread.threadId),
    offlineEnvironmentIds,
    remoteChildren: lastKnownRemoteChildren,
    gateErrors: gateSummary.errors ?? [],
  };

  const decide = (outcome, reason, extra = {}) => ({ outcome, reason, observedFact: reason, stage1Fingerprint, snapshotForStage2, warnings, ...extra });

  if (!pinnedThread.pinned || pinnedThread.archived) return decide('SKIP', 'thread is not pinned or is archived');

  if (isWorking(pinnedThread)) return decide('WAIT_WORK', `thread is ${pinnedThread.status}`);
  if (backgroundWork(pinnedThread).length > 0) return decide('WAIT_WORK', 'background tasks are pending');
  if (children.some(isHealthyRunningChild)) return decide('WAIT_WORK', 'a child thread is still working');

  if (pinnedThread.snoozed) return decide('WAIT_OWNER', 'thread is snoozed');
  if (pinnedThread.settled) return decide('WAIT_OWNER', 'thread is settled');
  if ((pinnedThread.pendingRequestCount ?? 0) > 0) return decide('WAIT_OWNER', 'thread has a pending request for the owner');

  if (clock.healthy) return decide('WAIT_SCHEDULED', 'a healthy scheduled task will revisit this thread');

  // With incomplete gate data neither a wake nor a model judgement can be trusted.
  if ((gateSummary.errors ?? []).length > 0) return decide('UNCERTAIN', 'gate state could not be collected');

  if (pendingGates.some(isRecent)) return decide('WAIT_JOB', 'a gate is still pending');
  if (local.queueLockMatchesSha && Number.isFinite(local.queueLockStartedAtMs) && nowMs - local.queueLockStartedAtMs <= config.gatePendingTimeoutMs) {
    return decide('WAIT_JOB', 'the local gate queue holds this commit');
  }

  if (lastKnownRemoteChildren.some((c) => offlineEnvironmentIds.includes(c.environmentId) && isWorking(c))) {
    return decide('WAIT_REMOTE_OFFLINE', 'a child last seen working is on an unreachable environment');
  }

  const lastTurnMs = pinnedThread.lastTurnAtMs;
  const finished = prs
    .filter((pr) => TERMINAL_GATES.has(pr.aggregateState) && Number.isFinite(pr.completedAtMs) && Number.isFinite(lastTurnMs) && pr.completedAtMs > lastTurnMs)
    .sort((a, b) => b.completedAtMs - a.completedAtMs);
  if (finished.length > 0) {
    const [pr] = finished;
    // Give the native notification its chance first.
    if (nowMs - pr.completedAtMs < config.graceWindowMs) return decide('WAIT_GRACE', 'a gate finished moments ago');
    const childIds = (pr.threadIds ?? []).filter((id) => id !== pinnedThread.threadId);
    const where = childIds.length > 0 ? `, tracked by child thread ${childIds.join(', ')}` : '';
    const fact = `Gate for pull request ${pr.repo}#${pr.prNumber} (head ${pr.sha.slice(0, 7)}) finished with state ${pr.aggregateState} at ${iso(pr.completedAtMs)}${where}.`;
    return decide('WAKE_THREAD', 'a gate finished after the last turn', {
      observedFact: fact,
      eventAtMs: pr.completedAtMs,
      wakeEventKey: `gate:${pr.repo}#${pr.prNumber}:${pr.sha}:${pr.aggregateState}`,
    });
  }

  if (!Number.isFinite(lastTurnMs)) return decide('WAIT_GRACE', 'thread has no completed turn to measure from');
  const childEnds = children.filter((c) => !isWorking(c)).map((c) => c.lastTurnAtMs ?? c.updatedAtMs).filter(Number.isFinite);
  const latestEventMs = Math.max(lastTurnMs, ...childEnds);
  if (nowMs - latestEventMs < config.graceWindowMs) return decide('WAIT_GRACE', 'the last relevant event is too recent');
  return decide('NEEDS_STAGE2', 'no deterministic explanation for the idle thread', { eventAtMs: latestEventMs });
}
