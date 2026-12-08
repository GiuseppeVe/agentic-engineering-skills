// Read-only tool surface of the Stage 2 judge.
//
// Run directly, this file is a stdio MCP bridge that holds no credentials: it forwards tool calls
// over a local socket to the parent process, which owns the handlers and enforces every limit.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, mkdtemp, open, realpath, rm } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { isValidRepo, localGateDir, readLocalJson } from './gate-collector.mjs';
import { redactSecrets } from './state-store.mjs';

const SHA = /^[0-9a-f]{7,40}$/;
const MAX_LINES = 200;
const MAX_TAIL_BYTES = 64 * 1024;
const MAX_MESSAGE_CHARS = 256 * 1024;
const BRIDGE_LIFETIME_MS = 60 * 1000;
const BRIDGE_HOST = '127.0.0.1';

const readOnly = (name, description, properties, required) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false },
});

export const TOOLS = [
  readOnly('t3_inspect', 'Read the pinned thread or one of its children, or list them.', { action: { type: 'string', enum: ['read_thread', 'list_threads'] }, thread_id: { type: 'string' } }, ['action']),
  readOnly('gh_status', 'Commit statuses and pull request checks. Give repo plus pr or sha.', { repo: { type: 'string' }, pr: { type: 'integer' }, sha: { type: 'string' } }, ['repo']),
  readOnly('gate_local_status', 'Local gate result file and queue lock for a commit.', { repo: { type: 'string' }, sha: { type: 'string' } }, ['repo', 'sha']),
  readOnly('read_log_tail', 'Last lines of a log file inside the allowed directories.', { path: { type: 'string' }, lines: { type: 'integer' } }, ['path']),
  readOnly('check_pid', 'Whether a local process is alive.', { pid: { type: 'integer' } }, ['pid']),
];
export const TOOL_NAMES = TOOLS.map((tool) => tool.name);

const fail = (error) => ({ ok: false, error });

export function createReadOnlyHandlers({
  pinnedThreadId,
  childThreadIds = [],
  readThread,
  listThreads,
  execFileImpl = promisify(execFile),
  openImpl = open,
  kill = process.kill.bind(process),
  gatesRootDir = '',
  allowedLogDirs = [],
  allowedRepos,
  isRemoteHost = false,
  inContainerPidNs = false,
  knownSecrets = [],
  maxToolCalls = 5,
  ghTimeoutMs = 15000,
}) {
  const scope = new Set([pinnedThreadId, ...childThreadIds]);
  // An explicit list, even an empty one, restricts gh_status and gate_local_status to those repositories.
  const repos = allowedRepos && new Set(allowedRepos.map((repo) => repo.toLowerCase()));
  const repoAllowed = (repo) => isValidRepo(repo) && (!repos || repos.has(repo.toLowerCase()));
  let used = 0;

  const tools = {
    async t3_inspect({ action, thread_id: threadId }) {
      if (action === 'list_threads') return { ok: true, threads: (await listThreads()).filter((thread) => scope.has(thread.threadId)) };
      if (action !== 'read_thread' || typeof threadId !== 'string') return fail('invalid_arguments');
      if (!scope.has(threadId)) return fail('thread_out_of_scope');
      return { ok: true, thread: await readThread(threadId) };
    },

    async gh_status({ repo, pr, sha }) {
      if (!repoAllowed(repo)) return fail('repo_not_allowed');
      let args;
      if (pr !== undefined) {
        if (!Number.isSafeInteger(pr) || pr <= 0) return fail('invalid_arguments');
        args = ['pr', 'view', '--repo', repo, '--json', 'number,state,headRefOid,statusCheckRollup', '--', String(pr)];
      } else {
        if (typeof sha !== 'string' || !SHA.test(sha)) return fail('invalid_arguments');
        args = ['api', '--method', 'GET', '--', `repos/${repo}/commits/${sha}/status`];
      }
      const { stdout } = await execFileImpl('gh', args, { timeout: ghTimeoutMs, maxBuffer: 1024 * 1024, windowsHide: true });
      return { ok: true, data: JSON.parse(stdout) };
    },

    async gate_local_status({ repo, sha }) {
      if (isRemoteHost) return fail('unavailable_on_remote_host');
      if (!gatesRootDir) return fail('not_configured');
      if (!repoAllowed(repo) || typeof sha !== 'string' || !SHA.test(sha)) return fail('invalid_arguments');
      const dir = localGateDir(gatesRootDir, repo);
      return {
        ok: true,
        gatesJson: await readLocalJson(path.join(dir, `${sha}.gates.json`)),
        queueLock: await readLocalJson(path.join(dir, 'queue.lock')),
      };
    },

    async read_log_tail({ path: target, lines = 50 }) {
      if (isRemoteHost) return fail('unavailable_on_remote_host');
      if (typeof target !== 'string' || !path.isAbsolute(target) || !Number.isSafeInteger(lines) || lines <= 0) return fail('invalid_arguments');
      const real = await realpath(target).catch(() => null);
      const roots = await Promise.all(allowedLogDirs.map((dir) => realpath(dir).catch(() => null)));
      // The separator suffix keeps a sibling such as `<dir>-evil` outside.
      if (!real || !roots.some((root) => root && real.startsWith(root.endsWith(path.sep) ? root : root + path.sep))) return fail('path_not_allowed');
      let handle;
      try {
        // O_NONBLOCK keeps a FIFO from blocking the open; the type is checked on the open handle.
        handle = await openImpl(real, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
      } catch {
        return fail('not_a_regular_file');
      }
      try {
        const info = await handle.stat();
        if (!info.isFile()) return fail('not_a_regular_file');
        const length = Math.min(info.size, MAX_TAIL_BYTES);
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, info.size - length);
        const all = buffer.toString('utf8').split('\n');
        if (all.at(-1) === '') all.pop();
        // Redact before cutting, so a secret cannot survive by being split.
        return { ok: true, lines: redactSecrets(all, knownSecrets).slice(-Math.min(lines, MAX_LINES)) };
      } finally {
        await handle.close();
      }
    },

    async check_pid({ pid }) {
      if (isRemoteHost) return fail('unavailable_on_remote_host');
      if (inContainerPidNs) return fail('unavailable_in_container_pid_ns');
      if (!Number.isSafeInteger(pid) || pid <= 0) return fail('invalid_arguments');
      try {
        kill(pid, 0);
        return { ok: true, state: 'alive' };
      } catch (error) {
        return { ok: true, state: error.code === 'EPERM' ? 'alive' : 'dead' };
      }
    },
  };

  return {
    async call(name, args) {
      if (used >= maxToolCalls) return fail('tool_budget_exceeded');
      used += 1;
      if (!TOOL_NAMES.includes(name)) return fail('unknown_tool');
      try {
        return redactSecrets(await tools[name](args ?? {}), knownSecrets);
      } catch (error) {
        return fail(redactSecrets(`tool_failed: ${String(error.message).split('\n')[0].slice(0, 200)}`, knownSecrets));
      }
    },
    used: () => used,
  };
}

