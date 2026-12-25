import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { missesFriction, run } from '../plugins/agentic-engineering-skills/hooks/simplify-review.mjs';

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
  for (const line of ['Spec: 428-b', 'Plan: 428-b\r', '- Spec: `docs/work/specs/a.mdx`', '**Spec:** 428-b', 'Summary\n\nSpec ID: 428-b\n']) {
    assert.equal(missesFriction(line), true, line);
    assert.equal(missesFriction(`${line}\n\n## Attriti\r\n\nnessun attrito\n`), false, line);
  }
  for (const body of ['Spec: none', 'Spec: none\r\n', 'Plan: `none`', '**Spec:** none (small fix)', 'Spec:\nnext line', 'No marker', '', null]) {
    assert.equal(missesFriction(body), false, String(body));
  }
});

test('ready hook emits one friction notice for a spec PR without the section', (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'friction-hook-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '--quiet'], { cwd }).status, 0);
  const input = (command) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd, tool_response: '' });
  const never = () => assert.fail('must not be read');
  const refs = [];
  const body = (text) => (root, ref) => { refs.push(ref); return text; };
  assert.match(run(input('gh pr ready 12'), never, body('Spec: 428-b')).hookSpecificOutput.additionalContext, /^\[friction\].*## Attriti/);
  assert.match(run(input('gh pr ready'), never, body('Spec: 428-b')).hookSpecificOutput.additionalContext, /^\[friction\]/);
  assert.deepEqual(refs, ['12', null]);
  assert.equal(run(input('gh pr ready 12'), never, body('Spec: 428-b\n\n## Attriti\n')), null);
  assert.equal(run(input('gh pr ready 12'), never, () => { throw new Error('gh unavailable'); }), null);
  assert.equal(run(input('gh pr ready 12 --undo'), never, body('Spec: 428-b')), null);
  assert.equal(run(JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'gh pr ready 12' } }, cwd }), never, body('Spec: 428-b')), null);
});
