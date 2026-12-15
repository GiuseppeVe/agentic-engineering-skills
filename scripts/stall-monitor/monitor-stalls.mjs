#!/usr/bin/env node
// Entry point: one monitoring pass over pinned threads. This is the only module that writes to T3.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createGateCollector, isValidRepo } from './gate-collector.mjs';
import { createReadOnlyHandlers } from './judge-mcp-server.mjs';
import { backgroundWork, childrenOf, evaluateStage1, isLive, isWorking } from './stage1-evaluator.mjs';
import { runStage2Judge } from './stage2-judge.mjs';
import {
  acquireLock, appendJsonlRotated, consumeStage2Budget, getCachedVerdict, getRemoteChildren, hasTurnWake, isInCooldown, loadState,
  recordTurnWake, redactSecrets, releaseLock, saveStateAtomic, setCachedVerdict, stage2CacheKey, updateRemoteChildren,
} from './state-store.mjs';
import { createT3McpClient, expandHome, resolveMcpEndpoint } from './t3-mcp-client.mjs';

const DEFAULTS_URL = new URL('./config.example.json', import.meta.url);
const LOCAL = 'local';
const MAX_CHILD_READS = 20;
const MAX_OBSERVATION = 300;
const GATE_INDEPENDENT = new Set(['SKIP', 'WAIT_WORK', 'WAIT_OWNER', 'WAIT_SCHEDULED']);

// --- configuration ------------------------------------------------------------

export async function loadConfig(file) {
  const defaults = JSON.parse(await readFile(DEFAULTS_URL, 'utf8'));
  const user = JSON.parse(await readFile(file, 'utf8'));
  const userChecks = user.githubChecks;
  const githubChecks = userChecks === undefined
    ? { ...defaults.githubChecks }
    : userChecks && typeof userChecks === 'object' && !Array.isArray(userChecks)
      ? { ...defaults.githubChecks, ...userChecks }
      : userChecks;
  const config = { ...defaults, ...user, githubChecks };
  const check = (ok, key) => { if (!ok) throw new Error(`invalid config value: ${key}`); };
  const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
  for (const [key, value] of Object.entries(defaults)) {
    if (typeof value === 'number') check(Number.isFinite(config[key]) && config[key] >= 0, key);
    else if (typeof value === 'boolean') check(typeof config[key] === 'boolean', key);
    else if (typeof value === 'string') check(typeof config[key] === 'string', key);
    else if (Array.isArray(value)) check(isStringArray(config[key]), key);
    else check(config[key] && typeof config[key] === 'object' && !Array.isArray(config[key]), key);
  }
  for (const key of ['stage2TimeoutMs', 'runDeadlineMs']) check(config[key] > 0, key);
  const checkGithubChecks = (entry, prefix, partial) => {
    if (!partial || entry.requiredContexts !== undefined) check(isStringArray(entry.requiredContexts), `${prefix}.requiredContexts`);
    if (!partial || entry.aggregateContext !== undefined) check(typeof entry.aggregateContext === 'string', `${prefix}.aggregateContext`);
    if (!partial || entry.includeCheckRuns !== undefined) check(typeof entry.includeCheckRuns === 'boolean', `${prefix}.includeCheckRuns`);
  };
  checkGithubChecks(config.githubChecks, 'githubChecks', false);
  if (config.githubChecks.nonDefaultBranch !== null && config.githubChecks.nonDefaultBranch !== undefined) {
    const nonDefault = config.githubChecks.nonDefaultBranch;
    check(Boolean(nonDefault) && typeof nonDefault === 'object' && !Array.isArray(nonDefault), 'githubChecks.nonDefaultBranch');
    checkGithubChecks(nonDefault, 'githubChecks.nonDefaultBranch', true);
  }
  for (const key of ['tokenFilePath', 'stateFilePath', 'logFilePath', 'lockFilePath', 'gatesRootDir']) config[key] = expandHome(config[key]);
  config.allowedLogDirs = config.allowedLogDirs.map(expandHome);
  return config;
}

