import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createReadOnlyHandlers, startBridgeHost } from '../../scripts/stall-monitor/judge-mcp-server.mjs';

const SERVER = fileURLToPath(new URL('../../scripts/stall-monitor/judge-mcp-server.mjs', import.meta.url));
const SHA = 'c'.repeat(40);
const SECRET = 'opaque-oauth-secret-value';

async function fixture(t, overrides = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'stall-judge-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const logs = path.join(root, 'log');
  const evil = path.join(root, 'log-evil');
  const gates = path.join(root, 'gates');
  await mkdir(logs);
  await mkdir(evil);
  await mkdir(path.join(gates, 'acme-widgets'), { recursive: true });
  await writeFile(path.join(logs, 'job.txt'), `${Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n')}\ntoken ${SECRET}\n`);
  await writeFile(path.join(evil, 'job.txt'), 'outside');
  await writeFile(path.join(gates, 'acme-widgets', `${SHA}.gates.json`), JSON.stringify({ sha: SHA }));
  const ghCalls = [];
  const handlers = createReadOnlyHandlers({
    pinnedThreadId: 'p',
    childThreadIds: ['c1'],
    readThread: async (threadId) => ({ threadId, status: 'completed', messages: [] }),
    listThreads: async () => [{ threadId: 'p' }, { threadId: 'c1' }, { threadId: 'foreign' }],
    execFileImpl: async (file, args) => { ghCalls.push([file, ...args]); return { stdout: '{"state":"success"}' }; },
    gatesRootDir: gates,
    allowedLogDirs: [logs],
    allowedRepos: ['acme/widgets'],
    knownSecrets: [SECRET],
    maxToolCalls: 100,
    ...overrides,
  });
  return { root, logs, evil, handlers, ghCalls };
}

async function bridged(t, handlers, env = {}) {
  const host = await startBridgeHost({ handlers });
  const child = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...host.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  t.after(async () => { child.kill(); await host.close(); });
  const pending = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      pending.get(message.id)?.(message);
    }
  });
  let id = 0;
  const rpc = (method, params) => new Promise((resolve) => {
    id += 1;
    pending.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const call = async (name, args) => JSON.parse((await rpc('tools/call', { name, arguments: args })).result.content[0].text);
  return { rpc, call, child, exited, host };
}

test('the stdio bridge lists exactly five read-only tools and serves each of them', async (t) => {
  const { handlers, logs } = await fixture(t);
  const { rpc, call } = await bridged(t, handlers);
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  const tools = (await rpc('tools/list', {})).result.tools;
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['check_pid', 'gate_local_status', 'gh_status', 'read_log_tail', 't3_inspect']);
  assert.ok(tools.every((tool) => tool.annotations.readOnlyHint === true));
  assert.equal((await call('t3_inspect', { action: 'read_thread', thread_id: 'c1' })).thread.threadId, 'c1');
  assert.equal((await call('gh_status', { repo: 'acme/widgets', pr: 7 })).ok, true);
  assert.equal((await call('gate_local_status', { repo: 'acme/widgets', sha: SHA })).gatesJson.sha, SHA);
  assert.equal((await call('read_log_tail', { path: path.join(logs, 'job.txt'), lines: 2 })).ok, true);
  assert.equal((await call('check_pid', { pid: process.pid })).state, 'alive');
  for (const name of ['t3_thread_send', 'bash', 'constructor', '__proto__']) assert.equal((await call(name, {})).error, 'unknown_tool', name);
});

test('the bridge process exits when its stdin closes', async (t) => {
  const { handlers } = await fixture(t);
  const { child, exited, rpc } = await bridged(t, handlers);
  await rpc('initialize', { protocolVersion: '2025-06-18' });
  child.stdin.end();
  assert.equal(await exited, 0);
});

test('the bridge host rejects a wrong run token', async (t) => {
  const { handlers } = await fixture(t);
  const { call } = await bridged(t, handlers, { STALL_JUDGE_BRIDGE_TOKEN: 'wrong' });
  assert.equal((await call('check_pid', { pid: process.pid })).error, 'bridge_unauthorized');
});

test('t3_inspect is scoped to the pinned thread and its children', async (t) => {
  const { handlers } = await fixture(t);
  assert.equal((await handlers.call('t3_inspect', { action: 'read_thread', thread_id: 'foreign' })).error, 'thread_out_of_scope');
  assert.equal((await handlers.call('t3_inspect', { action: 'send', thread_id: 'p' })).error, 'invalid_arguments');
  assert.deepEqual((await handlers.call('t3_inspect', { action: 'list_threads' })).threads.map((x) => x.threadId), ['p', 'c1']);
});

