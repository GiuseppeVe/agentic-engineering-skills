import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createT3McpClient, resolveMcpEndpoint } from '../../scripts/stall-monitor/t3-mcp-client.mjs';
import { runOAuthSetup, writeCredentials } from '../../scripts/stall-monitor/oauth-setup.mjs';

const LOOPBACK = ['127', '0', '0', '1'].join('.');
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-01-10T00:00:00Z');
const TOKEN = 'opaque-test-token-0123456789';

async function tempDir(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'stall-client-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function credentials(t, overrides = {}) {
  const file = path.join(await tempDir(t), 'oauth.json');
  await writeCredentials(file, {
    endpoint: 'https://t3.example.com/mcp',
    accessToken: TOKEN,
    refreshToken: null,
    issuedAt: new Date(NOW - DAY).toISOString(),
    expiresAt: new Date(NOW + 29 * DAY).toISOString(),
    clientId: 'client-1',
    ...overrides,
  });
  return file;
}

async function server(t, handler) {
  const requests = [];
  const instance = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const message = body ? JSON.parse(body) : null;
      requests.push({ headers: req.headers, message, method: req.method });
      handler({ req, res, message });
    });
  });
  await new Promise((resolve) => instance.listen(0, LOOPBACK, resolve));
  t.after(() => { instance.closeAllConnections(); instance.close(); });
  return { requests, endpoint: resolveMcpEndpoint({ mcpHost: LOOPBACK, mcpPort: instance.address().port }) };
}

const toolResult = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

function mcpHandler(tools, { sse = false } = {}) {
  return ({ res, message }) => {
    if (!message.id && message.method.startsWith('notifications/')) { res.writeHead(202).end(); return; }
    let result;
    if (message.method === 'initialize') {
      res.setHeader('Mcp-Session-Id', 'session-1');
      result = { protocolVersion: '2025-06-18', capabilities: {} };
    } else {
      const reply = tools[message.params.name];
      result = toolResult(typeof reply === 'function' ? reply(message.params.arguments) : reply);
    }
    const payload = JSON.stringify({ jsonrpc: '2.0', id: message.id, result });
    if (sse) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress' })}\n\n`);
      res.write(`event: message\ndata: ${payload}\n\n`);
      // The stream is left open on purpose: the client must stop reading at the matching id.
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(payload);
  };
}

const rawThread = {
  threadId: 't1', projectId: 'p1', title: 'Master', status: 'idle', latestRunId: 'run-2', pinned: true,
  settled: false, snoozed: false, blockedOnThreadWait: false, pendingBackgroundTasks: [],
  parentThreadId: null, pullRequests: [], pullRequestCount: 0, updatedAt: '2026-01-09T10:00:00Z',
};

test('endpoint is built from host, port and path, and refuses clear-text non-loopback hosts', () => {
  assert.equal(new URL(resolveMcpEndpoint({ mcpHost: LOOPBACK, mcpPort: 3773, mcpPath: '/mcp' })).pathname, '/mcp');
  assert.equal(resolveMcpEndpoint({ mcpEndpoint: 'https://t3.example.com/mcp' }), 'https://t3.example.com/mcp');
  assert.throws(() => resolveMcpEndpoint({ mcpEndpoint: 'http://t3.example.com/mcp' }), /https/);
});

test('credentials written by oauth-setup are read back by the client with owner-only mode', async (t) => {
  const { endpoint, requests } = await server(t, mcpHandler({ t3_environment_links: { environmentId: 'local-env', links: [] } }));
  const file = await credentials(t, { endpoint });
  const parsed = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(parsed.version, 1);
  assert.equal(parsed.subject, 'mcp-client');
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0);
  const client = createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW });
  assert.equal((await client.listEnvironments()).environmentId, 'local-env');
  assert.equal(requests[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(client.getTokensForRedaction(), [TOKEN]);
});

test('never sends the token to a different origin than the one that issued it', async (t) => {
  const file = await credentials(t);
  const client = createT3McpClient({ endpoint: 'https://other.example.net/mcp', tokenFilePath: file, fetchImpl: async () => assert.fail('must not send') });
  await assert.rejects(client.listEnvironments(), /origin/);
});

test('rejects a credential file readable by group or others', async (t) => {
  const file = await credentials(t);
  const client = createT3McpClient({
    endpoint: 'https://t3.example.com/mcp', tokenFilePath: file, now: () => NOW,
    checkFileMode: async () => 0o644, fetchImpl: async () => assert.fail('must not send the token'),
  });
  await assert.rejects(client.listEnvironments(), /permissions/);
});