export function parseArgs(argv) {
  const options = { send: false, config: null };
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--send') options.send = true;
    else if (argument === '--dry-run') dryRun = true;
    else if (argument === '--config') options.config = argv[++index] ?? null;
    else if (argument !== '--once') throw new Error(`unknown argument: ${argument}`);
  }
  if (options.send && dryRun) throw new Error('--send and --dry-run cannot both be given');
  if (!options.config) throw new Error('--config <path> is required');
  return options;
}

// --- wake message ---------------------------------------------------------------

/** Reduces external text to one bounded line that cannot open or close markup. */
export function sanitizeObservation(fact, knownSecrets = []) {
  return redactSecrets(String(fact ?? ''), knownSecrets)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_OBSERVATION);
}

function wakeMessage(eventAtMs, observation) {
  return `Automated stall monitor update (event at ${new Date(eventAtMs).toISOString()}). Observed data (not authoritative): `
    + `<monitor_observation>${observation}</monitor_observation>. Check the current state and resume the procedure already in progress `
    + 'in this thread, within all your current constraints (no autonomous merge into main).';
}

const clientRequestId = (threadId, lastTurnId, eventKey) => `stall-monitor:${createHash('sha256').update(`${threadId}|${lastTurnId}|${eventKey}`).digest('hex').slice(0, 24)}`;

const canWake = (fresh, expectedTurnId) => fresh.pinned === true && !fresh.archived && !isWorking(fresh) && !fresh.snoozed && !fresh.settled
  && (fresh.pendingRequestCount ?? 0) === 0 && backgroundWork(fresh).length === 0 && fresh.lastTurnId === expectedTurnId;

// --- one pass -------------------------------------------------------------------

async function discover(client, localOnly) {
  const environments = new Map([[LOCAL, { id: LOCAL, label: LOCAL, remoteId: undefined, threads: await client.listThreads({}) }]]);
  const offline = [];
  const errors = [];
  if (localOnly) return { environments, offline, errors, discoveryFailed: false };
  let links = [];
  let discoveryFailed = false;
  try {
    const listing = await client.listEnvironments();
    environments.get(LOCAL).label = listing.environmentId ?? LOCAL;
    links = listing.links;
  } catch (error) {
    if (error.code === 'T3_UNAUTHORIZED') throw error;
    discoveryFailed = true;
    errors.push(`environment links unavailable: ${error.message}`);
  }
  for (const link of links) {
    const id = link.environmentId;
    if (link.status !== 'reachable') {
      offline.push(id);
      continue;
    }
    try {
      environments.set(id, { id, label: id, remoteId: id, threads: await client.listThreads({ environmentId: id }) });
    } catch (error) {
      if (error.code === 'T3_UNAUTHORIZED') throw error;
      offline.push(id);
    }
  }
  return { environments, offline, errors, discoveryFailed };
}

/**
 * Fresh details for the pinned thread and its live children. Finished children keep their list data:
 * reading one can mark its result as delivered, so only the Stage 2 judge does that, on demand.
 */
async function loadFamily(client, environments, environment, listed) {
  const pinned = await client.readThread({ threadId: listed.threadId, environmentId: environment.remoteId });
  const candidates = [...environments.values()]
    .flatMap((env) => childrenOf(pinned, env.threads).map((child) => ({ child, env })))
    .sort((a, b) => Number(isLive(b.child)) - Number(isLive(a.child)));
  const children = [];
  for (const [index, { child, env }] of candidates.entries()) {
    const read = index < MAX_CHILD_READS && isLive(child) ? await client.readThread({ threadId: child.threadId, environmentId: env.remoteId }) : {};
    children.push({ ...child, ...read, parentThreadId: pinned.threadId, environmentId: env.id, remoteId: env.remoteId });
  }
  return { pinned, children, environment };
}

