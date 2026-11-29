import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL(
  '../plugins/agentic-engineering-skills/skills/development-process/scripts/formal-filter.mjs',
  import.meta.url,
));

test('formal filter classifies changed lines and records tracked field mentions', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'formal-filter-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (command, args) => spawnSync(command, args, { cwd, encoding: 'utf8' });
  const checked = (command, args) => {
    const result = run(command, args);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return result.stdout.trim();
  };
  const git = (...args) => checked('git', args);
  const write = (path, text) => writeFileSync(join(cwd, path), text);
  const commit = (message) => {
    git('add', 'src', 'unrelated');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  mkdirSync(join(cwd, 'src'));
  write('src/seed.js', '/*\n * update old\n update internal\n */\nconst key = "receiptId";\n');
  write('src/removed.js', 'const key = "receiptId";\n');
  write('unrelated', 'const key = "notreceiptId";\n');
  const base = commit('base');
  write('boundaries.json', JSON.stringify({ domains: [
    {
      id: 'launch', rule: 'One confirmation creates one job.', mode: 'permanent',
      paths: [{ path: 'src/seed.js', source: 'src/seed.js:1' }], fields: [{ name: 'receiptId' }],
      writePatterns: ['publishOnce'],
    },
    { id: 'elsewhere', rule: 'One claim.', mode: 'one-off', paths: ['other/'] },
  ] }));
  const filter = (from, to, ...flags) => checked('node', [
    script, 'boundaries.json', from + '..' + to, ...flags,
  ]);
  const json = (from, to, ...flags) => JSON.parse(filter(from, to, '--json', ...flags));
  filter(base, base, '--record');
  const inventory = () => JSON.parse(readFileSync(join(cwd, 'boundaries.json'), 'utf8'));
  assert.deepEqual(inventory().domains[0].mentionFiles, ['src/removed.js', 'src/seed.js']);

  write('src/seed.js', '/*\n * update new\n update internal again\n */\nconst key = "receiptId";\n// update\n');
  write('unrelated', 'store.update("unrelated");\n');
  const comments = commit('comments');
  assert.deepEqual(json(base, comments).map(({ outcome, reason }) => [outcome, reason]),
    [['skip', 'no-write-lines'], ['skip', 'no-domain-files']]);

  rmSync(join(cwd, 'src/removed.js'));
  write('src/add with spaces.js', 'const key = "receiptId";\n');
  write('src/seed.js', '/*\n * update new\n update internal again\n */\nconst key = "receiptId";\n// update\npublishOnce();\nstore.update({});\nstore.findByIdAndUpdate(key, {});\nstore.findByIdAndDelete(key);\nstore.dispatch({ $set: {}, $unset: {} });\nconst query = { job: { $in: values } };\nconst available = availableDomainJobFilter();\nawait ensureDreamRunIndexes();\n');
  const head = commit('writes');
  const [launch] = json(comments, head);
  assert.deepEqual(launch, {
    domain: 'launch',
    outcome: 'agent',
    triggers: [
      { location: 'src/add with spaces.js:1', side: 'after' },
      { location: 'src/removed.js:1', side: 'before' },
      { location: 'src/seed.js:7', side: 'after' },
      { location: 'src/seed.js:8', side: 'after' },
      { location: 'src/seed.js:9', side: 'after' },
      { location: 'src/seed.js:10', side: 'after' },
      { location: 'src/seed.js:11', side: 'after' },
      { location: 'src/seed.js:12', side: 'after' },
      { location: 'src/seed.js:13', side: 'after' },
      { location: 'src/seed.js:14', side: 'after' },
    ],
    mentions: { added: ['src/add with spaces.js'], removed: ['src/removed.js'] },
  });
  assert.match(filter(comments, head), /launch: agent/);
  filter(base, head, '--record');
  assert.deepEqual(inventory().domains[0].mentionFiles, ['src/add with spaces.js', 'src/seed.js']);
  assert.deepEqual(json(comments, head, '--historical')[0], launch);
  assert.equal(json(base, comments)[0].reason, 'no-write-lines');
  assert.equal(run('node', [script, 'boundaries.json', 'missing..HEAD']).status, 1);

  write('boundaries.json', JSON.stringify({ domains: [{
    id: 'jobs', rule: 'One transition per job.', mode: 'permanent', paths: ['src/seed.js'],
    fields: [{ name: 'status', scope: 'collection' }],
    collections: [{ name: 'jobs', aliases: ['PlanJob'] }], proseDirectories: ['docs'],
  }] }));
  mkdirSync(join(cwd, 'docs'));
  write('unrelated', 'other.update({ status: "done" });\n');
  write('docs/report.md', 'PlanJob.update({ status: "done" });\n');
  git('add', 'docs');
  const unrelated = commit('unrelated writes and prose');
  assert.equal(json(head, unrelated, '--historical')[0].outcome, 'skip');
  write('src/external.js', 'const orders = PlanJob;\norders.update({ status: "done" });\n');
  write('src/migrate.js', 'db.collection("jobs").updateMany({}, { $set: { status: 1 } });\n');
  const writers = commit('external writers');
  assert.deepEqual(json(unrelated, writers, '--historical')[0].mentions.added,
    ['src/external.js', 'src/migrate.js']);
  assert.equal(json(unrelated, writers, '--historical')[0].outcome, 'agent');
  assert.equal(json(writers, unrelated, '--historical')[0].outcome, 'agent');

  git('config', 'diff.interHunkContext', '2');
  write('src/seed.js', 'console.log("old");\nconst stable = true;\nstore.update({ status: "old" });\n');
  const before = commit('separated hunks base');
  write('src/seed.js', 'console.log("new");\nconst stable = true;\nstore.update({ status: "new" });\n');
  const after = commit('separated hunks change');
  assert.deepEqual(json(before, after, '--historical')[0].triggers, [
    { location: 'src/seed.js:3', side: 'before' },
    { location: 'src/seed.js:3', side: 'after' },
  ]);
});
