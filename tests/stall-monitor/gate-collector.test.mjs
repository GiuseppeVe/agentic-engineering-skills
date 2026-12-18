import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGateCollector } from '../../scripts/stall-monitor/gate-collector.mjs';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const T1 = '2026-01-10T10:00:00Z';
const T2 = '2026-01-10T11:00:00Z';
const status = (context, state, startedAt = T1) => ({ __typename: 'StatusContext', context, state, startedAt });
const checkRun = (name, state, conclusion = '', completedAt = T1) => ({ __typename: 'CheckRun', name, status: state, conclusion, startedAt: T1, completedAt });
const thread = (extra) => ({ threadId: 't1', projectId: 'p1', pullRequests: [], pullRequestCount: 0, branch: 'feature/x', worktreePath: null, ...extra });
const NAMES = { requiredContexts: ['ci/unit', 'ci/e2e'], aggregateContext: 'ci/all', includeCheckRuns: false };

function fakeGh({ rollup = [], state = 'OPEN', baseRefName = 'main', list = [{ number: 7 }], descriptions = [], remote } = {}) {
  const calls = [];
  const execFileImpl = async (file, args, options) => {
    calls.push({ file, args, options });
    if (file === 'git') return { stdout: remote ?? '' };
    if (args[0] === 'pr' && args[1] === 'list') return { stdout: JSON.stringify(list) };
    if (args[0] === 'pr') {
      const payload = { number: 7, state, headRefOid: SHA, url: 'https://github.com/Acme/Widgets/pull/7', statusCheckRollup: rollup };
      if (baseRefName !== null) payload.baseRefName = baseRefName;
      return { stdout: JSON.stringify(payload) };
    }
    const page = Number(new URL(args[1], 'https://example.test').searchParams.get('page') ?? 1);
    return { stdout: JSON.stringify(descriptions.slice((page - 1) * 100, page * 100)) };
  };
  return { calls, execFileImpl };
}

async function summary(options, { collector = {}, input = {} } = {}) {
  const gh = fakeGh(options);
  const instance = createGateCollector({ execFileImpl: gh.execFileImpl, projectRepos: { p1: 'acme/widgets' }, githubChecks: NAMES, ...collector });
  return { ...gh, result: await instance.collectForThread({ thread: thread(), children: [], isRemoteHost: false, ...input }) };
}

test('resolves the repo from config, passes --repo, uses a timeout and no shell', async () => {
  const { calls, result } = await summary({ rollup: [status('ci/all', 'SUCCESS', T2)] });
  assert.equal(result.prs[0].repo, 'Acme/Widgets');
  for (const call of calls) {
    assert.equal(call.file, 'gh');
    assert.ok(call.args.includes('--repo') || call.args.some((a) => a.startsWith('repos/acme/widgets')), call.args.join(' '));
    assert.equal(call.options.timeout, 15000);
    assert.ok(!call.options.shell);
  }
});

test('falls back to the git remote only for local hosts', async () => {
  const remote = 'git@github.com:Acme/Widgets.git\n';
  const local = await summary({ remote }, { collector: { projectRepos: {} }, input: { thread: thread({ worktreePath: '/work/tree' }) } });
  assert.equal(local.result.prs.length, 1);
  const away = await summary({ remote }, { collector: { projectRepos: {} }, input: { thread: thread({ worktreePath: '/work/tree' }), isRemoteHost: true } });
  assert.equal(away.result.prs.length, 0);
  assert.ok(!away.calls.some((call) => call.file === 'git'));
});

test('only OPEN pull requests are reported', async () => {
  for (const state of ['CLOSED', 'MERGED']) assert.deepEqual((await summary({ state, rollup: [status('ci/all', 'SUCCESS')] })).result.prs, []);
});

test('looks up the branch when T3 lists no pull request despite counting three, and skips default branches', async () => {
  const { calls, result } = await summary({}, { input: { thread: thread({ pullRequestCount: 3 }) } });
  assert.ok(calls[0].args.includes('--head') && calls[0].args.includes('feature/x'));
  assert.equal(result.prs.length, 1);
  assert.equal((await summary({}, { input: { thread: thread({ branch: 'main' }) } })).calls.length, 0);
});

test('merges pull requests of the thread and its children without duplicates', async () => {
  const pr = { repository: 'acme/widgets', number: 7, url: 'https://github.com/Acme/Widgets/pull/7', state: 'open' };
  const { result, calls } = await summary({}, { input: { thread: thread({ pullRequests: [pr] }), children: [thread({ threadId: 'c1', pullRequests: [pr] })] } });
  assert.equal(result.prs.length, 1);
  assert.deepEqual(result.prs[0].threadIds.sort(), ['c1', 't1']);
  assert.equal(calls.filter((c) => c.args[1] === 'view').length, 1);
});

