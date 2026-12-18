// Collects gate state for a thread: GitHub check runs, commit statuses and optional local gate files.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const REPO = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;
const SHA = /^[0-9a-f]{7,40}$/i;
const DEFAULT_BRANCHES = new Set(['main', 'master']);
const PASSING_CONCLUSIONS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const MAX_LOCAL_BYTES = 64 * 1024;
const UNITS = { s: 1000, m: 60 * 1000, min: 60 * 1000, h: 60 * 60 * 1000 };

export function isValidRepo(repo) {
  return typeof repo === 'string' && REPO.test(repo) && !repo.includes('..');
}

export function localGateDir(gatesRootDir, repo) {
  return path.join(gatesRootDir, repo.replace('/', '-'));
}

export async function readLocalJson(file, readLocalFile = (target) => readFile(target, 'utf8')) {
  let raw;
  try {
    raw = await readLocalFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (raw.length > MAX_LOCAL_BYTES) return { truncated: true };
  try {
    return JSON.parse(raw);
  } catch {
    return { unreadable: true };
  }
}

function repoFromUrl(url) {
  const match = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\/pull\/\d+)?\/?\s*$/.exec(url ?? '');
  const repo = match ? `${match[1]}/${match[2]}` : null;
  return isValidRepo(repo) ? repo : null;
}

const ms = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Number.NaN;
};
const finiteOrNull = (value) => (Number.isFinite(value) ? value : null);
// A context without a usable timestamp is left out instead of turning the whole result into NaN.
const extreme = (pick, values) => {
  const finite = values.filter(Number.isFinite);
  return finite.length > 0 ? pick(...finite) : Number.NaN;
};

function toEntry(node) {
  if (node.__typename === 'StatusContext') {
    const state = { SUCCESS: 'success', FAILURE: 'failure', ERROR: 'error' }[node.state] ?? 'pending';
    const time = ms(node.createdAt) || ms(node.startedAt);
    return { name: node.context, kind: 'status', state, startedAt: time, completedAt: state === 'pending' ? Number.NaN : time };
  }
  const done = node.status === 'COMPLETED';
  const state = !done ? 'pending' : PASSING_CONCLUSIONS.has(node.conclusion) ? 'success' : 'failure';
  return { name: node.name, kind: 'check', state, startedAt: ms(node.startedAt), completedAt: done ? ms(node.completedAt) : Number.NaN };
}

export function aggregateRollup(rollup, { requiredContexts = [], aggregateContext = '', includeCheckRuns = true } = {}) {
  const named = new Set([...requiredContexts, aggregateContext].filter(Boolean));
  const latestStatuses = new Map();
  const checkRuns = [];
  for (const entry of (rollup ?? []).map(toEntry)) {
    const selected = named.has(entry.name) || (entry.kind === 'check' ? includeCheckRuns : named.size === 0);
    if (!selected) continue;
    if (entry.kind === 'status') {
      if (!(latestStatuses.get(entry.name)?.startedAt > entry.startedAt)) latestStatuses.set(entry.name, entry);
    } else {
      // Each CheckRun in statusCheckRollup is an independent check; same-named checks from different workflows or apps must not shadow each other.
      checkRuns.push(entry);
    }
  }
  const entries = [...latestStatuses.values(), ...checkRuns];
  const contexts = entries.map(({ name, state }) => ({ name, state }));
  const result = (aggregateState, completedAt = Number.NaN, pendingSince = Number.NaN) => ({
    aggregateState, contexts, completedAtMs: finiteOrNull(completedAt), pendingSinceMs: finiteOrNull(pendingSince),
  });
  if (entries.length === 0) return result('none');

  const aggregate = aggregateContext ? entries.find((entry) => entry.name === aggregateContext) : undefined;
  const failed = entries.filter((entry) => entry !== aggregate && (entry.state === 'failure' || entry.state === 'error'));
  if (failed.length > 0) return result('failure', extreme(Math.min, failed.map((entry) => entry.completedAt)));
  if (aggregate && aggregate.state !== 'pending') return result(aggregate.state, aggregate.completedAt);

  const pending = entries.filter((entry) => entry.state === 'pending');
  const missing = [...named].some((name) => !entries.some((entry) => entry.name === name));
  if (pending.length > 0) return result('pending', Number.NaN, extreme(Math.min, pending.map((entry) => entry.startedAt)));
  const newest = extreme(Math.max, entries.map((entry) => entry.completedAt));
  // A required context that was never posted is still outstanding.
  return missing ? result('pending', Number.NaN, newest) : result('success', newest);
}

