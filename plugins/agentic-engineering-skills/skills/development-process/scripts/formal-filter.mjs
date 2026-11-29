import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const defaultWrites = /\b(?:\w*Transaction|transaction|(?:start|commit|abort|end)Session|(?:find(?:One|ById)And(?:Update|Delete|Replace|Remove)|update|insert|delete|replace|bulkWrite|upsert|create|save|remove|drop|migrat|reap)\w*|(?:unique|createIndex|dropIndex)|\w*(?:[Ee]xpir|[Dd]eadline|[Tt][Tt][Ll]|[Rr]etry|[Bb]ackoff|[Tt]imestamp)\w*|Date|setTimeout|now|INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP)\b/;
const mongoMutationOrPredicate = /\$(?:addToSet|all|and|bit|currentDate|elemMatch|eq|exists|expr|gt|gte|in|inc|lt|lte|max|min|mul|ne|nin|nor|not|or|pop|pull|pullAll|push|regex|rename|set|setOnInsert|size|type|unset)\b/;
const filterOrIndex = /\b(?:\w*Filter|(?:ensure|sync)\w*[Ii]ndex(?:es)?)\s*\(/;
const escapeRegex = (value) => value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');

function git(args, allowed = [0], options = {}) {
  const result = spawnSync('git', ['--literal-pathspecs', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (!allowed.includes(result.status)) {
    throw new Error(result.stderr.toString().trim() || 'git command failed');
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
  const scoped = (domain.fields ?? []).filter((field) => field?.scope === 'collection');
  const collections = names(domain.collections);
  const aliases = (domain.collections ?? []).flatMap((entry) => entry?.aliases ?? []);
  if ((domain.fields ?? []).some((field) => field?.scope !== undefined && field.scope !== 'collection') ||
      (scoped.length && !collections.length) ||
      (domain.collections ?? []).some((entry) => entry?.aliases !== undefined && !Array.isArray(entry.aliases))) {
    throw new Error('Invalid collection scope in domain: ' + domain.id);
  }
  const discovery = [...new Set([...fields.filter((name) => !scoped.some((field) => field.name === name)),
    ...collections, ...aliases, ...names(domain.indexes)])];
  const prose = domain.proseDirectories ?? [];
  const mentions = domain.mentionFiles ?? [];
  const patterns = domain.writePatterns ?? [];
  for (const values of [paths, fields, mentions, patterns, discovery, prose]) {
    if (!Array.isArray(values) || values.some((value) => typeof value !== 'string' || !value || /[\r\n\0]/.test(value))) {
      throw new Error('Invalid list in domain: ' + domain.id);
    }
  }
  if ([...paths, ...mentions, ...prose].some((path) =>
    path.includes('\\') || path.startsWith('/') || /(^|\/)\.\.?($|\/)/.test(path))) {
    throw new Error('Paths must be relative to the repository root: ' + domain.id);
  }
  return { paths, fields: [...new Set([...fields, ...discovery])], discovery, prose, mentions,
    patterns: [defaultWrites, mongoMutationOrPredicate, filterOrIndex, ...patterns.map((pattern) => new RegExp(pattern))] };
}

function fileList(output) {
  return output.split('\0').filter(Boolean);
}

function scan(revision, { discovery: fields, prose }, inventoryPath) {
  if (!fields.length) return [];
  const output = git(['grep', '-I', '-l', '-z', '-F', '-w', ...fields.flatMap((field) => ['-e', field]), revision, '--'], [0, 1]);
  return fileList(output).map((entry) => entry.slice(revision.length + 1))
    .filter((path) => path !== inventoryPath &&
      !(/\.md$/i.test(path) && prose.some((dir) => path.startsWith(dir.replace(/\/$/, '') + '/')))).sort();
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

function diffRange(base, head, paths) {
  const output = git(['diff', '--raw', '--patch', '-z', '--no-abbrev', '--no-renames',
    '--no-ext-diff', '--no-textconv', '--no-color', '--submodule=short',
    '--output-indicator-new=+', '--output-indicator-old=-', '-U0',
    '--inter-hunk-context=0', base, head, '--', ...paths]);
  if (!output) return new Map();
  // With -z, metadata and paths are NUL-separated and another NUL ends the
  // raw part. With rename detection disabled, each record has exactly one path.
  const separator = output.indexOf('\0\0');
  const entries = output.slice(0, separator).split('\0');
  const patches = output.slice(separator + 2).split(/^diff --git /m).slice(1);
  if (separator < 0 || entries.length !== patches.length * 2) {
    throw new Error('Unexpected git raw patch shape');
  }
  return new Map(patches.map((patch, index) => {
    const [oldMode, newMode, oldOid, newOid] = entries[index * 2].split(' ');
    const path = entries[index * 2 + 1];
    return [path, {
      patch,
      before: oldMode === ':160000' ? undefined : oldOid,
      after: newMode === '160000' ? undefined : newOid,
    }];
  }));
}

function changedLines(change, criteria) {
  const lines = [];
  let before;
  let after;
  for (const patchLine of change.patch.split('\n')) {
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
    const oid = change[side];
    if (oid && criteria.some((pattern) => pattern.test(patchLine.slice(1)))) {
      lines.push({ line, side, oid });
    }
  }
  return lines;
}

function readBlobs(objectIds) {
  if (!objectIds.length) return new Map();
  const output = git(['cat-file', '--batch'], [0], {
    encoding: null,
    input: objectIds.join('\n') + '\n',
  });
  let offset = 0;
  return new Map(objectIds.map((oid) => {
    const headerEnd = output.indexOf(10, offset);
    const [actual, kind, size] = output.toString('ascii', offset, headerEnd).split(' ');
    if (headerEnd < 0 || actual !== oid || kind !== 'blob' || !/^\d+$/.test(size)) {
      throw new Error('Could not read git blob ' + oid);
    }
    const start = headerEnd + 1;
    offset = start + Number(size) + 1;
    return [oid, output.toString('utf8', start, offset - 1)];
  }));
}

function prepareDomain(domain, current, baseline, previous, touched) {
  const membership = new Set([...current, ...baseline, ...previous]);
  const added = current.filter((path) => !baseline.includes(path));
  const removed = baseline.filter((path) => !current.includes(path));
  const files = touched.filter((file) => membership.has(file) ||
    domain.paths.some((seed) => file === seed || file.startsWith(seed.replace(/\/$/, '') + '/')));
  const criteria = [...domain.patterns, ...domain.fields.map((field) =>
    new RegExp('(?<![\\p{L}\\p{N}_])' + escapeRegex(field) + '(?![\\p{L}\\p{N}_])', 'u'))];
  return { id: domain.id, files, criteria, mentions: { added, removed } };
}

function* pathGroups(paths) {
  // Keep the Windows argv length below the CreateProcess limit.
  let group = [];
  let size = 0;
  for (const path of paths) {
    const length = path.length + 3;
    if (size + length > 16000 && group.length) {
      yield group;
      group = [];
      size = 0;
    }
    group.push(path);
    size += length;
  }
  if (group.length) yield group;
}

function readCandidates(base, head, domains) {
  const criteriaByPath = new Map();
  for (const domain of domains) {
    for (const path of domain.files) {
      criteriaByPath.set(path, [...criteriaByPath.get(path) ?? [], ...domain.criteria]);
    }
  }
  const candidates = [];
  for (const paths of pathGroups(criteriaByPath.keys())) {
    for (const [path, range] of diffRange(base, head, paths)) {
      candidates.push([path, changedLines(range, criteriaByPath.get(path))]);
    }
  }
  const objects = new Set(candidates.flatMap(([, lines]) => lines.map(({ oid }) => oid)));
  const blobs = readBlobs([...objects]);
  return new Map(candidates.map(([path, lines]) => {
    const code = new Map();
    return [path, lines.map(({ line, side, oid }) => {
      if (!code.has(oid)) code.set(oid, codeLines(blobs.get(oid), path));
      return { location: path + ':' + line, side, code: code.get(oid)[line - 1] };
    })];
  }));
}

function classify({ id, files, criteria, mentions }, candidates) {
  const triggers = files.flatMap((path) => candidates.get(path) ?? [])
    .filter((change) => change.code.trim() && criteria.some((pattern) => pattern.test(change.code)))
    .map(({ location, side }) => ({ location, side }));
  if (triggers.length) return { domain: id, outcome: 'agent', triggers, mentions };
  const reason = files.length || mentions.added.length || mentions.removed.length
    ? 'no-write-lines'
    : 'no-domain-files';
  return { domain: id, outcome: 'skip', reason, mentions };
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
      domain.mentionFiles = scan(head, domains[index], inventoryPath);
    });
    writeFileSync(file, JSON.stringify(boundaries, null, 2) + '\n');
    return;
  }

  const touched = fileList(git(['diff', '--no-renames', '--name-only', '-z', base, head, '--']));
  const historical = flags.includes('--historical');
  const prepared = domains.map((domain) => {
    const previous = scan(base, domain, inventoryPath);
    return prepareDomain(domain, scan(head, domain, inventoryPath),
      historical ? previous : domain.mentions, previous, touched);
  });
  const candidates = readCandidates(base, head, prepared);
  const results = prepared.map((domain) => classify(domain, candidates));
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
