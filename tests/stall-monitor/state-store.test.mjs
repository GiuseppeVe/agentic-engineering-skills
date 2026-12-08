import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  acquireLock, appendJsonlRotated, consumeStage2Budget, emptyState, getCachedVerdict, getRemoteChildren, hasTurnWake,
  isInCooldown, loadState, pruneState, recordTurnWake, redactSecrets, releaseLock, saveStateAtomic, setCachedVerdict,
  updateRemoteChildren,
} from '../../scripts/stall-monitor/state-store.mjs';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const NOW = Date.parse('2026-01-10T12:00:00Z');

async function tempDir(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'stall-state-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const owner = (extra) => ({ pid: 1111, pidNsId: 'ns-a', hostname: 'h', now: () => NOW, isAlive: () => true, ...extra });

test('a second holder is refused while the first is alive and allowed after release', async (t) => {
  const lock = path.join(await tempDir(t), 'run.lock');
  const first = await acquireLock(lock, owner());
  assert.equal(first.ok, true);
  assert.equal((await acquireLock(lock, owner({ pid: 2222 }))).ok, false);
  await releaseLock(lock, first.ownerToken);
  assert.equal((await acquireLock(lock, owner({ pid: 2222 }))).ok, true);
});

test('concurrent acquisitions produce exactly one holder', async (t) => {
  const lock = path.join(await tempDir(t), 'run.lock');
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => acquireLock(lock, owner({ pid: 100 + i }))));
  assert.equal(results.filter((r) => r.ok).length, 1);
});

test('release with a foreign owner token leaves the lock in place', async (t) => {
  const lock = path.join(await tempDir(t), 'run.lock');
  const first = await acquireLock(lock, owner());
  await releaseLock(lock, 'someone-else');
  assert.equal(JSON.parse(await readFile(lock, 'utf8')).ownerToken, first.ownerToken);
});

test('a dead holder is recovered, but EPERM counts as alive', async (t) => {
  const lock = path.join(await tempDir(t), 'run.lock');
  await acquireLock(lock, owner());
  const eperm = () => { throw Object.assign(new Error('eperm'), { code: 'EPERM' }); };
  assert.equal((await acquireLock(lock, owner({ pid: 2, isAlive: undefined, kill: eperm }))).ok, false);
  const gone = () => { throw Object.assign(new Error('esrch'), { code: 'ESRCH' }); };
  assert.equal((await acquireLock(lock, owner({ pid: 2, isAlive: undefined, kill: gone }))).ok, true);
});

test('a lock from another PID namespace is kept until it exceeds the stale age', async (t) => {
  const lock = path.join(await tempDir(t), 'run.lock');
  await acquireLock(lock, owner());
  const other = owner({ pidNsId: 'ns-b', isAlive: () => false });
  assert.equal((await acquireLock(lock, { ...other, now: () => NOW + 29 * MIN })).ok, false);
  assert.equal((await acquireLock(lock, { ...other, now: () => NOW + 31 * MIN })).ok, true);
});

test('stale recovery never removes a lock whose owner token changed in between', async (t) => {
  const lock = path.join(await tempDir(t), 'run.lock');
  await acquireLock(lock, owner());
  const fresh = JSON.stringify({ pid: 3, pidNsId: 'ns-a', hostname: 'h', ownerToken: 'fresh', startedAt: new Date(NOW).toISOString() });
  const result = await acquireLock(lock, owner({ pid: 2, isAlive: () => false, beforeStaleRemoval: () => writeFile(lock, fresh) }));
  assert.equal(result.ok, false);
  assert.equal(JSON.parse(await readFile(lock, 'utf8')).ownerToken, 'fresh');
});

test('state round-trips atomically with owner-only mode and survives a corrupt file', async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, 'sub', 'state.json');
  assert.deepEqual(await loadState(file), emptyState());
  const state = emptyState();
  recordTurnWake(state, { threadId: 't', lastTurnId: 'r1', eventKey: 'e', clientRequestId: 'c', wokenAt: NOW });
  await saveStateAtomic(file, state, { now: NOW });
  assert.equal(hasTurnWake(await loadState(file), 't', 'r1'), true);
  assert.deepEqual(await readdir(path.dirname(file)), ['state.json']);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0);
  await writeFile(file, '{broken');
  assert.deepEqual(await loadState(file), emptyState());
});

test('a turn is woken at most once for good, while the cooldown spans consecutive turns', () => {
  const state = emptyState();
  recordTurnWake(state, { threadId: 't', lastTurnId: 'r1', eventKey: 'e', clientRequestId: 'c', wokenAt: NOW });
  pruneState(state, { now: NOW + 60 * MIN });
  assert.equal(hasTurnWake(state, 't', 'r1', NOW + 60 * MIN), true);
  assert.equal(hasTurnWake(state, 't', 'r2'), false);
  assert.equal(isInCooldown(state, 't', NOW + 29 * MIN, 30 * MIN), true);
  assert.equal(isInCooldown(state, 't', NOW + 31 * MIN, 30 * MIN), false);
});

