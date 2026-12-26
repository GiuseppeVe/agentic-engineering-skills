#!/usr/bin/env node
// PostToolUse hook, one notice per PR phase: a large draft PR gets the simplify notice, a spec PR
// marked ready without its `## Attriti` section gets the friction notice. Never blocks.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findGitRoot, pullRequestEvent } from './pr-gates.mjs';

const SOURCE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|kts|cs|fs|swift|vue|svelte|astro|php|c|cc|cpp|h|hpp|html|css|scss|sass|less|sql|sh)$/i;
const NON_PRODUCT = /(?:^|\/)(?:\.[^/]+|docs?|tests?|__tests__|__mocks__|fixtures?|testdata|samples?|examples?|scripts|agentic|vendor|node_modules|dist|build|coverage)(?:\/|$)|(?:^|\/)(?:test_[^/]+|[^/]+[._-](?:test|spec|config))\.[^/]+$|^tools\/check_documentation/iu;

function isProduct(file) {
  return SOURCE.test(file) && !NON_PRODUCT.test(file);
}

function summarize(stats) {
  const fields = stats.split('\0');
  let productFiles = 0;
  let lines = 0;
  for (let i = 0; i < fields.length - 1; i++) {
    const entry = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i]);
    if (!entry) return null;
    const [, added, deleted, file] = entry;
    const paths = file ? [file] : [fields[++i], fields[++i]];
    if (paths.some(name => !name)) return null;
    if (paths.some(isProduct)) productFiles++;
    lines += (Number(added) || 0) + (Number(deleted) || 0);
  }
  return { productFiles, lines };
}

function readDiff(root, ref) {
  const options = { cwd: root, encoding: 'utf8', timeout: 7000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  const { baseRefOid, headRefOid } = JSON.parse(execFileSync('gh', ['pr', 'view', ref, '--json', 'baseRefOid,headRefOid'], options));
  const sha = /^[a-f0-9]{40}$/i;
  if (![baseRefOid, headRefOid].every(value => typeof value === 'string' && sha.test(value))) return null;
  const head = execFileSync('git', ['rev-parse', 'HEAD'], options).trim();
  if (head !== headRefOid) return null;
  return execFileSync('git', ['diff', '--no-ext-diff', '--no-textconv', '--find-renames', '--numstat', '-z', `${baseRefOid}...${headRefOid}`, '--'], options);
}

// The PR may live in the repository named by `-R`, not in the one of the working directory.
export function bodyArgs(ref, toolInput) {
  const repo = /\s(?:-R|--repo)[\s="'\\]*([\w./:-]+)/.exec(JSON.stringify(toolInput))?.[1];
  return ['pr', 'view', ...(ref ? [ref] : []), ...(repo ? ['--repo', repo] : []), '--json', 'body'];
}

function readBody(root, args) {
  return JSON.parse(execFileSync('gh', args, { cwd: root, encoding: 'utf8', timeout: 7000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })).body;
}

// A PR names its spec in a `Spec:` line; `Plan:` is the line of specs launched before plans were retired.
// An ID or a path holds a digit, a dash or a slash: `none` and prose after the colon do not count.
export function missesFriction(body) {
  return typeof body === 'string' && /^[ \t>*_-]*(?:Spec|Plan)(?: ID)?\**:[ \t*_`"']*(?!n\/a\b)(?=\S*[-/\d])[^\s*_`"'-]/im.test(body) && !/^## Attriti\b/m.test(body);
}

const notice = (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } });

export function run(text, diff = readDiff, body = readBody) {
  try {
    const input = JSON.parse(text);
    const event = pullRequestEvent(input);
    // Hosts with camelCase `toolCall` payloads reject `hookSpecificOutput`.
    if (!event || !input.tool_input) return null;
    const root = findGitRoot(event.cwd);
    if (!root) return null;
    if (event.action !== 'draft') {
      return missesFriction(body(root, bodyArgs(event.ref, input.tool_input)))
        ? notice('[friction] This spec PR is ready but its description has no `## Attriti` section. Add the delivery block from the spec-implement programme messages: one to three incidents, or `nessun attrito`. Edit the description only; do not push for this.')
        : null;
    }
    if (!event.ref) return null;
    const stats = diff(root, event.ref);
    if (typeof stats !== 'string' || !stats.endsWith('\0')) return null;
    const counts = summarize(stats);
    if (!counts || counts.productFiles < 2 || counts.lines < 150) return null;
    return notice(`[simplify-review] The draft PR diff touches ${counts.productFiles} product files and ${counts.lines} lines (additions plus deletions). Run simplify after the draft fast checks and before independent review.`);
  } catch {
    return null;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = run(readFileSync(0, 'utf8'));
  if (result) process.stdout.write(JSON.stringify(result));
}
