import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const defaultWrites = /\b(?:\w*Transaction|transaction|(?:start|commit|abort|end)Session|(?:find(?:One|ById)And(?:Update|Delete|Replace|Remove)|update|insert|delete|replace|bulkWrite|upsert|create|save|remove|drop|migrat|reap)\w*|(?:unique|createIndex|dropIndex)|\w*(?:[Ee]xpir|[Dd]eadline|[Tt][Tt][Ll]|[Rr]etry|[Bb]ackoff|[Tt]imestamp)\w*|Date|setTimeout|now|INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP)\b/;
const escapeRegex = (value) => value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');

function git(args, allowed = [0]) {
  const result = spawnSync('git', ['--literal-pathspecs', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (!allowed.includes(result.status)) {
    throw new Error(result.stderr.trim() || 'git command failed');
  }
  return result.stdout;
}

function names(values = []) {
  return values.map((value) => typeof value === 'string' ? value : value?.name);
}

function validateDomain(domain, ids) {
  if (typeof domain.id !== 'string' || !domain.id || ids.has(domain.id)) {
    throw new Error('Each domain needs a unique nonempty id');
  }
  ids.add(domain.id);
  if (typeof domain.rule !== 'string' || !domain.rule ||
      !['permanent', 'one-off'].includes(domain.mode) ||
      !Array.isArray(domain.paths) || !domain.paths.length) {
    throw new Error('Domain needs a rule, mode and seed paths: ' + domain.id);
  }
  const paths = domain.paths.map((seed) => typeof seed === 'string' ? seed : seed?.path);
  const fields = names(domain.fields);
  const mentions = domain.mentionFiles ?? [];
  const patterns = domain.writePatterns ?? [];
  for (const values of [paths, fields, mentions, patterns, names(domain.collections), names(domain.indexes)]) {
    if (!Array.isArray(values) || values.some((value) => typeof value !== 'string' || !value || /[\r\n\0]/.test(value))) {
      throw new Error('Invalid list in domain: ' + domain.id);
    }
  }
  if ([...paths, ...mentions].some((path) =>
    path.includes('\\') || path.startsWith('/') || /(^|\/)\.\.?($|\/)/.test(path))) {
    throw new Error('Paths must be relative to the repository root: ' + domain.id);
  }
  return { paths, fields, mentions, patterns: [defaultWrites, ...patterns.map((pattern) => new RegExp(pattern))] };
}

function fileList(output) {
  return output.split('\0').filter(Boolean);
}

function scan(revision, fields, inventoryPath) {
  if (!fields.length) return [];
  const output = git(['grep', '-I', '-l', '-z', '-F', '-w', ...fields.flatMap((field) => ['-e', field]), revision, '--'], [0, 1]);
  return fileList(output).map((entry) => entry.slice(revision.length + 1)).filter((path) => path !== inventoryPath).sort();
}

function codeLines(contents, path) {
  const shell = /\.(?:py|sh|ps1|ya?ml|toml|rb)$/i.test(path);
  const sql = /\.sql$/i.test(path);
  let inBlock = false;
  return contents.split('\n').map((line) => {
    let retained = '';
    let quote;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      const pair = line.slice(i, i + 2);
      if (inBlock) {
        if (pair === '*/') {
          inBlock = false;
          i++;
        }
      } else if (quote) {
        retained += char;
        if (char === '\\' && i + 1 < line.length) retained += line[++i];
        else if (char === quote) quote = undefined;
      } else if ((!shell && pair === '//') || (shell && char === '#') || (sql && pair === '--')) {
        break;
      } else if (!shell && pair === '/*') {
        inBlock = true;
        i++;
      } else {
        if (char === '"' || char === "'" || char.charCodeAt(0) === 96) quote = char;
        retained += char;
      }
    }
    return retained;
  });
}

function changedLines(base, head, path) {
  const patch = git(['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--output-indicator-new=+', '--output-indicator-old=-', '-U0', base, head, '--', path]);
  const contents = {};
  const lines = [];
  let before;
  let after;
  for (const patchLine of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(patchLine);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      continue;
    }
    const sign = patchLine[0];
    if (before === undefined || (sign !== '-' && sign !== '+')) continue;
    const side = sign === '-' ? 'before' : 'after';
    const line = sign === '-' ? before++ : after++;
    contents[side] ??= codeLines(git(['show', (sign === '-' ? base : head) + ':' + path]), path);
    lines.push({ location: path + ':' + line, side, code: contents[side][line - 1] });
  }
  return lines;
}

