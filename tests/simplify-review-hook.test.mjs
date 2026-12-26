import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { pullRequestEvent } from '../plugins/agentic-engineering-skills/hooks/pr-gates.mjs';
import { bodyArgs, missesFriction, run } from '../plugins/agentic-engineering-skills/hooks/simplify-review.mjs';

test('draft hook emits context only when both thresholds are reached', (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'simplify-hook-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '--quiet'], { cwd }).status, 0);
  const input = (command) => JSON.stringify({
    tool_name: 'Bash', tool_input: { command }, cwd,
    tool_response: 'https://github.com/acme/widgets/pull/12',
  });
  const draft = input('gh pr create --draft');
  const changes = (stats) => () => stats;
  assert.equal(run(draft, changes('120\t30\tsrc/app.ts\0')), null);
  assert.equal(run(draft, changes(['100\t20\tsrc/app.ts', '29\t0\tsrc/model.ts', ''].join('\0'))), null);
  assert.equal(run(draft, changes(['120\t30\tsrc/app.ts', '1\t0\tsrc/app.test.ts', ''].join('\0'))), null);
  assert.equal(run(draft, changes(null)), null);
  const qualified = ['100\t20\tsrc/app.ts', '20\t10\t', 'src/old.ts', 'src/new.ts', ''].join('\0');
  assert.match(run(draft, changes(qualified)).hookSpecificOutput.additionalContext, /2 product files.*150 lines/);
  const mixed = ['1\t0\tsrc/app.ts', '1\t0\tsrc/model.ts', '148\t0\tdocs/guide.md', ''].join('\0');
  assert.match(run(draft, changes(mixed)).hookSpecificOutput.additionalContext, /150 lines/);
  assert.equal(run(input('gh pr ready 12'), changes(qualified), () => 'Spec: none'), null);

  const script = fileURLToPath(new URL('../plugins/agentic-engineering-skills/hooks/simplify-review.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { cwd, input: input('git status'), encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});

test('missesFriction reads the spec line and the Attriti section of a PR description', () => {
  for (const line of ['Spec: 428-b', 'Plan: 428-b\r', '- Spec: `docs/work/specs/a.mdx`', '**Spec:** ir-app', 'Spec: none-x', 'Summary\n\nSpec ID: 580\n']) {
    assert.equal(missesFriction(line), true, line);
    assert.equal(missesFriction(`${line}\n\n## Attriti\r\n\nnessun attrito\n`), false, line);
  }
  const without = [
    'Spec: none', 'Spec: none\r\n', 'Plan: `none`', 'Plan: none (note 12)', 'Spec: _none_', 'Spec: "none"', 'Spec: n/a', 'Spec: _n/a_', 'Spec: -',
    '- **Spec**: amendment on top', 'Spec:\nnext-line', 'No marker', '', null,
  ];
  for (const body of without) assert.equal(missesFriction(body), false, String(body));
});

test('the description is read from the repository the gh command names', () => {
  const args = (command) => bodyArgs(pullRequestEvent({ tool_name: 'Bash', tool_input: { command }, cwd: process.cwd(), tool_response: '' }));
  const here = ['pr', 'view', '12', '--json', 'body'];
  const other = ['pr', 'view', '12', '--repo', 'acme/other', '--json', 'body'];
  for (const command of ['gh pr ready 12', 'gh pr view 9 --repo acme/a && gh pr ready 12', 'grep -R foo src && gh pr ready 12']) assert.deepEqual(args(command), here, command);
  for (const command of [
    'gh pr ready 12 -R acme/other', 'gh pr ready 12 -Racme/other', 'gh pr ready 12 --repo=acme/other', 'gh pr ready 12 --repo "acme/other"',
    'gh -R acme/other pr ready 12', 'gh pr ready 12 \\\n-R acme/other', 'GH_REPO=acme/other gh pr ready 12', 'gh pr view 9 -R acme/a; gh pr ready 12 -R acme/other',
  ]) assert.deepEqual(args(command), other, command);
  assert.deepEqual(args('gh pr ready'), ['pr', 'view', '--json', 'body']);
});

test('ready hook emits one friction notice for a spec PR without the section', (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'friction-hook-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '--quiet'], { cwd }).status, 0);
  const reads = [];
  const diff = () => { reads.push('diff'); return ''; };
  const body = (text) => (root, args) => { reads.push(args[2]); return text; };
  const event = (command, tool_response = '') => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd, tool_response });
  const context = (input, text) => run(input, diff, body(text))?.hookSpecificOutput.additionalContext ?? null;
  const url = 'https://github.com/acme/widgets/pull/12';

  assert.match(context(event('gh pr ready 12'), 'Spec: 428-b'), /^\[friction\].*## Attriti/);
  assert.match(context(event('gh pr ready'), 'Spec: 428-b'), /^\[friction\]/);
  assert.match(context(event('gh pr create --title x --body y', url), 'Spec: 428-b'), /^\[friction\]/);
  assert.equal(context(event('gh pr ready 12'), 'Spec: 428-b\n\n## Attriti\n'), null);
  assert.deepEqual(reads, ['12', '--json', url, '12']);

  reads.length = 0;
  assert.equal(context(event('gh pr ready 12 --undo'), 'Spec: 428-b'), null);
  assert.equal(context(JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'gh pr ready 12' } }, cwd }), 'Spec: 428-b'), null);
  assert.deepEqual(reads, []);
  assert.equal(run(event('gh pr ready 12'), diff, () => { throw new Error('gh unavailable'); }), null);
});