test('stays pending while one required role runs and the aggregate is missing', async () => {
  const pr = (await summary({ rollup: [status('ci/unit', 'SUCCESS'), status('ci/e2e', 'PENDING', T2)] })).result.prs[0];
  assert.equal(pr.aggregateState, 'pending');
  assert.equal(pr.pendingSinceMs, Date.parse(T2));
  assert.equal((await summary({ rollup: [status('ci/unit', 'SUCCESS')] })).result.prs[0].aggregateState, 'pending');
});

test('a terminal aggregate context decides state and completion time', async () => {
  const pr = (await summary({ rollup: [status('ci/unit', 'SUCCESS'), status('ci/all', 'SUCCESS', T2), status('unrelated/bot', 'FAILURE')] })).result.prs[0];
  assert.equal(pr.aggregateState, 'success');
  assert.equal(pr.completedAtMs, Date.parse(T2));
});

test('a failed required role fails immediately', async () => {
  const pr = (await summary({ rollup: [status('ci/unit', 'FAILURE', T1), status('ci/e2e', 'PENDING', T2)] })).result.prs[0];
  assert.equal(pr.aggregateState, 'failure');
  assert.equal(pr.completedAtMs, Date.parse(T1));
});

test('aggregates plain GitHub Actions check runs', async () => {
  const collector = { githubChecks: { requiredContexts: [], aggregateContext: '', includeCheckRuns: true } };
  const run = async (rollup) => (await summary({ rollup }, { collector })).result.prs[0];
  assert.equal((await run([checkRun('test', 'COMPLETED', 'SUCCESS'), checkRun('lint', 'IN_PROGRESS')])).aggregateState, 'pending');
  const done = await run([checkRun('test', 'COMPLETED', 'SUCCESS', T2), checkRun('lint', 'COMPLETED', 'SKIPPED', T1)]);
  assert.equal(done.aggregateState, 'success');
  assert.equal(done.completedAtMs, Date.parse(T2));
  assert.equal((await run([checkRun('test', 'COMPLETED', 'TIMED_OUT')])).aggregateState, 'failure');
  assert.equal((await run([])).aggregateState, 'none');
});

test('reads an explicit timeout published in a pending status description', async () => {
  const { result } = await summary({ rollup: [status('ci/unit', 'PENDING')], descriptions: [{ context: 'ci/unit', state: 'pending', description: 'queued, timeout=120m' }] });
  assert.equal(result.prs[0].explicitTimeoutMs, 120 * 60 * 1000);
});

test('gh failures and timeouts are reported without aborting', async () => {
  const instance = createGateCollector({ execFileImpl: async () => { throw Object.assign(new Error('killed'), { killed: true }); }, projectRepos: { p1: 'acme/widgets' } });
  const result = await instance.collectForThread({ thread: thread(), children: [], isRemoteHost: false });
  assert.deepEqual(result.prs, []);
  assert.match(result.errors[0], /gh/);
});

test('local gate files count only for the matching repo and SHA, never for remote hosts', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'stall-gates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'Acme-Widgets');
  await mkdir(dir);
  const lock = (sha) => writeFile(path.join(dir, 'queue.lock'), JSON.stringify({ sha, startedAt: T1 }));
  await lock(OTHER);
  await writeFile(path.join(dir, `${SHA}.gates.json`), JSON.stringify({ version: 1, sha: SHA }));
  let local = (await summary({}, { collector: { gatesRootDir: root } })).result.localGateStatus;
  assert.equal(local.queueLockActive, true);
  assert.equal(local.queueLockMatchesSha, false);
  assert.equal(local.shaMatched, true);
  assert.equal(local.gatesJson.sha, SHA);
  await lock(SHA);
  local = (await summary({}, { collector: { gatesRootDir: root } })).result.localGateStatus;
  assert.equal(local.queueLockMatchesSha, true);
  assert.equal(local.queueLockStartedAtMs, Date.parse(T1));
  assert.deepEqual((await summary({}, { collector: { gatesRootDir: root }, input: { isRemoteHost: true } })).result.localGateStatus, { available: false, reason: 'unavailable_on_remote_host' });
  assert.deepEqual((await summary({})).result.localGateStatus, { available: false, reason: 'not_configured' });
});

