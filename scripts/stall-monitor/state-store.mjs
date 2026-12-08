// Persistent state, single-instance lock, JSONL log rotation and secret redaction.
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, open, readFile, readlink, rename, rm, stat } from 'node:fs/promises';
import { hostname as osHostname } from 'node:os';
import path from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_LOCK_MS = 30 * 60 * 1000;
const UNREADABLE_LOCK_MS = 60 * 1000;
const WAKE_RETENTION_MS = 7 * DAY_MS;
const REMOTE_CHILD_TTL_MS = DAY_MS;

// --- lock -------------------------------------------------------------------

export async function currentPidNsId() {
  try {
    return await readlink('/proc/self/ns/pid');
  } catch {
    return `${process.platform}:${osHostname()}`;
  }
}

function processAlive(pid, kill) {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return error.code === 'EPERM';
  }
}

async function readLock(lockPath) {
  try {
    const [raw, info] = await Promise.all([readFile(lockPath, 'utf8'), stat(lockPath)]);
    try {
      return { data: JSON.parse(raw), mtimeMs: info.mtimeMs };
    } catch {
      return { data: null, mtimeMs: info.mtimeMs };
    }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function createExclusive(file, content) {
  let handle;
  try {
    handle = await open(file, 'wx', 0o600);
  } catch (error) {
    // Windows reports EPERM while a just-removed file is still pending deletion.
    if (error.code === 'EEXIST' || (process.platform === 'win32' && error.code === 'EPERM')) return false;
    throw error;
  }
  try {
    await handle.writeFile(content);
  } finally {
    await handle.close();
  }
  return true;
}

export async function acquireLock(lockPath, options = {}) {
  const {
    pid = process.pid,
    hostname = osHostname(),
    now = Date.now,
    staleMaxAgeMs = STALE_LOCK_MS,
    kill = process.kill.bind(process),
    beforeStaleRemoval,
  } = options;
  const pidNsId = options.pidNsId ?? await currentPidNsId();
  const isAlive = options.isAlive ?? ((candidate) => processAlive(candidate, kill));
  const ownerToken = randomUUID();
  const content = JSON.stringify({ pid, pidNsId, hostname, ownerToken, startedAt: new Date(now()).toISOString() });
  await mkdir(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  if (await createExclusive(lockPath, content)) return { ok: true, ownerToken };

  const isStale = (lock) => {
    if (!lock.data) return Date.now() - lock.mtimeMs > UNREADABLE_LOCK_MS;
    const age = now() - Date.parse(lock.data.startedAt);
    if (Number.isFinite(age) && age > staleMaxAgeMs) return true;
    // A PID is only meaningful inside the namespace that created it.
    if (lock.data.pidNsId !== pidNsId || lock.data.hostname !== hostname) return false;
    return !isAlive(lock.data.pid);
  };
  const seen = await readLock(lockPath);
  if (seen && !isStale(seen)) return { ok: false, holder: seen.data };

  // Only one recoverer at a time may unlink, so the re-read below cannot race another recoverer.
  const mutex = `${lockPath}.recover`;
  if (!(await createExclusive(mutex, ownerToken))) {
    const info = await stat(mutex).catch(() => null);
    if (info && Date.now() - info.mtimeMs > UNREADABLE_LOCK_MS) await rm(mutex, { force: true });
    return { ok: false, holder: seen?.data };
  }
  try {
    await beforeStaleRemoval?.();
    const again = await readLock(lockPath);
    if (again) {
      if (again.data?.ownerToken !== seen?.data?.ownerToken) return { ok: false, holder: again.data };
      await rm(lockPath, { force: true });
    }
    return (await createExclusive(lockPath, content)) ? { ok: true, ownerToken } : { ok: false };
  } finally {
    await rm(mutex, { force: true });
  }
}

export async function releaseLock(lockPath, ownerToken) {
  const lock = await readLock(lockPath);
  if (lock?.data?.ownerToken === ownerToken) await rm(lockPath, { force: true });
}

// --- state ------------------------------------------------------------------

export function emptyState() {
  return { version: 1, turnWakes: {}, threadLastWakeAt: {}, stage2Cache: {}, stage2Budget: { day: '', count: 0 }, remoteChildrenByParent: {} };
}

export async function loadState(file) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState();
    throw error;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.version === 1) return { ...emptyState(), ...parsed };
  } catch {
    // fall through to quarantine
  }
  await rename(file, `${file}.corrupt`);
  return emptyState();
}

export function pruneState(state, { now = Date.now() } = {}) {
  for (const [threadId, wake] of Object.entries(state.turnWakes)) {
    if (now - (wake.seenAt ?? wake.wokenAt) > WAKE_RETENTION_MS) delete state.turnWakes[threadId];
  }
  for (const [threadId, wokenAt] of Object.entries(state.threadLastWakeAt)) {
    if (now - wokenAt > WAKE_RETENTION_MS) delete state.threadLastWakeAt[threadId];
  }
  for (const [key, entry] of Object.entries(state.stage2Cache)) {
    if (now >= entry.expiresAt) delete state.stage2Cache[key];
  }
  for (const [parentId, environments] of Object.entries(state.remoteChildrenByParent)) {
    for (const [environmentId, entry] of Object.entries(environments)) {
      if (now - entry.seenAt > REMOTE_CHILD_TTL_MS) delete environments[environmentId];
    }
    if (Object.keys(environments).length === 0) delete state.remoteChildrenByParent[parentId];
  }
  return state;
}