function resolveGithubChecks(githubChecks, baseRefName) {
  const base = githubChecks ?? {};
  const override = base.nonDefaultBranch;
  if (!override || typeof override !== 'object' || Array.isArray(override)) return base;
  if (typeof baseRefName !== 'string' || !baseRefName || DEFAULT_BRANCHES.has(baseRefName)) return base;
  return {
    requiredContexts: override.requiredContexts ?? base.requiredContexts,
    aggregateContext: override.aggregateContext ?? base.aggregateContext,
    includeCheckRuns: override.includeCheckRuns ?? base.includeCheckRuns,
  };
}

function explicitTimeout(statuses, names) {
  for (const status of statuses) {
    if (status.state !== 'pending' || !names.has(status.context)) continue;
    const match = /timeout[=:\s]+(\d+)\s*(min|s|m|h)\b/i.exec(status.description ?? '');
    if (match) return Number(match[1]) * UNITS[match[2].toLowerCase()];
  }
  return null;
}

export function createGateCollector({
  execFileImpl = promisify(execFile),
  readLocalFile,
  gatesRootDir = '',
  projectRepos = {},
  githubChecks = {},
  ghTimeoutMs = 15000,
  signal,
} = {}) {
  const views = new Map();

  async function run(command, args) {
    const { stdout } = await execFileImpl(command, args, { timeout: ghTimeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, signal });
    return stdout;
  }
  const gh = async (args) => JSON.parse(await run('gh', args));

  async function resolveRepo(thread, isRemoteHost) {
    for (const pr of thread.pullRequests ?? []) {
      const repo = repoFromUrl(pr.url) ?? (isValidRepo(pr.repository) ? pr.repository : null);
      if (repo) return repo;
    }
    if (isValidRepo(projectRepos[thread.projectId])) return projectRepos[thread.projectId];
    if (isRemoteHost || !thread.worktreePath) return null;
    return repoFromUrl((await run('git', ['-C', thread.worktreePath, 'remote', 'get-url', 'origin']).catch(() => '')).trim());
  }

  function viewPullRequest(repo, number) {
    const key = `${repo.toLowerCase()}#${number}`;
    if (!views.has(key)) {
      views.set(key, (async () => {
        const view = await gh(['pr', 'view', String(number), '--repo', repo, '--json', 'number,state,baseRefName,headRefOid,url,statusCheckRollup']);
        if (view.state !== 'OPEN') return null;
        const baseRefName = typeof view.baseRefName === 'string' && view.baseRefName ? view.baseRefName : null;
        const checks = resolveGithubChecks(githubChecks, baseRefName);
        let summary = aggregateRollup(view.statusCheckRollup, checks);
        const canonical = repoFromUrl(view.url) ?? repo;
        let explicitTimeoutMs = null;
        // Package gates publish commit statuses independently of required checks.
        // Read their publication times on the exact head, even for an empty rollup.
        const statusOnly = checks.includeCheckRuns === false && !checks.aggregateContext &&
          checks.requiredContexts?.length > 0 && baseRefName && !DEFAULT_BRANCHES.has(baseRefName);
        if ((summary.aggregateState === 'pending' || statusOnly) && SHA.test(view.headRefOid)) {
          const names = new Set(summary.contexts.map((context) => context.name));
          // A failure here propagates: without the timeout a healthy pending gate could look expired.
          const endpoint = `repos/${repo}/commits/${view.headRefOid}/statuses`;
          const statuses = [];
          for (let page = 1; ; page++) {
            const batch = await gh(['api', `${endpoint}?per_page=100&page=${page}`]);
            if (!Array.isArray(batch)) throw new Error('Invalid commit status page');
            statuses.push(...batch);
            if (batch.length < 100) break;
          }
          // Statuses are newest first; only the latest one per context counts.
          const latest = [...new Map(statuses.reverse().map((status) => [status.context, status])).values()];
          if (statusOnly && latest.length) {
            const published = latest.filter(s => checks.requiredContexts.includes(s.context));
            if (published.length) {
              summary = aggregateRollup(published.map(s => ({
                __typename: 'StatusContext', context: s.context, state: String(s.state).toUpperCase(),
                createdAt: s.created_at,
              })), checks);
              for (const s of published) names.add(s.context);
            }
          }
          if (summary.aggregateState === 'pending') explicitTimeoutMs = explicitTimeout(latest, names);
        }
        return { repo: canonical, prNumber: view.number, baseRefName, sha: view.headRefOid, state: view.state, ...summary, explicitTimeoutMs };
      })());
    }
    return views.get(key);
  }

  async function localStatus(prs, isRemoteHost) {
    if (isRemoteHost) return { available: false, reason: 'unavailable_on_remote_host' };
    if (!gatesRootDir) return { available: false, reason: 'not_configured' };
    const status = { available: true, shaMatched: false, queueLockActive: false, queueLockMatchesSha: false, queueLockStartedAtMs: null, gatesJson: null };
    for (const pr of prs) {
      const dir = localGateDir(gatesRootDir, pr.repo);
      const gates = SHA.test(pr.sha) ? await readLocalJson(path.join(dir, `${pr.sha}.gates.json`), readLocalFile) : null;
      if (gates) {
        status.shaMatched = true;
        status.gatesJson ??= gates;
      }
      const lock = await readLocalJson(path.join(dir, 'queue.lock'), readLocalFile);
      if (lock) {
        status.queueLockActive = true;
        if (lock.sha === pr.sha) {
          status.queueLockMatchesSha = true;
          status.queueLockStartedAtMs = finiteOrNull(ms(lock.startedAt));
        }
      }
    }
    return status;
  }

  async function collectForThread({ thread, children = [], isRemoteHost = false }) {
    const errors = [];
    const found = new Map();
    const lookedUp = new Set();

    async function add(repo, number, threadId) {
      const pr = await viewPullRequest(repo, number);
      if (!pr) return;
      const key = `${pr.repo.toLowerCase()}#${pr.prNumber}`;
      if (!found.has(key)) found.set(key, { ...pr, threadIds: [] });
      if (!found.get(key).threadIds.includes(threadId)) found.get(key).threadIds.push(threadId);
    }
    const attempt = async (label, work) => {
      try {
        await work();
      } catch (error) {
        errors.push(`gh ${label} failed: ${error.killed ? 'timeout' : String(error.message).split('\n')[0].slice(0, 200)}`);
      }
    };

    for (const candidate of [thread, ...children]) {
      // The detail response can omit linked PRs. A native GitHub watcher still
      // identifies its PR, including for coordinators on the default branch.
      for (const task of candidate.pendingBackgroundTasks ?? []) {
        const watch = /^pull-request-watch:github\.com\/([^#]+)#([1-9]\d{0,8})$/.exec(task.taskId);
        if (!watch || !isValidRepo(watch[1])) continue;
        const [, repo, number] = watch;
        if (candidate.pullRequests?.some(pr => pr.number === Number(number) &&
          (repoFromUrl(pr.url) ?? pr.repository)?.toLowerCase() === repo.toLowerCase())) continue;
        await attempt(`pr view ${repo}#${number}`, () => add(repo, Number(number), candidate.threadId));
      }
      for (const pr of candidate.pullRequests ?? []) {
        const repo = repoFromUrl(pr.url) ?? (isValidRepo(pr.repository) ? pr.repository : null);
        if (!repo || !Number.isInteger(pr.number) || ['merged', 'closed'].includes(String(pr.state).toLowerCase())) continue;
        await attempt(`pr view ${repo}#${pr.number}`, () => add(repo, pr.number, candidate.threadId));
      }
      const { branch } = candidate;
      if (!branch || DEFAULT_BRANCHES.has(branch) || branch.startsWith('-')) continue;
      const repo = await resolveRepo(candidate, isRemoteHost);
      if (!repo || lookedUp.has(`${repo} ${branch}`)) continue;
      lookedUp.add(`${repo} ${branch}`);
      await attempt(`pr list ${repo}`, async () => {
        for (const { number } of await gh(['pr', 'list', '--repo', repo, '--head', branch, '--state', 'open', '--json', 'number'])) {
          await add(repo, number, candidate.threadId);
        }
      });
    }

    const prs = [...found.values()];
    let localGateStatus;
    try {
      localGateStatus = await localStatus(prs, isRemoteHost);
    } catch (error) {
      localGateStatus = { available: false, reason: 'read_error' };
      errors.push(`local gate files unreadable: ${error.code ?? 'error'}`);
    }
    return { prs, localGateStatus, errors };
  }

  return { collectForThread };
}