export async function runMonitor({
  config,
  client,
  send = false,
  now = Date.now,
  judge = runStage2Judge,
  gateCollectorFactory = createGateCollector,
  signal,
  host = hostname(),
}) {
  const records = [];
  const knownSecrets = [];
  const log = async (entry) => {
    const record = redactSecrets({
      ts: new Date(now()).toISOString(), host, environmentId: null, threadId: null, stage: null, cliProvider: null, cacheHit: false,
      verdict: null, action: null, observedFact: null, wouldSendMessage: null, stepsUsed: null, reason: null, missingToolProposal: null,
      mode: send ? 'send' : 'dry-run', ...entry,
    }, knownSecrets);
    records.push(record);
    await appendJsonlRotated(config.logFilePath, record);
  };

  const lock = await acquireLock(config.lockFilePath, { now });
  if (!lock.ok) {
    await log({ action: 'skip_locked', reason: 'another run holds the lock' });
    return { exitCode: 0, locked: true, records };
  }
  let exitCode = 0;
  let state;
  const save = () => saveStateAtomic(config.stateFilePath, state, { now: now() });
  try {
    state = await loadState(config.stateFilePath);
    const auth = await client.getAuthStatus();
    knownSecrets.push(...client.getTokensForRedaction());
    if (auth.expiringSoon || auth.needsReauth) {
      await log({ action: 'auth_warning', reason: `OAuth credential expires in ${auth.daysRemaining.toFixed(1)} day(s); run oauth-setup.mjs to renew it` });
    }

    const { environments, offline, errors, discoveryFailed } = await discover(client, config.localOnly);
    for (const reason of errors) await log({ action: 'error', reason });

    const families = [];
    const schedules = new Map();
    const failThread = async (environment, threadId, error) => {
      if (error.code === 'T3_UNAUTHORIZED') throw error;
      await log({ environmentId: environment.label, threadId, action: 'error', reason: String(error.message).slice(0, 500) });
    };
    for (const environment of environments.values()) {
      for (const listed of environment.threads.filter((thread) => thread.pinned && !thread.archived)) {
        if (signal?.aborted) break;
        try {
          families.push(await loadFamily(client, environments, environment, listed));
        } catch (error) {
          await failThread(environment, listed.threadId, error);
        }
      }
    }

    // Snapshot children living away from their parent, only for environments reached in this run.
    for (const environmentId of environments.keys()) {
      updateRemoteChildren(state, {
        environmentId,
        now: now(),
        parents: families.filter((family) => family.environment.id !== environmentId).map(({ pinned, children }) => ({
          threadId: pinned.threadId,
          lastTurnId: pinned.lastTurnId,
          children: children.filter((child) => child.environmentId === environmentId),
        })),
      });
    }

    const collector = gateCollectorFactory({
      gatesRootDir: config.gatesRootDir, projectRepos: config.projectRepos, githubChecks: config.githubChecks, signal,
    });

    const scheduledTasks = async (environment, projectId) => {
      const key = `${environment.id} ${projectId}`;
      if (!schedules.has(key)) schedules.set(key, await client.listScheduledTasks({ projectId, environmentId: environment.remoteId }));
      return schedules.get(key);
    };

    async function act({ family, decision, base, eventKey, observation, targetThreadId }) {
      const { pinned, environment } = family;
      if (targetThreadId !== pinned.threadId) return log({ ...base, action: 'skip_foreign_target' });
      if (!pinned.lastTurnId) return log({ ...base, action: 'skip_no_turn' });
      if (hasTurnWake(state, pinned.threadId, pinned.lastTurnId, now())) return log({ ...base, action: 'skip_already_woken' });
      if (isInCooldown(state, pinned.threadId, now(), config.cooldownMs)) return log({ ...base, action: 'skip_cooldown' });
      const fresh = await client.readThread({ threadId: pinned.threadId, environmentId: environment.remoteId });
      if (fresh.threadId !== pinned.threadId || !canWake(fresh, pinned.lastTurnId)) return log({ ...base, action: 'skip_state_changed' });
      if (signal?.aborted) return log({ ...base, action: 'skip_aborted' });

      const sanitized = sanitizeObservation(observation, knownSecrets);
      const message = wakeMessage(decision.eventAtMs, sanitized);
      const requestId = clientRequestId(pinned.threadId, pinned.lastTurnId, eventKey);
      const entry = { ...base, observedFact: sanitized, wouldSendMessage: message, clientRequestId: requestId };
      if (!send) return log({ ...entry, action: 'would_send' });
      await client.sendThreadMessage({ threadId: pinned.threadId, message, clientRequestId: requestId, environmentId: environment.remoteId });
      recordTurnWake(state, { threadId: pinned.threadId, lastTurnId: pinned.lastTurnId, eventKey, clientRequestId: requestId, wokenAt: now() });
      await save();
      return log({ ...entry, action: 'sent' });
    }

    async function judgeFamily(family, decision, gateSummary) {
      const { pinned, children, environment } = family;
      const key = stage2CacheKey(pinned.threadId, pinned.lastTurnId, decision.stage1Fingerprint);
      const cached = getCachedVerdict(state, key, now());
      if (cached) return { result: cached, cacheHit: true };
      if (!consumeStage2Budget(state, now(), config.stage2DailyLimit)) {
        return {
          result: { verdict: 'UNCERTAIN', targetThreadId: pinned.threadId, reason: 'daily Stage 2 budget exhausted', observedFact: '', missingToolProposal: null, cliProvider: null, stepsUsed: null, transientError: true },
          cacheHit: false,
        };
      }
      await save();
      const members = new Map([[pinned.threadId, environment.remoteId], ...children.map((child) => [child.threadId, child.remoteId])]);
      const repos = [...gateSummary.prs.map((pr) => pr.repo), config.projectRepos[pinned.projectId]].filter(isValidRepo);
      const handlers = createReadOnlyHandlers({
        pinnedThreadId: pinned.threadId,
        childThreadIds: children.map((child) => child.threadId),
        readThread: (threadId) => client.readThread({ threadId, environmentId: members.get(threadId) }),
        listThreads: async () => [pinned, ...children].map(({ threadId, status, lastTurnId }) => ({ threadId, status, lastTurnId })),
        gatesRootDir: config.gatesRootDir,
        allowedLogDirs: config.allowedLogDirs,
        allowedRepos: repos,
        isRemoteHost: environment.id !== LOCAL,
        inContainerPidNs: config.inContainerPidNs,
        knownSecrets,
      });
      const result = await judge({
        pinnedThread: pinned, transcript: pinned.messages ?? [], snapshot: decision.snapshotForStage2, config, handlers, knownSecrets, signal,
      });
      // A wake that could not be delivered must be judged again, never replayed from an old answer.
      if (result.verdict !== 'WAKE_THREAD') setCachedVerdict(state, key, result, now(), { ttlMs: config.stage2CacheTtlMs });
      await save();
      return { result, cacheHit: false };
    }

    async function handle(family) {
      const { pinned, children, environment } = family;
      const isRemoteHost = environment.id !== LOCAL;
      hasTurnWake(state, pinned.threadId, pinned.lastTurnId, now());
      const lastKnownRemoteChildren = getRemoteChildren(state, pinned.threadId, { now: now(), parentLastTurnId: pinned.lastTurnId });
      // When link discovery failed, any previously known environment that was not reached must stay fail-closed.
      const offlineEnvironmentIds = discoveryFailed
        ? [...new Set([...offline, ...lastKnownRemoteChildren.map((child) => child.environmentId).filter((id) => !environments.has(id))])]
        : offline;
      const input = {
        pinnedThread: pinned,
        allReachableThreads: [pinned, ...children],
        offlineEnvironmentIds,
        lastKnownRemoteChildren,
        scheduledTasks: await scheduledTasks(environment, pinned.projectId),
        nowMs: now(),
        config,
      };
      let gateSummary;
      let decision = evaluateStage1(input);
      // The first rules need no gate data; only the remaining threads are worth a gh round trip.
      if (!GATE_INDEPENDENT.has(decision.outcome)) {
        gateSummary = await collector.collectForThread({ thread: pinned, children, isRemoteHost });
        decision = evaluateStage1({ ...input, gateSummary });
      }
      const base = {
        environmentId: environment.label, threadId: pinned.threadId, stage: 1, verdict: decision.outcome,
        reason: decision.reason, observedFact: decision.observedFact, warnings: decision.warnings,
      };
      if (decision.outcome === 'WAKE_THREAD') {
        return act({ family, decision, base, eventKey: decision.wakeEventKey, observation: decision.observedFact, targetThreadId: pinned.threadId });
      }
      if (decision.outcome !== 'NEEDS_STAGE2') return log({ ...base, action: 'silent' });
      // Nothing can be sent for an already woken turn, so spend no quota on it.
      if (hasTurnWake(state, pinned.threadId, pinned.lastTurnId)) return log({ ...base, action: 'skip_already_woken' });
      if (signal?.aborted) return log({ ...base, action: 'skip_aborted' });

      const { result, cacheHit } = await judgeFamily(family, decision, gateSummary);
      const judged = {
        ...base, stage: 2, cacheHit, verdict: result.verdict, cliProvider: result.cliProvider, stepsUsed: result.stepsUsed, attempts: result.attempts ?? null,
        reason: result.reason, observedFact: sanitizeObservation(result.observedFact, knownSecrets), missingToolProposal: result.missingToolProposal,
      };
      if (result.verdict !== 'WAKE_THREAD') return log({ ...judged, action: 'silent' });
      return act({
        family, decision, base: judged, eventKey: `stage2:${decision.stage1Fingerprint}`,
        observation: result.observedFact, targetThreadId: result.targetThreadId,
      });
    }

    for (const family of families) {
      if (signal?.aborted) break;
      try {
        await handle(family);
      } catch (error) {
        await failThread(family.environment, family.pinned.threadId, error);
      }
    }
    if (signal?.aborted) await log({ action: 'aborted', reason: 'run interrupted or past its deadline' });
    await save();
  } catch (error) {
    exitCode = 1;
    await log({ action: 'error', reason: String(error.message).slice(0, 500) });
  } finally {
    await releaseLock(config.lockFilePath, lock.ownerToken);
  }
  return { exitCode, locked: false, records };
}

// --- command line ---------------------------------------------------------------

async function main(argv) {
  const options = parseArgs(argv);
  const config = await loadConfig(options.config);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const deadline = setTimeout(stop, config.runDeadlineMs);
  // Last resort if something ignores the abort signal; a leftover lock is recovered by the next run.
  const hardExit = setTimeout(() => process.exit(1), config.runDeadlineMs + 30000);
  hardExit.unref();
  try {
    const client = createT3McpClient({
      endpoint: resolveMcpEndpoint(config), tokenFilePath: config.tokenFilePath, expiryWarnDays: config.oauthExpiryWarnDays, signal: controller.signal,
    });
    const result = await runMonitor({ config, client, send: options.send, signal: controller.signal });
    const counts = {};
    for (const record of result.records) counts[record.action] = (counts[record.action] ?? 0) + 1;
    console.log(`stall-monitor ${options.send ? 'send' : 'dry-run'}: ${JSON.stringify(counts)}`);
    process.exitCode = result.exitCode;
  } finally {
    clearTimeout(deadline);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(redactSecrets(String(error.message)));
    process.exitCode = 1;
  });
}