export async function saveStateAtomic(file, state, { now = Date.now() } = {}) {
  pruneState(state, { now });
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

/** True when this exact turn was already woken. Passing `now` marks the turn as still observed. */
export function hasTurnWake(state, threadId, lastTurnId, now) {
  const wake = state.turnWakes[threadId];
  if (!wake || wake.lastTurnId !== lastTurnId) return false;
  if (now !== undefined) wake.seenAt = now;
  return true;
}

export function recordTurnWake(state, { threadId, lastTurnId, eventKey, clientRequestId, wokenAt }) {
  state.turnWakes[threadId] = { lastTurnId, eventKey, clientRequestId, wokenAt, seenAt: wokenAt };
  state.threadLastWakeAt[threadId] = wokenAt;
}

export function isInCooldown(state, threadId, now, cooldownMs) {
  const last = state.threadLastWakeAt[threadId];
  return last !== undefined && now - last < cooldownMs;
}

export function stage2CacheKey(threadId, lastTurnId, fingerprint) {
  return createHash('sha256').update(JSON.stringify([threadId, lastTurnId, fingerprint])).digest('hex');
}

export function getCachedVerdict(state, key, now) {
  const entry = state.stage2Cache[key];
  return entry && now < entry.expiresAt ? entry.result : null;
}

export function setCachedVerdict(state, key, result, now, { ttlMs, transientBackoffMs = 0 }) {
  const ttl = result.transientError ? transientBackoffMs : ttlMs;
  if (ttl > 0) state.stage2Cache[key] = { result, expiresAt: now + ttl };
}

export function consumeStage2Budget(state, now, dailyLimit) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (state.stage2Budget.day !== day) state.stage2Budget = { day, count: 0 };
  if (state.stage2Budget.count >= dailyLimit) return false;
  state.stage2Budget.count += 1;
  return true;
}

/** Replaces everything known about `environmentId` for the given parents (called only when it was reached). */
export function updateRemoteChildren(state, { environmentId, parents, now }) {
  for (const { threadId, lastTurnId, children } of parents) {
    const environments = state.remoteChildrenByParent[threadId] ?? {};
    delete environments[environmentId];
    if (children.length > 0) {
      environments[environmentId] = {
        seenAt: now,
        parentLastTurnId: lastTurnId,
        children: children.map(({ threadId: id, status, pendingRequestCount, pendingBackgroundTasks }) => ({
          threadId: id,
          status,
          pendingRequestCount: pendingRequestCount ?? 0,
          // Task ids tell a watcher-only wait apart from real work.
          pendingBackgroundTasks: (pendingBackgroundTasks ?? []).map(({ taskId }) => ({ taskId })),
        })),
      };
    }
    if (Object.keys(environments).length > 0) state.remoteChildrenByParent[threadId] = environments;
    else delete state.remoteChildrenByParent[threadId];
  }
}

export function getRemoteChildren(state, parentThreadId, { now, parentLastTurnId }) {
  return Object.entries(state.remoteChildrenByParent[parentThreadId] ?? {})
    .filter(([, entry]) => now - entry.seenAt <= REMOTE_CHILD_TTL_MS && entry.parentLastTurnId === parentLastTurnId)
    .flatMap(([environmentId, entry]) => entry.children.map((child) => ({ ...child, environmentId })));
}

// --- redaction --------------------------------------------------------------

const MASK = '[REDACTED]';
const SECRET_KEYS = /^(?:access_?token|refresh_?token|authorization|cookie|set-cookie)$/i;
const SECRET_PATTERNS = [
  [/\b((?:set-)?cookie|authorization)(["']?\s*:\s*)[^\r\n"]+/gi, `$1$2${MASK}`],
  [/("(?:access_?token|refresh_?token)"\s*:\s*")(?:\\.|[^"\\])*(")/gi, `$1${MASK}$2`],
  [/\b((?:access|refresh)_token=)[^&\s"']+/gi, `$1${MASK}`],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${MASK}`],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, MASK],
  [/\bgh[pousr]_[A-Za-z0-9_]{10,}/g, MASK],
  [/\bgithub_pat_[A-Za-z0-9_]{10,}/g, MASK],
  [/\bsk-[A-Za-z0-9_-]{10,}/g, MASK],
  [/\d{8,10}:[A-Za-z0-9_-]{35}/g, MASK],
];

export function redactSecrets(value, knownSecrets = []) {
  if (typeof value === 'string') {
    let text = value;
    for (const secret of knownSecrets) {
      if (typeof secret === 'string' && secret.length >= 6) text = text.split(secret).join(MASK);
    }
    for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement);
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item, knownSecrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEYS.test(key) && item ? MASK : redactSecrets(item, knownSecrets),
    ]));
  }
  return value;
}

// --- log --------------------------------------------------------------------

export async function appendJsonlRotated(logPath, record, { maxBytes = 5 * 1024 * 1024, maxFiles = 3 } = {}) {
  await mkdir(path.dirname(logPath), { recursive: true, mode: 0o700 });
  const line = `${JSON.stringify(record)}\n`;
  const size = await stat(logPath).then((info) => info.size, () => 0);
  if (size > 0 && size + Buffer.byteLength(line) > maxBytes) {
    await rm(`${logPath}.${maxFiles}`, { force: true });
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      await rename(`${logPath}.${index}`, `${logPath}.${index + 1}`).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    }
    await rename(logPath, `${logPath}.1`);
  }
  const handle = await open(logPath, 'a', 0o600);
  try {
    await chmod(logPath, 0o600);
    await handle.writeFile(line);
  } finally {
    await handle.close();
  }
}