test('a context without a usable timestamp does not poison the aggregate times', async () => {
  const first = async (rollup) => (await summary({ rollup })).result.prs[0];
  const failed = await first([status('ci/unit', 'FAILURE', 'not a date'), status('ci/e2e', 'FAILURE', T2)]);
  assert.deepEqual([failed.aggregateState, failed.completedAtMs], ['failure', Date.parse(T2)]);
  const pending = await first([status('ci/unit', 'PENDING', undefined), status('ci/e2e', 'PENDING', T1)]);
  assert.deepEqual([pending.aggregateState, pending.pendingSinceMs], ['pending', Date.parse(T1)]);
  const collector = { githubChecks: { requiredContexts: [], aggregateContext: '', includeCheckRuns: true } };
  const run = async (rollup) => (await summary({ rollup }, { collector })).result.prs[0];
  const passed = await run([checkRun('a', 'COMPLETED', 'SUCCESS', '0001-01-01T00:00:00Z'), checkRun('b', 'COMPLETED', 'SUCCESS', T2)]);
  assert.deepEqual([passed.aggregateState, passed.completedAtMs], ['success', Date.parse(T2)]);
  const unknown = await run([checkRun('a', 'COMPLETED', 'SUCCESS', '')]);
  assert.deepEqual([unknown.aggregateState, unknown.completedAtMs], ['success', null]);
});

test('a failed lookup of pending status descriptions is reported as a gh error', async () => {
  const gh = fakeGh({ rollup: [status('ci/unit', 'PENDING')] });
  const execFileImpl = async (file, args, options) => {
    if (args[0] === 'api') throw Object.assign(new Error('killed'), { killed: true });
    return gh.execFileImpl(file, args, options);
  };
  const instance = createGateCollector({ execFileImpl, projectRepos: { p1: 'acme/widgets' }, githubChecks: NAMES });
  const result = await instance.collectForThread({ thread: thread(), children: [], isRemoteHost: false });
  assert.match(result.errors[0], /timeout/);
});

test('distinct check runs sharing a display name are preserved instead of shadowing each other', async () => {
  const collector = { githubChecks: { requiredContexts: [], aggregateContext: '', includeCheckRuns: true } };
  const run = async (rollup) => (await summary({ rollup }, { collector })).result.prs[0];
  const pending = await run([
    { __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: '', startedAt: T1, completedAt: '' },
    { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: T2, completedAt: T2 },
  ]);
  assert.equal(pending.aggregateState, 'pending');
  assert.equal(pending.pendingSinceMs, Date.parse(T1));
  assert.equal(pending.contexts.length, 2);

  const failed = await run([
    { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: T1, completedAt: T1 },
    { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: T2, completedAt: T2 },
  ]);
  assert.equal(failed.aggregateState, 'failure');
  assert.equal(failed.completedAtMs, Date.parse(T1));
  assert.equal(failed.contexts.length, 2);

  // Legacy commit statuses are still uniquely keyed by context name and keep only the newest entry.
  const superseded = (await summary({ rollup: [status('ci/unit', 'FAILURE', T1), status('ci/unit', 'SUCCESS', T2), status('ci/e2e', 'SUCCESS', T1), status('ci/all', 'SUCCESS', T2)] })).result.prs[0];
  assert.equal(superseded.aggregateState, 'success');
  assert.equal(superseded.completedAtMs, Date.parse(T2));
});

test('uses standard contexts for default branches and nonDefaultBranch overrides for incremental branches', async () => {
  const withNonDefault = {
    githubChecks: {
      requiredContexts: ['ci/unit', 'ci/e2e'],
      aggregateContext: 'ci/all',
      includeCheckRuns: false,
      nonDefaultBranch: { requiredContexts: ['ci/unit', 'ci/lint'], aggregateContext: '' },
    },
  };

  // Default branch (main / master) keeps standard requiredContexts + aggregateContext.
  for (const baseRefName of ['main', 'master']) {
    const missingMainOnly = await summary({ baseRefName, rollup: [status('ci/unit', 'SUCCESS', T1), status('ci/lint', 'SUCCESS', T2)] }, { collector: withNonDefault });
    const viewCall = missingMainOnly.calls.find((call) => call.args[0] === 'pr' && call.args[1] === 'view');
    assert.ok(viewCall.args.includes('number,state,baseRefName,headRefOid,url,statusCheckRollup'));
    assert.equal(missingMainOnly.result.prs[0].baseRefName, baseRefName);
    assert.equal(missingMainOnly.result.prs[0].aggregateState, 'pending');

    const fullMain = await summary({ baseRefName, rollup: [status('ci/unit', 'SUCCESS', T1), status('ci/e2e', 'SUCCESS', T1), status('ci/all', 'SUCCESS', T2)] }, { collector: withNonDefault });
    assert.equal(fullMain.result.prs[0].aggregateState, 'success');
    assert.equal(fullMain.result.prs[0].completedAtMs, Date.parse(T2));
  }

  // Non-default branch (e.g. pkg/batch-x) succeeds once its own contexts pass, without aggregateContext or main-only contexts.
  const pkgPass = await summary({ baseRefName: 'pkg/batch-x', rollup: [status('ci/unit', 'SUCCESS', T1), status('ci/lint', 'SUCCESS', T2)] }, { collector: withNonDefault });
  assert.equal(pkgPass.result.prs[0].baseRefName, 'pkg/batch-x');
  assert.equal(pkgPass.result.prs[0].aggregateState, 'success');
  assert.equal(pkgPass.result.prs[0].completedAtMs, Date.parse(T2));

  // Non-default branch stays pending if one of its own contexts is missing or pending, and fails if one fails.
  const pkgMissing = await summary({ baseRefName: 'pkg/batch-x', rollup: [status('ci/unit', 'SUCCESS', T1)] }, { collector: withNonDefault });
  assert.equal(pkgMissing.result.prs[0].aggregateState, 'pending');
  const pkgPending = await summary({ baseRefName: 'pkg/batch-x', rollup: [status('ci/unit', 'SUCCESS', T1), status('ci/lint', 'PENDING', T2)] }, { collector: withNonDefault });
  assert.equal(pkgPending.result.prs[0].aggregateState, 'pending');
  assert.equal(pkgPending.result.prs[0].pendingSinceMs, Date.parse(T2));
  const pkgFailed = await summary({ baseRefName: 'pkg/batch-x', rollup: [status('ci/unit', 'FAILURE', T1), status('ci/lint', 'SUCCESS', T2)] }, { collector: withNonDefault });
  assert.equal(pkgFailed.result.prs[0].aggregateState, 'failure');
  assert.equal(pkgFailed.result.prs[0].completedAtMs, Date.parse(T1));
});