test('gh_status and gate_local_status reject unsafe arguments before running anything', async (t) => {
  const { handlers, ghCalls } = await fixture(t);
  for (const args of [
    { repo: '--web', pr: 1 }, { repo: 'acme/widgets/../x', pr: 1 }, { repo: 'acme/widgets', pr: -1 }, { repo: 'acme/widgets', pr: '1;ls' },
    { repo: 'acme/widgets', sha: '../../x' }, { repo: 'acme/widgets' }, { repo: 'other/private', pr: 1 },
  ]) assert.equal((await handlers.call('gh_status', args)).ok, false, JSON.stringify(args));
  assert.equal(ghCalls.length, 0);
  assert.equal((await handlers.call('gate_local_status', { repo: '../..', sha: SHA })).ok, false);
  assert.equal((await handlers.call('gate_local_status', { repo: 'acme/widgets', sha: '..' })).ok, false);
  await handlers.call('gh_status', { repo: 'acme/widgets', sha: SHA });
  await handlers.call('gh_status', { repo: 'acme/widgets', pr: 7 });
  for (const call of ghCalls) assert.ok(call.includes('--'), call.join(' '));
});

test('an empty repository list allows none', async (t) => {
  const { handlers, ghCalls } = await fixture(t, { allowedRepos: [] });
  assert.equal((await handlers.call('gh_status', { repo: 'acme/widgets', pr: 1 })).error, 'repo_not_allowed');
  assert.equal(ghCalls.length, 0);
});

test('read_log_tail stays inside allowed directories and reads only regular files', async (t) => {
  const { handlers, logs, evil, root } = await fixture(t);
  const read = (target, lines) => handlers.call('read_log_tail', { path: target, lines });
  const tail = await read(path.join(logs, 'job.txt'), 5000);
  assert.equal(tail.lines.length, 200);
  assert.ok(!JSON.stringify(tail).includes(SECRET));
  for (const target of [path.join(logs, '..', 'log-evil', 'job.txt'), path.join(evil, 'job.txt'), `${logs}/../../etc/passwd`, logs, 'job.txt']) {
    assert.equal((await read(target)).ok, false, target);
  }
  const link = path.join(logs, 'link.txt');
  try {
    await symlink(path.join(evil, 'job.txt'), link);
  } catch {
    t.diagnostic('symlinks unavailable on this host');
    return;
  }
  assert.equal((await read(link)).error, 'path_not_allowed');
  assert.ok(root);
});

test('read_log_tail refuses special files', async (t) => {
  const { handlers, logs } = await fixture(t, { openImpl: async () => ({ stat: async () => ({ isFile: () => false }), close: async () => {} }) });
  assert.equal((await handlers.call('read_log_tail', { path: path.join(logs, 'job.txt') })).error, 'not_a_regular_file');
});

test('local tools are unavailable for remote hosts', async (t) => {
  const { handlers, logs } = await fixture(t, { isRemoteHost: true });
  for (const [name, args] of [['gate_local_status', { repo: 'acme/widgets', sha: SHA }], ['read_log_tail', { path: path.join(logs, 'job.txt') }], ['check_pid', { pid: 1 }]]) {
    assert.deepEqual(await handlers.call(name, args), { ok: false, error: 'unavailable_on_remote_host' });
  }
});

test('check_pid reports dead, treats EPERM as alive and is disabled inside a container PID namespace', async (t) => {
  const raise = (code) => () => { throw Object.assign(new Error(code), { code }); };
  assert.equal((await (await fixture(t, { kill: raise('ESRCH') })).handlers.call('check_pid', { pid: 5 })).state, 'dead');
  assert.equal((await (await fixture(t, { kill: raise('EPERM') })).handlers.call('check_pid', { pid: 5 })).state, 'alive');
  assert.deepEqual(await (await fixture(t, { inContainerPidNs: true })).handlers.call('check_pid', { pid: 5 }), { ok: false, error: 'unavailable_in_container_pid_ns' });
  const { handlers } = await fixture(t);
  for (const pid of [0, -1, 1.5, '5']) assert.equal((await handlers.call('check_pid', { pid })).ok, false);
});

test('the tool budget is enforced by the host', async (t) => {
  const { handlers } = await fixture(t, { maxToolCalls: 5 });
  for (let i = 0; i < 5; i += 1) assert.equal((await handlers.call('check_pid', { pid: process.pid })).ok, true);
  assert.deepEqual(await handlers.call('check_pid', { pid: process.pid }), { ok: false, error: 'tool_budget_exceeded' });
  assert.equal(handlers.used(), 5);
});
