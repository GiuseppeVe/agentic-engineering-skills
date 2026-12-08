// Minimal MCP Streamable HTTP client for the T3 Code `/mcp` server.
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const PROTOCOL_VERSION = '2025-06-18';
const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
const MAX_PAGES = 1000;
// Without a position T3 serves an external client the oldest items; this asks for the newest ones.
const NEWEST_POSITION = 2147483647;
const MAX_RESPONSE_CHARS = 8 * 1024 * 1024;
const MESSAGE_TYPES = new Set(['user_message', 'assistant_message']);

export function expandHome(file) {
  return typeof file === 'string' && /^~(?=$|[\\/])/.test(file) ? path.join(homedir(), file.slice(1)) : file;
}

export function isLoopbackHost(host) {
  const name = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  return name === 'localhost' || name === '::1' || /^127(\.\d{1,3}){3}$/.test(name);
}

export function resolveMcpEndpoint({ mcpEndpoint, mcpHost, mcpPort, mcpPath = '/mcp' } = {}) {
  const url = mcpEndpoint ? new URL(mcpEndpoint) : new URL('http://placeholder.invalid');
  if (!mcpEndpoint) {
    if (!mcpHost || !mcpPort) throw new Error('config needs mcpEndpoint, or mcpHost and mcpPort');
    url.hostname = mcpHost;
    url.port = String(mcpPort);
    url.pathname = mcpPath;
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    throw new Error('the MCP endpoint must use https unless it is a loopback address');
  }
  return url.href;
}

async function defaultFileMode(file) {
  // Windows has no POSIX mode bits; its ACLs are outside this check.
  return process.platform === 'win32' ? 0o600 : (await stat(file)).mode;
}

function toMs(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.NaN;
}

export function normalizeThread(raw) {
  return {
    threadId: raw.threadId,
    projectId: raw.projectId ?? null,
    title: raw.title ?? '',
    status: raw.status,
    pinned: raw.pinned === true,
    archived: raw.archived === true,
    settled: raw.settled === true,
    snoozed: raw.snoozed === true,
    pendingRequestCount: raw.pendingRequestCount ?? 0,
    pendingBackgroundTasks: Array.isArray(raw.pendingBackgroundTasks) ? raw.pendingBackgroundTasks : [],
    blockedOnThreadWait: raw.blockedOnThreadWait === true,
    parentThreadId: raw.parentThreadId ?? null,
    pullRequests: Array.isArray(raw.pullRequests) ? raw.pullRequests : [],
    pullRequestCount: raw.pullRequestCount ?? 0,
    branch: raw.branch ?? null,
    worktreePath: raw.worktreePath ?? null,
    lastTurnId: raw.latestRunId ?? null,
    updatedAtMs: toMs(raw.updatedAt),
  };
}

function normalizeRead(payload, messageLimit) {
  const latest = (payload.recentRuns ?? []).find((run) => run.runId === payload.thread.latestRunId) ?? payload.recentRuns?.[0];
  return {
    ...normalizeThread(payload.thread),
    lastTurnAtMs: toMs(latest?.completedAt ?? latest?.startedAt ?? latest?.requestedAt),
    messages: (payload.items ?? [])
      .filter((item) => MESSAGE_TYPES.has(item.type))
      .slice(-messageLimit)
      .map((item) => ({ role: item.type === 'user_message' ? 'user' : 'assistant', text: item.text ?? '' })),
  };
}