/** Serves the handlers on an owner-only Unix socket, or on loopback where those do not exist. */
export async function startBridgeHost({ handlers, platform = process.platform }) {
  const token = randomBytes(32).toString('hex');
  const server = createServer((socket) => {
    let buffer = '';
    socket.setEncoding('utf8');
    socket.setTimeout(30000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', async (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX_MESSAGE_CHARS) return socket.destroy();
      const end = buffer.indexOf('\n');
      if (end < 0) return undefined;
      const line = buffer.slice(0, end);
      buffer = '';
      socket.removeAllListeners('data');
      let response;
      try {
        const request = JSON.parse(line);
        response = request.token === token ? await handlers.call(request.tool, request.args) : fail('bridge_unauthorized');
      } catch {
        response = fail('bad_request');
      }
      return socket.end(`${JSON.stringify(response)}\n`);
    });
  });
  const sockets = new Set();
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });

  const dir = platform === 'win32' ? null : await mkdtemp(path.join(tmpdir(), 'stall-bridge-'));
  const socketPath = dir ? path.join(dir, 'bridge.sock') : null;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    if (socketPath) server.listen(socketPath, resolve);
    else server.listen(0, BRIDGE_HOST, resolve);
  });
  if (socketPath) await chmod(socketPath, 0o600);

  return {
    env: { STALL_JUDGE_BRIDGE: socketPath ?? `tcp:${server.address().port}`, STALL_JUDGE_BRIDGE_TOKEN: token },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
      if (dir) await rm(dir, { recursive: true, force: true });
    },
  };
}

function forward(address, token, tool, args) {
  return new Promise((resolve) => {
    const socket = address.startsWith('tcp:') ? connect(Number(address.slice(4)), BRIDGE_HOST) : connect(address);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.setTimeout(30000, () => socket.destroy());
    socket.on('connect', () => socket.write(`${JSON.stringify({ token, tool, args })}\n`));
    socket.on('data', (chunk) => { buffer += chunk; });
    socket.on('error', () => {});
    socket.on('close', () => {
      try {
        resolve(JSON.parse(buffer));
      } catch {
        resolve(fail('bridge_unavailable'));
      }
    });
  });
}

function serveStdio(env) {
  const { STALL_JUDGE_BRIDGE: address, STALL_JUDGE_BRIDGE_TOKEN: token } = env;
  if (!address || !token) throw new Error('bridge address and token are required');
  // Hard lifetime so an orphaned bridge cannot linger.
  setTimeout(() => process.exit(0), BRIDGE_LIFETIME_MS);
  const reply = (id, body) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...body })}\n`);
  const lines = createInterface({ input: process.stdin });
  lines.on('close', () => process.exit(0));
  lines.on('line', async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, params } = message;
    if (id === undefined) return;
    if (method === 'initialize') {
      reply(id, { result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'stall_judge', version: '1' } } });
    } else if (method === 'tools/list') {
      reply(id, { result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      const result = await forward(address, token, params?.name, params?.arguments);
      reply(id, { result: { content: [{ type: 'text', text: JSON.stringify(result) }], isError: result.ok === false } });
    } else if (method === 'ping') {
      reply(id, { result: {} });
    } else {
      reply(id, { error: { code: -32601, message: 'method not found' } });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serveStdio(process.env);