test('handshake keeps Mcp-Session-Id and accepts JSON and SSE', async (t) => {
  for (const sse of [false, true]) {
    const { endpoint, requests } = await server(t, mcpHandler({ t3_thread_list: { threads: [rawThread], nextCursor: null } }, { sse }));
    const file = await credentials(t, { endpoint });
    const client = createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW, requestTimeoutMs: 3000 });
    const threads = await client.listThreads();
    assert.equal(threads[0].threadId, 't1');
    assert.equal(threads[0].lastTurnId, 'run-2');
    assert.deepEqual(requests.map((r) => r.message.method), ['initialize', 'notifications/initialized', 'tools/call']);
    assert.match(requests[0].headers.accept, /application\/json, text\/event-stream/);
    assert.equal(requests[2].headers['mcp-session-id'], 'session-1');
  }
});

test('pages the thread list and normalizes a thread read with its last three messages', async (t) => {
  const item = (type, text) => ({ type, text });
  const { endpoint, requests } = await server(t, mcpHandler({
    t3_thread_list: (args) => (args.cursor ? { threads: [rawThread, { ...rawThread, threadId: 't2' }], nextCursor: null } : { threads: [rawThread], nextCursor: 1 }),
    t3_thread_read: {
      thread: { ...rawThread, archived: false, pendingRequestCount: 1, branch: 'feature/x', worktreePath: null },
      recentRuns: [{ runId: 'run-2', requestedAt: '2026-01-09T09:00:00Z', completedAt: '2026-01-09T09:05:00Z' }],
      items: [item('user_message', 'a'), item('reasoning', 'skip'), item('assistant_message', 'b'), item('user_message', 'c'), item('assistant_message', 'd')],
    },
  }));
  const file = await credentials(t, { endpoint });
  const client = createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW });
  assert.deepEqual((await client.listThreads({ environmentId: 'remote' })).map((x) => x.threadId), ['t1', 't2']);
  const listCall = requests.find((r) => r.message.params?.name === 't3_thread_list').message.params.arguments;
  assert.equal(listCall.environmentId, 'remote');
  assert.equal(listCall.includeSubagents, true);
  assert.equal(listCall.allProjects, true);
  const read = await client.readThread({ threadId: 't1' });
  assert.equal(read.pendingRequestCount, 1);
  assert.equal(read.archived, false);
  assert.equal(read.branch, 'feature/x');
  assert.equal(read.lastTurnAtMs, Date.parse('2026-01-09T09:05:00Z'));
  assert.deepEqual(read.messages.map((m) => m.text), ['b', 'c', 'd']);
});

test('send passes the deterministic client request id and queues a new turn', async (t) => {
  const { endpoint, requests } = await server(t, mcpHandler({ t3_thread_send: { ok: true } }));
  const file = await credentials(t, { endpoint });
  const client = createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW });
  await client.sendThreadMessage({ threadId: 't1', message: 'hi', clientRequestId: 'k1', environmentId: 'remote' });
  assert.deepEqual(requests.at(-1).message.params.arguments, { threadId: 't1', message: 'hi', clientRequestId: 'k1', environmentId: 'remote', mode: 'queue' });
});

test('warns when the token expires soon and reports expiry', async (t) => {
  const soon = await credentials(t, { expiresAt: new Date(NOW + 3 * DAY).toISOString() });
  const status = await createT3McpClient({ endpoint: 'https://t3.example.com/mcp', tokenFilePath: soon, now: () => NOW }).getAuthStatus();
  assert.equal(status.expiringSoon, true);
  assert.equal(status.needsReauth, false);
  assert.equal(Math.floor(status.daysRemaining), 3);
  assert.ok(!JSON.stringify(status).includes(TOKEN));
  const dead = await credentials(t, { expiresAt: new Date(NOW - DAY).toISOString() });
  assert.equal((await createT3McpClient({ endpoint: 'https://t3.example.com/mcp', tokenFilePath: dead, now: () => NOW }).getAuthStatus()).needsReauth, true);
});

test('a 401 surfaces as an auth error and marks reauthorization', async (t) => {
  const { endpoint } = await server(t, ({ res }) => res.writeHead(401).end('invalid_mcp_credential'));
  const file = await credentials(t, { endpoint });
  const client = createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW });
  await assert.rejects(client.listThreads(), (error) => error.code === 'T3_UNAUTHORIZED' && !error.message.includes(TOKEN));
  assert.equal((await client.getAuthStatus()).needsReauth, true);
});