test('omitting nonDefaultBranch or baseRefName preserves legacy behavior for non-default branches', async () => {
  // Without nonDefaultBranch, a PR targeting pkg/batch-x still requires all top-level contexts + aggregateContext.
  const withoutOverride = await summary({ baseRefName: 'pkg/batch-x', rollup: [status('ci/unit', 'SUCCESS', T1)] });
  assert.equal(withoutOverride.result.prs[0].baseRefName, 'pkg/batch-x');
  assert.equal(withoutOverride.result.prs[0].aggregateState, 'pending');

  const withNullOverride = await summary(
    { baseRefName: 'pkg/batch-x', rollup: [status('ci/unit', 'SUCCESS', T1)] },
    { collector: { githubChecks: { ...NAMES, nonDefaultBranch: null } } },
  );
  assert.equal(withNullOverride.result.prs[0].aggregateState, 'pending');

  // When baseRefName is absent, nonDefaultBranch is not applied.
  const missingBase = await summary(
    { baseRefName: null, rollup: [status('ci/unit', 'SUCCESS', T1)] },
    { collector: { githubChecks: { ...NAMES, nonDefaultBranch: { requiredContexts: ['ci/unit'], aggregateContext: '' } } } },
  );
  assert.equal(missingBase.result.prs[0].baseRefName, null);
  assert.equal(missingBase.result.prs[0].aggregateState, 'pending');
});

test('package watcher wakes on dedicated statuses after the last turn without a required check or model budget', async () => {
  const { evaluateStage1 } = await import('../../scripts/stall-monitor/stage1-evaluator.mjs');
  const requiredContexts = ['alfe-gates/suites', 'alfe-gates/playwright'];
  const checks = { requiredContexts, aggregateContext: '', includeCheckRuns: false };
  const entry = (index, state, time) => ({ context: requiredContexts[index], state, created_at: '2026-12-18T' + time + 'Z' });
  const done = [entry(0, 'success', '07:09:28'), entry(1, 'success', '06:22:38')];
  const pinnedThread = thread({ branch: 'main', pinned: true, status: 'waiting', lastTurnAtMs: Date.parse('2026-12-18T06:12:34Z'),
    pendingBackgroundTasks: [{ taskId: 'pull-request-watch:github.com/acme/widgets#7' }] });
  async function replay(descriptions) {
    const { result } = await summary({ baseRefName: 'pkg/batch-sicurezza-chat', descriptions },
      { input: { thread: pinnedThread }, collector: { githubChecks: { ...NAMES, nonDefaultBranch: checks } } });
    return evaluateStage1({ pinnedThread, allReachableThreads: [pinnedThread], gateSummary: result,
      nowMs: Date.parse('2026-12-18T07:20:00Z'), config: { graceWindowMs: 180000, gatePendingTimeoutMs: 7200000 } });
  }
  assert.equal((await replay([...done, entry(0, 'pending', '06:06:35')])).outcome, 'WAKE_THREAD');
  assert.equal((await replay([done[0]])).outcome, 'WAIT_JOB');
  const firstPage = [done[0], ...Array(99).fill(entry(0, 'pending', '06:06:35'))];
  assert.equal((await replay([...firstPage, done[1]])).outcome, 'WAKE_THREAD');
  assert.equal((await replay([entry(0, 'pending', '07:10:00'), ...done])).outcome, 'WAIT_JOB');
  assert.equal((await replay([entry(0, 'failure', '07:10:00'), ...done])).outcome, 'WAKE_THREAD');
});