function classify(domain, current, baseline, previous, touched, readChanges) {
  const membership = new Set([...current, ...baseline, ...previous]);
  const added = current.filter((path) => !baseline.includes(path));
  const removed = baseline.filter((path) => !current.includes(path));
  const files = touched.filter((file) => membership.has(file) ||
    domain.paths.some((seed) => file === seed || file.startsWith(seed.replace(/\/$/, '') + '/')));
  const criteria = [...domain.patterns, ...domain.fields.map((field) =>
    new RegExp('(?<![\\p{L}\\p{N}_])' + escapeRegex(field) + '(?![\\p{L}\\p{N}_])', 'u'))];
  const triggers = files.flatMap(readChanges)
    .filter((change) => change.code.trim() && criteria.some((pattern) => pattern.test(change.code)))
    .map(({ location, side }) => ({ location, side }));
  const mentions = { added, removed };
  if (triggers.length) return { outcome: 'agent', triggers, mentions };
  const reason = files.length || added.length || removed.length ? 'no-write-lines' : 'no-domain-files';
  return { outcome: 'skip', reason, mentions };
}

function main([file, range, ...flags]) {
  const match = /^([^.\s][^\s]*?)\.\.([^.\s][^\s]*)$/.exec(range ?? '');
  if (!file || !match || flags.some((flag) => !['--json', '--record', '--historical'].includes(flag)) ||
      new Set(flags).size !== flags.length ||
      (flags.includes('--record') && flags.length > 1)) {
    throw new Error('Usage: node formal-filter.mjs <boundaries.json> <base>..<head> [--json] [--historical] | [--record]');
  }
  const [, from, to] = match;
  const resolveCommit = (revision) => git(['rev-parse', '--verify', '--end-of-options', revision + '^{commit}']).trim();
  const base = resolveCommit(from);
  const head = resolveCommit(to);
  const boundaries = JSON.parse(readFileSync(file, 'utf8'));
  const inventoryPath = relative(process.cwd(), resolve(file)).split(sep).join('/');
  if (!Array.isArray(boundaries?.domains) || !boundaries.domains.length) {
    throw new Error('Boundaries must define a nonempty domains array');
  }
  const ids = new Set();
  const domains = boundaries.domains.map((domain) => ({
    id: domain.id,
    ...validateDomain(domain, ids),
  }));
  const record = flags.includes('--record');
  if (record) {
    boundaries.domains.forEach((domain, index) => {
      domain.mentionFiles = scan(head, domains[index].fields, inventoryPath);
    });
    writeFileSync(file, JSON.stringify(boundaries, null, 2) + '\n');
    return;
  }

  const touched = fileList(git(['diff', '--no-renames', '--name-only', '-z', base, head, '--']));
  const cache = new Map();
  const readChanges = (path) => {
    if (!cache.has(path)) cache.set(path, changedLines(base, head, path));
    return cache.get(path);
  };
  const historical = flags.includes('--historical');
  const results = domains.map((domain) => {
    const previous = scan(base, domain.fields, inventoryPath);
    return {
      domain: domain.id,
      ...classify(domain, scan(head, domain.fields, inventoryPath), historical ? previous : domain.mentions,
        previous, touched, readChanges),
    };
  });
  if (flags.includes('--json')) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  for (const result of results) {
    console.log(result.domain + ': ' + result.outcome + (result.reason ? ' (' + result.reason + ')' : ''));
    for (const { location, side } of result.triggers ?? []) console.log('  ' + side + ' ' + location);
    for (const path of result.mentions.added) console.log('  mention added ' + path);
    for (const path of result.mentions.removed) console.log('  mention removed ' + path);
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