test('every request is bounded by a timeout, including a stalled SSE stream', async (t) => {
  const { endpoint } = await server(t, ({ res }) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': ping\n\n'); });
  const file = await credentials(t, { endpoint });
  const client = createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW, requestTimeoutMs: 150 });
  await assert.rejects(client.listThreads(), /timed out/);
});

test('an unreachable remote environment fails only its own call', async (t) => {
  const { endpoint } = await server(t, ({ res, message }) => {
    if (message.params?.arguments?.environmentId === 'offline') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: 'unreachable' }] } }));
      return;
    }
    mcpHandler({ t3_thread_list: { threads: [rawThread], nextCursor: null } })({ res, message });
  });
  const file = await credentials(t, { endpoint });
  const client = createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW });
  await assert.rejects(client.listThreads({ environmentId: 'offline' }), /unreachable/);
  assert.equal((await client.listThreads()).length, 1);
});

test('oauth setup registers a public PKCE client and never prints tokens', async (t) => {
  const dir = await tempDir(t);
  const tokenFilePath = path.join(dir, 'nested', 'oauth.json');
  const endpoint = 'https://t3.example.com/mcp';
  const output = [];
  const seen = {};
  const json = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, options = {}) => {
    const target = new URL(url);
    if (target.pathname === '/.well-known/oauth-authorization-server') {
      return json({ registration_endpoint: new URL('/reg', endpoint).href, authorization_endpoint: new URL('/authorize', endpoint).href, token_endpoint: new URL('/token', endpoint).href });
    }
    if (target.pathname === '/reg') { seen.register = JSON.parse(options.body); return json({ client_id: 'client-9' }); }
    seen.token = new URLSearchParams(options.body);
    return json({ access_token: TOKEN, expires_in: 2592000 });
  };
  const authorize = async (authorizationUrl) => {
    const url = new URL(authorizationUrl);
    seen.authorize = url.searchParams;
    const redirect = new URL(url.searchParams.get('redirect_uri'));
    redirect.searchParams.set('code', 'code-1');
    redirect.searchParams.set('state', url.searchParams.get('state'));
    await fetch(redirect);
  };
  await runOAuthSetup({ endpoint, tokenFilePath, fetchImpl, print: (line) => { output.push(line); if (line.includes('/authorize')) authorize(line.trim()); }, now: () => NOW, timeoutMs: 5000 });
  assert.equal(seen.register.token_endpoint_auth_method, 'none');
  assert.equal(seen.authorize.get('code_challenge_method'), 'S256');
  assert.equal(seen.token.get('code'), 'code-1');
  assert.ok(seen.token.get('code_verifier').length >= 43);
  const saved = JSON.parse(await readFile(tokenFilePath, 'utf8'));
  assert.equal(saved.accessToken, TOKEN);
  assert.equal(saved.refreshToken, null);
  assert.equal(saved.expiresAt, new Date(NOW + 2592000 * 1000).toISOString());
  assert.ok(!output.join('\n').includes(TOKEN));
});

test('oauth setup refuses metadata that points at another origin', async (t) => {
  const tokenFilePath = path.join(await tempDir(t), 'oauth.json');
  const fetchImpl = async () => new Response(JSON.stringify({ registration_endpoint: 'https://other.example.net/reg', authorization_endpoint: 'https://other.example.net/a', token_endpoint: 'https://other.example.net/t' }));
  await assert.rejects(runOAuthSetup({ endpoint: 'https://t3.example.com/mcp', tokenFilePath, fetchImpl, print: () => {} }), /origin/);
});

test('exposes both stored tokens for redaction', async (t) => {
  const file = await credentials(t, { refreshToken: 'opaque-refresh-secret-value' });
  const client = createT3McpClient({ endpoint: 'https://t3.example.com/mcp', tokenFilePath: file, now: () => NOW });
  await client.getAuthStatus();
  assert.deepEqual(client.getTokensForRedaction(), [TOKEN, 'opaque-refresh-secret-value']);
  const without = createT3McpClient({ endpoint: 'https://t3.example.com/mcp', tokenFilePath: await credentials(t), now: () => NOW });
  await without.getAuthStatus();
  assert.deepEqual(without.getTokensForRedaction(), [TOKEN]);
});

test('thread reads ask for the newest items, which T3 otherwise returns from the start for external clients', async (t) => {
  const { endpoint, requests } = await server(t, mcpHandler({ t3_thread_read: { thread: rawThread, recentRuns: [], items: [] } }));
  const file = await credentials(t, { endpoint });
  await createT3McpClient({ endpoint, tokenFilePath: file, now: () => NOW }).readThread({ threadId: 't1' });
  assert.equal(requests.at(-1).message.params.arguments.beforePosition, 2147483647);
});
