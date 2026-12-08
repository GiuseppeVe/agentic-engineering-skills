import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateStage1 } from '../../scripts/stall-monitor/stage1-evaluator.mjs';

const MIN = 60 * 1000;
const NOW = Date.parse('2026-01-10T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const config = { graceWindowMs: 3 * MIN, gatePendingTimeoutMs: 90 * MIN, clockToleranceMs: 15 * MIN };

const pinned = (extra) => ({
  threadId: 'p', projectId: 'pr', status: 'completed', pinned: true, archived: false, snoozed: false, settled: false,
  pendingRequestCount: 0, pendingBackgroundTasks: [], blockedOnThreadWait: false, lastTurnId: 'r1', lastTurnAtMs: NOW - 60 * MIN, ...extra,
});
const child = (extra) => ({ threadId: 'c', parentThreadId: 'p', status: 'completed', pendingRequestCount: 0, pendingBackgroundTasks: [], lastTurnId: 'cr', lastTurnAtMs: NOW - 50 * MIN, ...extra });
const gate = (extra) => ({ repo: 'a/w', prNumber: 7, sha: 'f'.repeat(40), state: 'OPEN', threadIds: ['p'], aggregateState: 'success', completedAtMs: NOW - 4 * MIN, pendingSinceMs: null, explicitTimeoutMs: null, ...extra });
const task = (extra) => ({ boundThreadId: 'p', enabled: true, lastRunStatus: 'success', nextRunAt: iso(NOW + 10 * MIN), ...extra });

function run({ thread, children = [], prs = [], local, tasks = [], remote = [], offline = [], errors = [] } = {}) {
  const pinnedThread = thread ?? pinned();
  return evaluateStage1({
    pinnedThread,
    allReachableThreads: [pinnedThread, ...children],
    offlineEnvironmentIds: offline,
    lastKnownRemoteChildren: remote,
    scheduledTasks: tasks,
    gateSummary: { prs, localGateStatus: local ?? { available: false, reason: 'not_configured' }, errors },
    nowMs: NOW,
    config,
  });
}

test('unpinned and archived threads are discarded', () => {
  assert.equal(run({ thread: pinned({ pinned: false }) }).outcome, 'SKIP');
  assert.equal(run({ thread: pinned({ archived: true }) }).outcome, 'SKIP');
});

for (const [name, input] of [
  ['running pinned thread', { thread: pinned({ status: 'running' }) }],
  ['waiting on a subagent', { thread: pinned({ status: 'waiting', pendingBackgroundTasks: [{ taskId: 'a1', kind: 'subagent' }] }) }],
  ['waiting on a background task next to a watcher', { thread: pinned({ status: 'waiting', pendingBackgroundTasks: [{ taskId: 'pull-request-watch:a/w#7', kind: 'monitor' }, { taskId: 'b1', kind: 'background_task' }] }) }],
  ['waiting on another monitor', { thread: pinned({ status: 'waiting', pendingBackgroundTasks: [{ taskId: 'm1', kind: 'monitor' }] }) }],
  ['pending background task', { thread: pinned({ pendingBackgroundTasks: [{ taskId: 'x' }] }) }],
  ['healthy running child', { children: [child({ status: 'running' })] }],
  ['healthy waiting child', { children: [child({ status: 'waiting', pendingBackgroundTasks: [{ taskId: 'c1', kind: 'command' }] })] }],
  ['blocked on a healthy child', { thread: pinned({ blockedOnThreadWait: true }), children: [child({ status: 'running' })] }],
  ['queued child', { children: [child({ status: 'queued' })] }],
]) {
  test(`WAIT_WORK: ${name}`, () => assert.equal(run(input).outcome, 'WAIT_WORK'));
}

for (const [name, extra] of [['snoozed', { snoozed: true }], ['settled', { settled: true }], ['pending request', { pendingRequestCount: 1 }]]) {
  test(`WAIT_OWNER: ${name}`, () => assert.equal(run({ thread: pinned(extra), prs: [gate()] }).outcome, 'WAIT_OWNER'));
}

test('WAIT_SCHEDULED for every healthy last run status', () => {
  for (const lastRunStatus of [null, undefined, 'ok', 'success', 'succeeded', 'completed', 'running']) {
    assert.equal(run({ tasks: [task({ lastRunStatus })], prs: [gate()] }).outcome, 'WAIT_SCHEDULED', String(lastRunStatus));
  }
});

test('a broken clock escalates; disabled and foreign tasks are ignored', () => {
  for (const extra of [{ lastRunStatus: 'error' }, { lastRunStatus: 'timeout' }, { lastRunStatus: 'failed' }, { nextRunAt: iso(NOW - 25 * MIN) }, { nextRunAt: null }]) {
    const decision = run({ tasks: [task(extra)] });
    assert.equal(decision.outcome, 'NEEDS_STAGE2');
    assert.equal(decision.snapshotForStage2.brokenClock, true);
  }
  for (const extra of [{ enabled: false }, { enabled: false, lastRunStatus: 'failed' }, { boundThreadId: 'zzz' }]) {
    const decision = run({ tasks: [task(extra)] });
    assert.equal(decision.outcome, 'NEEDS_STAGE2');
    assert.equal(decision.snapshotForStage2.brokenClock, false);
  }
  const mixed = run({ tasks: [task({ lastRunStatus: 'failed' }), task()] });
  assert.equal(mixed.outcome, 'WAIT_SCHEDULED');
  assert.match(mixed.warnings[0], /scheduled task/);
});

test('WAIT_JOB on a recent pending gate or a matching local queue lock', () => {
  const pending = gate({ aggregateState: 'pending', completedAtMs: null, pendingSinceMs: NOW - 60 * MIN });
  assert.equal(run({ prs: [pending] }).outcome, 'WAIT_JOB');
  assert.equal(run({ prs: [{ ...pending, pendingSinceMs: NOW - 100 * MIN, explicitTimeoutMs: 120 * MIN }] }).outcome, 'WAIT_JOB');
  const local = { available: true, queueLockActive: true, queueLockMatchesSha: true, queueLockStartedAtMs: NOW - 10 * MIN };
  assert.equal(run({ local }).outcome, 'WAIT_JOB');
});

test('a queue lock of another pull request does not silence the thread', () => {
  const local = { available: true, queueLockActive: true, queueLockMatchesSha: false, queueLockStartedAtMs: NOW - MIN };
  assert.equal(run({ local }).outcome, 'NEEDS_STAGE2');
});

test('an expired pending gate escalates to Stage 2', () => {
  const decision = run({ prs: [gate({ aggregateState: 'pending', completedAtMs: null, pendingSinceMs: NOW - 100 * MIN })] });
  assert.equal(decision.outcome, 'NEEDS_STAGE2');
  assert.equal(decision.snapshotForStage2.expiredPendingGate, true);
});

test('a child with a pending request escalates, even when the thread is blocked on it', () => {
  const decision = run({ thread: pinned({ blockedOnThreadWait: true }), children: [child({ status: 'running', pendingRequestCount: 1 })] });
  assert.equal(decision.outcome, 'NEEDS_STAGE2');
  assert.equal(decision.snapshotForStage2.childPendingRequest, true);
});

test('WAIT_REMOTE_OFFLINE while a known child lives on an unreachable environment', () => {
  const remote = [{ threadId: 'rc', status: 'running', environmentId: 'env-2', pendingRequestCount: 0 }];
  assert.equal(run({ remote, offline: ['env-2'], prs: [gate()] }).outcome, 'WAIT_REMOTE_OFFLINE');
  assert.equal(run({ remote, offline: [] }).outcome, 'NEEDS_STAGE2');
  assert.equal(run({ remote: [{ ...remote[0], status: 'completed' }], offline: ['env-2'] }).outcome, 'NEEDS_STAGE2');
});

test('grace window is measured from gate completion, not from the last turn', () => {
  assert.equal(run({ prs: [gate({ completedAtMs: NOW - 90 * 1000 })] }).outcome, 'WAIT_GRACE');
  const decision = run({ prs: [gate({ threadIds: ['c'] })], children: [child()] });
  assert.equal(decision.outcome, 'WAKE_THREAD');
  assert.equal(decision.wakeEventKey, `gate:a/w#7:${'f'.repeat(40)}:success`);
  assert.equal(decision.eventAtMs, NOW - 4 * MIN);
  assert.match(decision.observedFact, /a\/w#7.*success.*child thread c/);
});

test('a gate older than the last turn or with unusable timestamps never wakes', () => {
  for (const input of [
    { thread: pinned({ lastTurnAtMs: NOW - 4 * MIN }), prs: [gate()] },
    { thread: pinned({ lastTurnAtMs: NOW - 3 * MIN }), prs: [gate()] },
    { thread: pinned({ lastTurnAtMs: Number.NaN }), prs: [gate()] },
    { prs: [gate({ completedAtMs: null })] },
    { prs: [gate({ completedAtMs: Number.NaN })] },
  ]) assert.notEqual(run(input).outcome, 'WAKE_THREAD');
  assert.equal(run({ thread: pinned({ lastTurnAtMs: Number.NaN }) }).outcome, 'WAIT_GRACE');
});

test('Stage 2 grace starts at the latest child completion', () => {
  assert.equal(run({ children: [child({ lastTurnAtMs: NOW - 90 * 1000 })] }).outcome, 'WAIT_GRACE');
  assert.equal(run({ children: [child({ lastTurnAtMs: NOW - 4 * MIN })] }).outcome, 'NEEDS_STAGE2');
});

test('the fingerprint ignores volatile values and changes with relevant state', () => {
  const base = (overrides = {}) => run({ children: [child(overrides.child)], tasks: overrides.tasks ?? [], prs: overrides.prs ?? [], offline: overrides.offline ?? [] }).stage1Fingerprint;
  const reference = base();
  assert.match(reference, /^[0-9a-f]{64}$/);
  assert.equal(base({ child: { lastTurnAtMs: NOW - 40 * MIN, updatedAtMs: NOW } }), reference);
  assert.notEqual(base({ child: { status: 'failed' } }), reference);
  assert.notEqual(base({ child: { pendingRequestCount: 2 } }), reference);
  assert.notEqual(base({ tasks: [task({ lastRunStatus: 'failed' })] }), reference);
  assert.notEqual(base({ offline: ['env-9'] }), reference);
  assert.equal(
    base({ tasks: [task({ lastRunStatus: 'failed', nextRunAt: iso(NOW - 20 * MIN) })] }),
    base({ tasks: [task({ lastRunStatus: 'failed', nextRunAt: iso(NOW - 30 * MIN) })] }),
  );
});

const watch = { taskId: 'pull-request-watch:a/w#7', kind: 'monitor', awaited: true };
const parked = (extra) => pinned({ status: 'waiting', pendingBackgroundTasks: [watch], ...extra });

test('a thread waiting only on a pull request watcher is judged by its real gates', () => {
  assert.equal(run({ thread: parked(), prs: [gate()] }).outcome, 'WAKE_THREAD');
  assert.equal(run({ thread: parked(), prs: [gate({ aggregateState: 'pending', completedAtMs: null, pendingSinceMs: NOW - 10 * MIN })] }).outcome, 'WAIT_JOB');
  assert.equal(run({ thread: parked(), prs: [gate({ aggregateState: 'pending', completedAtMs: null, pendingSinceMs: NOW - 100 * MIN })] }).outcome, 'NEEDS_STAGE2');
  assert.equal(run({ thread: parked() }).outcome, 'NEEDS_STAGE2');
  assert.equal(run({ thread: parked({ pendingBackgroundTasks: [] }), prs: [gate()] }).outcome, 'WAKE_THREAD');
  assert.equal(run({ thread: parked({ pendingRequestCount: 1 }), prs: [gate()] }).outcome, 'WAIT_OWNER');
});

test('a child waiting only on a pull request watcher does not hold the pinned thread', () => {
  const watcher = child({ status: 'waiting', pendingBackgroundTasks: [watch] });
  assert.equal(run({ children: [watcher], prs: [gate({ threadIds: ['c'] })] }).outcome, 'WAKE_THREAD');
});

test('gh errors degrade to UNCERTAIN, even next to a finished gate of another pull request', () => {
  const errors = ['gh pr view a/w#8 failed: timeout'];
  const decision = run({ errors, prs: [gate()] });
  assert.equal(decision.outcome, 'UNCERTAIN');
  assert.ok(decision.warnings.includes(errors[0]));
  assert.equal(run({ errors }).outcome, 'UNCERTAIN');
  assert.equal(run({ errors, thread: pinned({ status: 'running' }) }).outcome, 'WAIT_WORK');
  assert.equal(run({ errors, thread: pinned({ settled: true }) }).outcome, 'WAIT_OWNER');
});
