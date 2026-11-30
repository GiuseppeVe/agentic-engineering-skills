import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const hooks = fileURLToPath(new URL('../plugins/agentic-engineering-skills/hooks/git/', import.meta.url));

test('Git calls the plugin hooks and gives the repository driver the push arguments and refs', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'git-hooks-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'repo with spaces');
  const remote = join(root, 'remote.git');
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '--quiet', '-b', 'main');
  git('init', '--quiet', '--bare', remote);
  git('config', 'user.name', 'Hook Test');
  git('config', 'user.email', 'hooks@example.test');
  git('config', 'core.hooksPath', hooks);
  const commit = () => spawnSync('git', ['commit', '--quiet', '--allow-empty', '-m', 'test'], { cwd, encoding: 'utf8' });
  const unbound = commit();
  assert.equal(unbound.status, 1, unbound.stderr);
  assert.match(unbound.stderr, /agentic\.gitHookDriver/);

  const driver = 'local driver.sh';
  writeFileSync(join(cwd, driver), '#!/bin/sh\nprintf "%s\\n" "$@" > "$1.args"\nif [ "$1" = pre-push ]; then cat > push.refs; fi\n');
  execFileSync(process.execPath, [join(hooks, 'configure.mjs'), driver], { cwd });
  const configured = git('config', '--local', '--get', 'agentic.gitHookDriver');
  assert.equal(configured.trim(), driver);
  git('add', '--', driver);
  assert.equal(commit().status, 0);
  assert.equal(readFileSync(join(cwd, 'pre-commit.args'), 'utf8'), 'pre-commit\n');

  git('remote', 'add', 'fixture', remote);
  git('push', '--quiet', 'fixture', 'main');
  assert.match(readFileSync(join(cwd, 'pre-push.args'), 'utf8'), /^pre-push\nfixture\n/);
  assert.match(readFileSync(join(cwd, 'push.refs'), 'utf8'), /^refs\/heads\/main [a-f\d]+ refs\/heads\/main 0+\n$/);
  const linked = join(root, 'linked worktree');
  git('worktree', 'add', '--quiet', '-b', 'linked', linked);
  execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', 'linked'], { cwd: linked });
  assert.equal(readFileSync(join(linked, 'pre-commit.args'), 'utf8'), 'pre-commit\n');
});