test('wake records of an observed turn survive pruning; unobserved ones expire after seven days', () => {
  const state = emptyState();
  for (const id of ['seen', 'gone']) recordTurnWake(state, { threadId: id, lastTurnId: 'r1', eventKey: 'e', clientRequestId: 'c', wokenAt: NOW });
  assert.equal(hasTurnWake(state, 'seen', 'r1', NOW + 6 * DAY), true);
  pruneState(state, { now: NOW + 8 * DAY });
  assert.equal(hasTurnWake(state, 'seen', 'r1'), true);
  assert.equal(hasTurnWake(state, 'gone', 'r1'), false);
});

test('model verdicts are cached for the TTL, transient errors are not', () => {
  const state = emptyState();
  setCachedVerdict(state, 'k1', { verdict: 'WAIT_OWNER', transientError: false }, NOW, { ttlMs: 90 * MIN });
  setCachedVerdict(state, 'k2', { verdict: 'UNCERTAIN', transientError: false }, NOW, { ttlMs: 90 * MIN });
  setCachedVerdict(state, 'k3', { verdict: 'UNCERTAIN', transientError: true }, NOW, { ttlMs: 90 * MIN });
  assert.equal(getCachedVerdict(state, 'k1', NOW + 89 * MIN).verdict, 'WAIT_OWNER');
  assert.equal(getCachedVerdict(state, 'k1', NOW + 91 * MIN), null);
  assert.equal(getCachedVerdict(state, 'k2', NOW + MIN).verdict, 'UNCERTAIN');
  assert.equal(getCachedVerdict(state, 'k3', NOW + MIN), null);
});

test('the daily Stage 2 budget resets on the UTC day', () => {
  const state = emptyState();
  assert.equal(consumeStage2Budget(state, NOW, 2), true);
  assert.equal(consumeStage2Budget(state, NOW, 2), true);
  assert.equal(consumeStage2Budget(state, NOW, 2), false);
  assert.equal(consumeStage2Budget(state, NOW + DAY, 2), true);
});

test('remote children are overwritten on reconnect, expire after 24h and on parent turn advance', () => {
  const state = emptyState();
  const children = [{ threadId: 'c1', parentThreadId: 'p', status: 'running' }];
  updateRemoteChildren(state, { environmentId: 'remote', parents: [{ threadId: 'p', lastTurnId: 'r1', children }], now: NOW });
  assert.equal(getRemoteChildren(state, 'p', { now: NOW + MIN, parentLastTurnId: 'r1' })[0].environmentId, 'remote');
  assert.deepEqual(getRemoteChildren(state, 'p', { now: NOW + MIN, parentLastTurnId: 'r2' }), []);
  assert.deepEqual(getRemoteChildren(state, 'p', { now: NOW + DAY + MIN, parentLastTurnId: 'r1' }), []);
  updateRemoteChildren(state, { environmentId: 'remote', parents: [{ threadId: 'p', lastTurnId: 'r1', children: [] }], now: NOW + MIN });
  assert.deepEqual(getRemoteChildren(state, 'p', { now: NOW + MIN, parentLastTurnId: 'r1' }), []);
});

test('redacts every secret shape plus known opaque secrets', () => {
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'c2lnbmF0dXJl'].join('.');
  const tail = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4';
  const samples = [
    `Bearer ${tail}`, jwt,
    ...['ghp', 'gho', 'ghs', 'ghu', 'ghr'].map((p) => [p, tail].join('_')),
    ['github', 'pat', tail].join('_'), ['sk', tail].join('-'),
    ['123456789', 'A'.repeat(35)].join(':'),
    `{"access_token":"${tail}"}`, `{"refreshToken": "${tail}"}`,
    `Cookie: session=${tail}`, `Authorization: Basic ${tail}`, 'opaque-known-secret-value',
  ];
  for (const sample of samples) {
    const out = redactSecrets(`before ${sample}`, ['opaque-known-secret-value']);
    assert.ok(!out.includes(tail) && !out.includes('opaque-known-secret-value') && !out.includes('A'.repeat(35)) && !out.includes('c2lnbmF0dXJl'), sample);
    assert.ok(out.startsWith('before '));
  }
  assert.deepEqual(redactSecrets({ accessToken: tail, nested: [{ cookie: tail, note: 'task-list stays' }] }), { accessToken: '[REDACTED]', nested: [{ cookie: '[REDACTED]', note: 'task-list stays' }] });
});

test('JSONL log rotates at the size cap and keeps owner-only files', async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, 'decisions.jsonl');
  for (let i = 0; i < 12; i += 1) await appendJsonlRotated(file, { i, pad: 'x'.repeat(60) }, { maxBytes: 200, maxFiles: 3 });
  assert.deepEqual((await readdir(dir)).sort(), ['decisions.jsonl', 'decisions.jsonl.1', 'decisions.jsonl.2', 'decisions.jsonl.3']);
  assert.equal(JSON.parse((await readFile(file, 'utf8')).trim().split('\n').at(-1)).i, 11);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0);
});