async function readSse(response, id) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += done ? '\n\n' : decoder.decode(value, { stream: true }).replace(/\r/g, '');
      if (buffer.length > MAX_RESPONSE_CHARS) throw new Error('MCP response is too large');
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const data = buffer.slice(0, end).split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
        buffer = buffer.slice(end + 2);
        if (!data) continue;
        const message = JSON.parse(data);
        if (message.id === id) return message;
      }
      if (done) throw new Error('MCP stream ended without a response');
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export function createT3McpClient({
  endpoint,
  tokenFilePath,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  expiryWarnDays = 5,
  requestTimeoutMs = 15000,
  checkFileMode = defaultFileMode,
  signal,
}) {
  let credentials;
  let sessionId;
  let initialized;
  let unauthorized = false;
  let nextId = 0;

  async function loadCredentials() {
    if (credentials) return credentials;
    const file = expandHome(tokenFilePath);
    if (((await checkFileMode(file)) & 0o077) !== 0) {
      throw new Error('credential file permissions are too open; run chmod 600 on it');
    }
    let parsed;
    try {
      parsed = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      // Never echo the parser message: it can quote the file content.
      throw new Error(error.code === 'ENOENT' ? 'credential file not found; run oauth-setup.mjs' : 'credential file is not valid JSON');
    }
    if (parsed.version !== 1 || parsed.subject !== 'mcp-client' || !parsed.accessToken) {
      throw new Error('credential file does not match the expected schema');
    }
    // A token must never travel to a server other than the one that issued it.
    if (parsed.endpoint && new URL(parsed.endpoint).origin !== new URL(endpoint).origin) {
      throw new Error('credential file was issued for a different endpoint origin');
    }
    credentials = parsed;
    return credentials;
  }

  async function post(body) {
    const { accessToken } = await loadCredentials();
    const timeout = AbortSignal.timeout(requestTimeoutMs);
    const headers = {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': PROTOCOL_VERSION,
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.status === 401) {
        unauthorized = true;
        await response.body?.cancel();
        throw Object.assign(new Error('MCP server rejected the credential (401); run oauth-setup.mjs again'), { code: 'T3_UNAUTHORIZED' });
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw Object.assign(new Error(`MCP request failed with HTTP ${response.status}`), { status: response.status });
      }
      sessionId = response.headers.get('mcp-session-id') ?? sessionId;
      if (body.id === undefined) {
        await response.body?.cancel();
        return undefined;
      }
      const message = response.headers.get('content-type')?.includes('text/event-stream')
        ? await readSse(response, body.id)
        : await response.json();
      if (message.error) throw new Error(`MCP error: ${message.error.message}`);
      return message.result;
    } catch (error) {
      if (timeout.aborted) throw new Error(`MCP request timed out after ${requestTimeoutMs} ms`);
      throw error;
    }
  }

  const rpc = (method, params) => post({ jsonrpc: '2.0', id: (nextId += 1), method, params });

  function initialize() {
    initialized ??= (async () => {
      await rpc('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'stall-monitor', version: '1' } });
      await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    })().catch((error) => { initialized = undefined; throw error; });
    return initialized;
  }

  async function callTool(name, args) {
    await initialize();
    const params = { name, arguments: Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined && value !== null)) };
    let result;
    try {
      result = await rpc('tools/call', params);
    } catch (error) {
      if (error.status !== 404 || !sessionId) throw error;
      // The server forgot the MCP session; open a new one once.
      sessionId = undefined;
      initialized = undefined;
      await initialize();
      result = await rpc('tools/call', params);
    }
    const text = result?.content?.find((part) => part.type === 'text')?.text;
    if (result?.isError) throw new Error(`${name} failed: ${String(text).slice(0, 200)}`);
    return result?.structuredContent ?? JSON.parse(text);
  }

  return {
    async listEnvironments() {
      const payload = await callTool('t3_environment_links', {});
      return { environmentId: payload.environmentId, links: payload.links ?? [] };
    },
    async listThreads({ environmentId } = {}) {
      // Keyed by id: a thread created while paging shifts the pages and repeats entries.
      const threads = new Map();
      let cursor;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const payload = await callTool('t3_thread_list', { environmentId, allProjects: true, includeSubagents: true, limit: PAGE_SIZE, cursor });
        for (const raw of payload.threads ?? []) threads.set(raw.threadId, normalizeThread(raw));
        cursor = payload.nextCursor;
        if (cursor === null || cursor === undefined) return [...threads.values()];
      }
      throw new Error('thread list exceeded the page limit');
    },
    async readThread({ threadId, environmentId, messageLimit = 3 }) {
      const payload = await callTool('t3_thread_read', { threadId, environmentId, beforePosition: NEWEST_POSITION, limit: 20, maxCharsPerItem: 2000, runLimit: 5 });
      return normalizeRead(payload, messageLimit);
    },
    async listScheduledTasks({ projectId, environmentId } = {}) {
      return (await callTool('list_scheduled_tasks', { projectId, environmentId })).tasks ?? [];
    },
    async sendThreadMessage({ threadId, message, clientRequestId, environmentId }) {
      return callTool('t3_thread_send', { threadId, message, clientRequestId, environmentId, mode: 'queue' });
    },
    async getAuthStatus() {
      const { expiresAt } = await loadCredentials();
      const remaining = (Date.parse(expiresAt) - now()) / DAY_MS;
      const daysRemaining = Number.isFinite(remaining) ? remaining : 0;
      const needsReauth = unauthorized || daysRemaining <= 0;
      return { ok: !needsReauth, expiresAt, daysRemaining, expiringSoon: daysRemaining <= expiryWarnDays, needsReauth };
    },
    getTokensForRedaction() {
      return [credentials?.accessToken, credentials?.refreshToken].filter(Boolean);
    },
  };
}
