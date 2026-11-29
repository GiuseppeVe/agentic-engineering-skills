import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { run } from '../plugins/agentic-engineering-skills/hooks/simplify-review.mjs';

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
  assert.equal(run(input('gh pr ready 12'), changes(qualified)), null);

  const script = fileURLToPath(new URL('../plugins/agentic-engineering-skills/hooks/simplify-review.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { cwd, input: input('git status'), encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});
