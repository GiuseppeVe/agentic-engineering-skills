import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyGhCommand, findPullRequestCommand, launchGates, pullRequestEvent, splitCommands, startDetached } from '../plugins/agentic-engineering-skills/hooks/pr-gates.mjs';

// A thread that runs this suite can have its own completion callback. The fake runs must not call it.
delete process.env.AGENTIC_PR_GATES_ON_COMPLETE;
delete process.env.AGENTIC_PR_GATES_CALLBACK_OWNED;

const hook = fileURLToPath(new URL('../plugins/agentic-engineering-skills/hooks/pr-gates.mjs', import.meta.url));
const pullUrl = 'https://github.com/acme/widgets/pull/12';
const action = (command, options) => findPullRequestCommand(command, options)?.action ?? null;

test('a non-draft gh pr create is detected', () => {
  for (const command of [
    'gh pr create',
    'gh pr create --fill',
    'gh pr new --fill',
    'gh pr create --title "Add gates" --body "Body"',
    "gh pr create -t 'Add gates' -b 'Body' -B main",
    'gh pr create --draft=false --fill',
    'gh -R acme/widgets pr create --fill',
    'gh --repo acme/widgets pr create --fill',
    'gh pr -R acme/widgets create --fill',
    'gh pr create --repo=acme/widgets --fill',
    'GH_PROMPT_DISABLED=1 gh pr create --fill',
    'gh.exe pr create --fill',
    '/usr/bin/gh pr create --fill',
    'gh pr create --fill 2>&1 | tail -n 1',
    'gh pr create --fill > out.txt',
    'gh pr create --body-file body.md --title x',
  ]) assert.equal(action(command), 'create', command);
});

test('flag values are never read as flags', () => {
  assert.equal(action('gh pr create --title "--draft" --body "-d"'), 'create');
  assert.equal(action('gh pr create -t "-d" -b "--web"'), 'create');
  assert.equal(action('gh pr create --title=--draft --fill'), 'create');
  assert.equal(action('gh pr create --title "run gh pr create --draft; then gh pr ready --undo"'), 'create');
});

test('a draft gh pr create is detected as a draft', () => {
  for (const command of [
    'gh pr create --draft',
    'gh pr create -d',
    'gh pr create --fill -d',
    'gh pr create -fd',
    'gh pr create -df',
    'gh pr create -dB main --fill',
    'gh pr create --draft=true',
    'gh pr create --title x --draft --body y',
    'gh -R acme/widgets pr create --draft',
  ]) assert.equal(action(command), 'draft', command);
  assert.equal(action('gh pr create --draft=maybe'), null);
  assert.equal(action('gh pr ready -d'), null);
});

test('web, dry-run, help and undo variants do nothing', () => {
  for (const command of [
    'gh pr create --draft --web',
    'gh pr create --web',
    'gh pr create -w',
    'gh pr create --dry-run',
    'gh pr create --help',
    'gh pr ready --undo',
    'gh pr ready 12 --undo',
    'gh pr ready --undo 12',
    'gh pr ready --help',
  ]) assert.equal(action(command), null, command);
});

test('gh pr ready is detected with its pull request reference', () => {
  assert.deepEqual(findPullRequestCommand('gh pr ready'), { action: 'ready', ref: null, directory: null });
  assert.equal(findPullRequestCommand('gh pr ready 12').ref, '12');
  assert.equal(findPullRequestCommand('gh pr ready "#12"').ref, '12');
  assert.equal(findPullRequestCommand(`gh pr ready ${pullUrl}`).ref, pullUrl);
  assert.equal(findPullRequestCommand('gh pr ready 12 -R acme/widgets').ref, '12');
  assert.equal(findPullRequestCommand('gh pr ready feature/branch').ref, null);
  assert.equal(findPullRequestCommand('gh pr ready feature/branch').action, 'ready');
});

test('chained commands are read one by one', () => {
  assert.equal(action('git push -u origin HEAD && gh pr create --fill'), 'create');
  assert.equal(action('git push; gh pr ready 12; echo done'), 'ready');
  assert.equal(action('git push\ngh pr create --fill\n'), 'create');
  assert.equal(action('gh pr create --draft --fill && gh pr ready'), 'ready');
  assert.equal(action('gh pr view 12 && gh pr checks 12'), null);
  assert.equal(action('gh pr create --draft --fill; gh pr view'), 'draft');
  // gh takes the last value of a repeated --draft.
  assert.equal(action('gh pr create --draft --draft=false --fill'), 'create');
  assert.equal(action('gh pr create -d --draft=false --fill'), 'create');
  assert.equal(action('gh pr create --draft=false --draft --fill'), 'draft');
  // An unreadable cd after a draft leaves the rest in doubt: nothing is launched.
  assert.equal(findPullRequestCommand('gh pr create --draft --fill && cd "$X" && gh pr ready'), null);
  assert.deepEqual(findPullRequestCommand('cd ../other && gh pr create --fill'), { action: 'create', ref: null, directory: '../other' });
  assert.equal(findPullRequestCommand('cd /srv/work && cd repo && gh pr ready 3').directory, '/srv/work/repo');
  assert.equal(action('cd "$WORKTREE" && gh pr create --fill'), null, 'an unknown directory means an unknown repository');
});

test('bodies with substitutions and heredocs do not hide or fake the command', () => {
  const heredocBody = [
    'gh pr create --title "Add gates" --body "$(cat <<\'EOF\'',
    '## Summary',
    "It's ready (really); see `npm test` && gh pr create --draft",
    'EOF',
    ')"',
  ].join('\n');
  assert.equal(action(heredocBody), 'create');
  assert.equal(action(`${heredocBody} --draft`), 'draft');
  const stdinBody = ['gh pr create --title x --body-file - <<EOF', 'text; gh pr ready --undo', 'EOF', 'echo done'].join('\n');
  assert.equal(action(stdinBody), 'create');
  assert.equal(action(['cat > notes.md <<EOF', 'gh pr create --fill', 'EOF'].join('\n')), null);
  assert.equal(action('gh pr create --title "$(git log -1 --format=%s)" --body "$BODY"'), 'create');
});

test('text that only mentions the command does nothing', () => {
  for (const command of [
    'echo "gh pr create"',
    "echo 'gh pr ready'",
    'echo gh pr create',
    'git commit -m "gh pr create --fill"',
    'bash -c "gh pr create --fill"',
    '# gh pr create --fill',
    'ghx pr create',
    'gh pr createx',
    'gh issue create',
    'gh pr list',
    'gh pr merge 12',
    'gh api repos/acme/widgets/pulls -f title=x',
    'if gh pr create --fill; then echo ok; fi',
    'gh pr create $FLAGS',
    'gh pr create "$@"',
    'gh pr $ACTION --fill',
    'gh --unknown x pr create',
    'gh pr create --title "unterminated',
    'gh pr create --body "$(cat <<EOF',
    '',
  ]) assert.equal(action(command), null, command);
  for (const value of [null, undefined, 12, {}, 'x'.repeat(100_001)]) assert.equal(findPullRequestCommand(value), null);
});

test('PowerShell quoting and separators are understood', () => {
  const powershell = { powershell: true };
  assert.equal(action('gh pr create --title "Add `"gates`"" --body $body', powershell), 'create');
  assert.equal(action("git push; gh pr create --title 'It''s ready' --fill", powershell), 'create');
  assert.equal(action('gh pr create --title x --body @"\nline one; gh pr create --draft\n"@', powershell), 'create');
  assert.equal(action("gh pr create --title x --body @'\ntext\n'@ --draft", powershell), 'draft');
  assert.equal(action('gh pr ready 12', powershell), 'ready');
  assert.equal(action('Write-Output "gh pr create"', powershell), null);
  assert.equal(findPullRequestCommand('Set-Location ..\\other; gh pr create --fill', powershell).directory, '..\\other');
});

test('the tokenizer keeps quoted text together and marks dynamic text', () => {
  assert.deepEqual(splitCommands('a "b c" \'d e\' f\\ g && h | i'), [['a', 'b c', 'd e', 'f g'], ['h'], ['i']]);
  assert.deepEqual(splitCommands('a 2>&1; b &'), [['a', '2>&1'], ['b']]);
  assert.equal(splitCommands('a "$(b)"')[0][1], '\0');
  assert.equal(splitCommands("a 'unterminated"), null);
  assert.equal(classifyGhCommand(['gh', 'pr', 'create']).action, 'create');
  assert.equal(classifyGhCommand(['git', 'pr', 'create']), null);
  assert.equal(classifyGhCommand('gh pr create'), null);
});

test('the hook input of both hosts is read, and failed commands are ignored', () => {
  const cwd = path.resolve('some', 'repo');
  const claude = { hook_event_name: 'PostToolUse', tool_name: 'Bash', cwd, tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: `${pullUrl}\n`, stderr: '', interrupted: false } };
  assert.deepEqual(pullRequestEvent(claude), { action: 'create', ref: pullUrl, cwd });
  assert.deepEqual(pullRequestEvent({ ...claude, tool_name: 'PowerShell' }), { action: 'create', ref: pullUrl, cwd });
  const textResponse = { ...claude, tool_response: JSON.stringify({ output: `${pullUrl}\n`, metadata: { exit_code: 0 } }) };
  assert.equal(pullRequestEvent(textResponse).ref, pullUrl);
  assert.equal(pullRequestEvent({ ...claude, tool_input: { command: ['bash', '-lc', 'gh pr ready 7'] }, tool_response: '' }).ref, '7');
  assert.equal(pullRequestEvent({ ...claude, tool_input: { command: 'gh pr ready', workdir: 'nested' }, tool_response: { stdout: '' } }).cwd, path.join(cwd, 'nested'));
  const ready = { ...claude, tool_input: { command: 'gh pr ready' }, tool_response: { stdout: '✓ Pull request acme/widgets#34 is marked as "ready for review"\n' } };
  assert.equal(pullRequestEvent(ready).ref, '34');
  assert.equal(pullRequestEvent({ ...claude, tool_response: { stdout: '', stderr: '' } }).ref, null, 'no printed text: launch without a reference');

  assert.equal(pullRequestEvent({ ...claude, tool_response: { stdout: '', stderr: 'pull request create failed: GraphQL error' } }), null);
  assert.equal(pullRequestEvent({ ...claude, tool_response: { stdout: pullUrl, exitCode: 1 } }), null);
  assert.equal(pullRequestEvent({ ...claude, tool_response: { stdout: pullUrl, interrupted: true } }), null);
  assert.equal(pullRequestEvent({ ...claude, tool_response: JSON.stringify({ output: 'failed', metadata: { exit_code: 1 } }) }), null);
  assert.equal(pullRequestEvent({ ...claude, is_error: true }), null);
  assert.equal(pullRequestEvent({ ...claude, tool_input: { command: 'gh pr create --draft' } }).action, 'draft');
  assert.equal(pullRequestEvent({ ...claude, tool_input: {} }), null);
  assert.equal(pullRequestEvent(null), null);
});

function temporaryRepository(scripts) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'pr-gates-hook-'));
  const repository = path.join(base, 'sample repo');
  const home = path.join(base, 'home');
  mkdirSync(path.join(repository, '.git'), { recursive: true });
  mkdirSync(path.join(repository, 'src', 'deep'), { recursive: true });
  mkdirSync(home);
  writeFileSync(path.join(repository, 'package.json'), JSON.stringify({ name: 'sample', private: true, scripts }));
  return { base, repository, home };
}

function runHook(input, home, extraEnv = {}) {
  const started = Date.now();
  const env = { ...process.env, HOME: home, USERPROFILE: home, ...extraEnv };
  for (const [key, value] of Object.entries(extraEnv)) {
    if (value === undefined) delete env[key];
  }
  const result = spawnSync(process.execPath, [hook], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    env,
    timeout: 20_000,
  });
  return { ...result, elapsed: Date.now() - started };
}

function remove(directory) {
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* A file still held by the detached run stays in the temporary folder. */ }
}

async function waitFor(file, milliseconds = 60_000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (existsSync(file)) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}

async function waitForText(file, pattern, milliseconds = 10_000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (existsSync(file) && pattern.test(readFileSync(file, 'utf8'))) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}

test('the hook exits 0 fast and silently without a gates:pr script', () => {
  const { base, repository, home } = temporaryRepository({ test: 'node --version' });
  try {
    const input = { tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: pullUrl } };
    const result = runHook(input, home);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    assert.ok(result.elapsed < 5_000, `hook took ${result.elapsed} ms`);
    assert.ok(!existsSync(path.join(home, '.agentic')), 'nothing may be written without a gates:pr script');
  } finally { remove(base); }
});

test('the hook exits 0 silently on input it cannot use', () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  try {
    for (const input of [
      '',
      'not json',
      '[]',
      { tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr create --draft' }, tool_response: { stdout: pullUrl } },
      { tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr ready --undo' }, tool_response: { stdout: '' } },
      { tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr view 12' }, tool_response: { stdout: pullUrl } },
      { tool_name: 'Bash', cwd: path.join(os.tmpdir(), 'pr-gates-hook-missing-folder'), tool_input: { command: 'gh pr ready' }, tool_response: { stdout: '' } },
    ]) {
      const result = runHook(input, home);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, '');
    }
    assert.ok(!existsSync(path.join(home, '.agentic')));
  } finally { remove(base); }
});

test('the hook launches gates:pr detached with the pull request and reports the log', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const marker = path.join(repository, 'marker.json');
  writeFileSync(path.join(repository, 'gate.mjs'), [
    "import { writeFileSync } from 'node:fs';",
    "console.log('gate output line');",
    "await new Promise(resolve => setTimeout(resolve, 12_000));",
    "writeFileSync('marker.json', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));",
  ].join('\n'));
  try {
    const input = { hook_event_name: 'PostToolUse', tool_name: 'Bash', cwd: path.join(repository, 'src', 'deep'), tool_input: { command: 'git push -u origin HEAD && gh pr create --fill' }, tool_response: { stdout: `${pullUrl}\n`, stderr: '' } };
    const result = runHook(input, home);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.ok(result.elapsed < 10_000, `hook took ${result.elapsed} ms`);
    assert.ok(!existsSync(marker), 'the hook must return before the gates finish');
    const output = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(output), ['hookSpecificOutput']);
    assert.equal(output.hookSpecificOutput.hookEventName, 'PostToolUse');
    const context = output.hookSpecificOutput.additionalContext;
    assert.match(context, /^\[pr-gates\] Launched `npm run gates:pr` in the background for PR https:/);
    assert.equal(context.split('\n').length, 1);

    const logs = readdirSync(path.join(home, '.agentic', 'pr-gates')).filter(name => name.endsWith('.log'));
    assert.equal(logs.length, 1);
    assert.match(logs[0], /^sample_repo-\d{8}T\d{6}Z-\d+-[a-f0-9]{8}\.log$/);
    const log = path.join(home, '.agentic', 'pr-gates', logs[0]);
    assert.ok(context.includes(log), 'the context names the log file');

    assert.ok(await waitFor(marker), 'the detached gates:pr run never wrote its marker');
    const written = JSON.parse(readFileSync(marker, 'utf8'));
    assert.deepEqual(written.args, ['--pr', pullUrl]);
    assert.equal(path.basename(written.cwd), 'sample repo');
    const state = readLatest(home, 'acme_widgets', 12);
    assert.equal(state.status, 'launched');
    assert.equal(state.logPath, log);
    assert.match(readFileSync(log, 'utf8'), new RegExp('^\\[pr-gates\\] started pid=' + state.pid + '\\r?\\n'));
    assert.match(readFileSync(log, 'utf8'), /gate output line/);
  } finally { remove(base); }
});

test('the hook launches gates:pr without --pr when the pull request is unknown', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const marker = path.join(repository, 'marker.json');
  writeFileSync(path.join(repository, 'gate.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync('marker.json', JSON.stringify(process.argv.slice(2)));\n");
  try {
    const result = runHook({ tool_name: 'PowerShell', cwd: repository, tool_input: { command: 'gh pr ready' }, tool_response: { stdout: '' } }, home);
    assert.equal(result.status, 0, result.stderr);
    assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /in the background from /);
    assert.ok(await waitFor(marker), 'the detached gates:pr run never wrote its marker');
    assert.deepEqual(JSON.parse(readFileSync(marker, 'utf8')), []);
  } finally { remove(base); }
});

test('direct create runs only the full gate when both scripts are defined', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs pr', 'gates:lint': 'node gate.mjs lint' });
  writeFileSync(path.join(repository, 'gate.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync(process.argv[2] + '.json', JSON.stringify(process.argv.slice(3)));\n");
  try {
    const result = runHook({ tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: pullUrl } }, home);
    assert.equal(result.status, 0, result.stderr);
    assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /^\[pr-gates\] Launched .npm run gates:pr. in the background for PR https:/);
    assert.ok(await waitFor(path.join(repository, 'pr.json')));
    assert.deepEqual(JSON.parse(readFileSync(path.join(repository, 'pr.json'), 'utf8')), ['--pr', pullUrl]);
    assert.ok(!existsSync(path.join(repository, 'lint.json')));
  } finally { remove(base); }
});

test('draft creation launches no gate even when both scripts are defined', () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs pr', 'gates:lint': 'node gate.mjs lint' });
  try {
    const result = runHook({ tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr create --draft --fill' }, tool_response: { stdout: pullUrl } }, home);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.ok(!existsSync(path.join(home, '.agentic', 'pr-gates')));
  } finally { remove(base); }
});

test('ready runs only the full gate when both scripts are defined', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs pr', 'gates:lint': 'node gate.mjs lint' });
  writeFileSync(path.join(repository, 'gate.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync(process.argv[2] + '.json', JSON.stringify(process.argv.slice(3)));\n");
  try {
    const result = runHook({ tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr ready 12' }, tool_response: { stdout: '' } }, home);
    assert.equal(result.status, 0, result.stderr);
    assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /^\[pr-gates\] Launched .npm run gates:pr. in the background for PR 12 /);
    assert.ok(await waitFor(path.join(repository, 'pr.json')));
    assert.deepEqual(JSON.parse(readFileSync(path.join(repository, 'pr.json'), 'utf8')), ['--pr', '12']);
    assert.ok(!existsSync(path.join(repository, 'lint.json')));
  } finally { remove(base); }
});

// Codex runs hook commands on Windows as `powershell.exe -NoProfile -Command <command>`
// and waits until the hook's stdout pipe closes. A gates run that inherits
// that pipe keeps the hook open until the timeout, and the host then kills it.
test('under PowerShell the hook output closes before the gates finish', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const started = path.join(repository, 'started.json');
  const finished = path.join(repository, 'finished.json');
  writeFileSync(path.join(repository, 'gate.mjs'), [
    "import { writeFileSync } from 'node:fs';",
    "writeFileSync('started.json', JSON.stringify({ args: process.argv.slice(2), probe: process.env.PR_GATES_TEST_PROBE ?? null }));",
    "await new Promise(resolve => setTimeout(resolve, 20_000));",
    "writeFileSync('finished.json', '{}');",
  ].join('\n'));
  try {
    const input = { hook_event_name: 'PostToolUse', tool_name: 'PowerShell', cwd: repository, tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: `${pullUrl}\n`, exit_code: 0 } };
    const begin = Date.now();
    const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', `node "${hook}"`], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      env: { ...process.env, HOME: home, USERPROFILE: home, PR_GATES_TEST_PROBE: 'inherited' },
      timeout: 40_000,
    });
    const elapsed = Date.now() - begin;
    assert.equal(result.status, 0, result.stderr);
    assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /^\[pr-gates\] Launched/);
    assert.ok(elapsed < 15_000, `the hook output stayed open ${elapsed} ms`);
    assert.ok(!existsSync(finished), 'the hook output must close before the gates finish');
    assert.ok(await waitFor(started), 'the gates:pr run never started');
    assert.deepEqual(JSON.parse(readFileSync(started, 'utf8')), { args: ['--pr', pullUrl], probe: 'inherited' });
    assert.ok(await waitFor(finished), 'the gates:pr run did not survive the hook');
  } finally { remove(base); }
});

test('AGENTIC_PR_GATES_ON_COMPLETE is skipped when unset or blank', () => {
  const { base, repository } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  writeFileSync(path.join(repository, 'gate.mjs'), "console.log('gate ok');\n");
  try {
    for (const [index, value] of [undefined, '', '   \t '].entries()) {
      const log = path.join(base, `run-${index}.log`);
      const env = { ...process.env };
      if (value === undefined) delete env.AGENTIC_PR_GATES_ON_COMPLETE;
      else env.AGENTIC_PR_GATES_ON_COMPLETE = value;
      const result = spawnSync(process.execPath, [hook, '--run-gates', log, 'gates:pr', pullUrl], {
        cwd: repository,
        encoding: 'utf8',
        env,
        timeout: 20_000,
      });
      assert.equal(result.status, 0, result.stderr);
      const logText = readFileSync(log, 'utf8');
      assert.match(logText, /\[pr-gates\] npm run gates:pr exited with 0/);
      assert.doesNotMatch(logText, /\[pr-gates\] on-complete/);
    }
  } finally { remove(base); }
});

test('AGENTIC_PR_GATES_ON_COMPLETE runs once on success and once on failure with expected env vars', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const eventsFile = path.join(base, 'events.jsonl');
  const notifyScript = path.join(base, 'notify.mjs');
  writeFileSync(notifyScript, [
    "import { appendFileSync } from 'node:fs';",
    "console.log('on-complete callback stdout');",
    "appendFileSync(process.env.TEST_EVENTS_FILE, JSON.stringify({",
    "  exitCode: process.env.AGENTIC_PR_GATES_EXIT_CODE,",
    "  repoRoot: process.env.AGENTIC_PR_GATES_REPO_ROOT,",
    "  prRef: process.env.AGENTIC_PR_GATES_PR_REF,",
    "  log: process.env.AGENTIC_PR_GATES_LOG,",
    "  scripts: process.env.AGENTIC_PR_GATES_SCRIPTS,",
    "  inherited: process.env.PR_GATES_PARENT_PROBE ?? null,",
    "}) + '\\n');",
  ].join('\n'));
  const onCompleteCmd = `"${process.execPath}" "${notifyScript}"`;

  try {
    // Green run through the full hook path (including Windows Start-Process env propagation).
    writeFileSync(path.join(repository, 'gate.mjs'), "console.log('green gate');\n");
    const hookResult = runHook(
      { hook_event_name: 'PostToolUse', tool_name: 'Bash', cwd: repository, tool_input: { command: 'gh pr create --fill' }, tool_response: { stdout: `${pullUrl}\n` } },
      home,
      { AGENTIC_PR_GATES_ON_COMPLETE: onCompleteCmd, TEST_EVENTS_FILE: eventsFile, PR_GATES_PARENT_PROBE: 'keep-me' },
    );
    assert.equal(hookResult.status, 0, hookResult.stderr);
    const logs = readdirSync(path.join(home, '.agentic', 'pr-gates')).filter(name => name.endsWith('.log'));
    assert.equal(logs.length, 1);
    const greenLog = path.join(home, '.agentic', 'pr-gates', logs[0]);
    assert.ok(await waitFor(eventsFile), 'on-complete callback never wrote its event');
    const greenEvents = readFileSync(eventsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.equal(greenEvents.length, 1);
    assert.deepEqual(greenEvents[0], {
      exitCode: '0',
      repoRoot: repository,
      prRef: pullUrl,
      log: greenLog,
      scripts: 'gates:pr',
      inherited: 'keep-me',
    });
    assert.ok(await waitForText(greenLog, /\[pr-gates\] on-complete exited with 0/), 'on-complete log line was not written in time');
    const greenLogText = readFileSync(greenLog, 'utf8');
    assert.match(greenLogText, /on-complete callback stdout/);
    assert.match(greenLogText, /\[pr-gates\] on-complete exited with 0/);

    // Red run via --run-gates with unknown PR ref.
    const redEventsFile = path.join(base, 'red-events.jsonl');
    const redLog = path.join(base, 'red.log');
    writeFileSync(path.join(repository, 'gate.mjs'), "console.error('red gate');\nprocess.exitCode = 2;\n");
    const redResult = spawnSync(process.execPath, [hook, '--run-gates', redLog, 'gates:pr'], {
      cwd: repository,
      encoding: 'utf8',
      env: { ...process.env, AGENTIC_PR_GATES_ON_COMPLETE: onCompleteCmd, TEST_EVENTS_FILE: redEventsFile, PR_GATES_PARENT_PROBE: 'keep-red' },
      timeout: 20_000,
    });
    assert.equal(redResult.status, 0, redResult.stderr);
    const redEvents = readFileSync(redEventsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.equal(redEvents.length, 1);
    assert.deepEqual(redEvents[0], {
      exitCode: '2',
      repoRoot: repository,
      prRef: '',
      log: redLog,
      scripts: 'gates:pr',
      inherited: 'keep-red',
    });
    const redLogText = readFileSync(redLog, 'utf8');
    assert.match(redLogText, /\[pr-gates\] npm run gates:pr exited with 2/);
    assert.match(redLogText, /\[pr-gates\] on-complete exited with 0/);
  } finally { remove(base); }
});

test('a failing AGENTIC_PR_GATES_ON_COMPLETE command is logged without breaking the hook', () => {
  const { base, repository } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const failScript = path.join(base, 'fail-callback.mjs');
  const log = path.join(base, 'callback-fail.log');
  writeFileSync(path.join(repository, 'gate.mjs'), "console.log('gate ok');\n");
  writeFileSync(failScript, "console.error('callback boom');\nprocess.exitCode = 7;\n");
  try {
    const result = spawnSync(process.execPath, [hook, '--run-gates', log, 'gates:pr', '12'], {
      cwd: repository,
      encoding: 'utf8',
      env: { ...process.env, AGENTIC_PR_GATES_ON_COMPLETE: `"${process.execPath}" "${failScript}"` },
      timeout: 20_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    const logText = readFileSync(log, 'utf8');
    assert.match(logText, /\[pr-gates\] npm run gates:pr exited with 0/);
    assert.match(logText, /callback boom/);
    assert.match(logText, /\[pr-gates\] on-complete exited with 7/);
  } finally { remove(base); }
});

test('AGENTIC_PR_GATES_ON_COMPLETE does not run when no gate scripts are selected', () => {
  const { base, repository } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const marker = path.join(base, 'should-not-exist.txt');
  const notifyScript = path.join(base, 'notify.mjs');
  const log = path.join(base, 'empty-scripts.log');
  writeFileSync(notifyScript, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\n`);
  try {
    const result = spawnSync(process.execPath, [hook, '--run-gates', log, '', '12'], {
      cwd: repository,
      encoding: 'utf8',
      env: { ...process.env, AGENTIC_PR_GATES_ON_COMPLETE: `"${process.execPath}" "${notifyScript}"` },
      timeout: 20_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!existsSync(marker), 'on-complete must not run when no scripts ran');
    assert.match(readFileSync(log, 'utf8'), /^\[pr-gates\] started pid=\d+\n$/);
  } finally { remove(base); }
});

test('AGENTIC_PR_GATES_CALLBACK_OWNED=1 is passed to gates:pr only when on-complete is configured', () => {
  const { base, repository } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const observedFile = path.join(base, 'owned.json');
  const notifyScript = path.join(base, 'notify.mjs');
  writeFileSync(path.join(repository, 'gate.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(observedFile)}, JSON.stringify({ owned: process.env.AGENTIC_PR_GATES_CALLBACK_OWNED ?? null }));\n`);
  writeFileSync(notifyScript, "console.log('notified');\n");
  try {
    // Without AGENTIC_PR_GATES_ON_COMPLETE: AGENTIC_PR_GATES_CALLBACK_OWNED is not set.
    const envWithout = { ...process.env };
    delete envWithout.AGENTIC_PR_GATES_ON_COMPLETE;
    delete envWithout.AGENTIC_PR_GATES_CALLBACK_OWNED;
    const withoutResult = spawnSync(process.execPath, [hook, '--run-gates', path.join(base, 'without.log'), 'gates:pr', '12'], {
      cwd: repository,
      encoding: 'utf8',
      env: envWithout,
      timeout: 20_000,
    });
    assert.equal(withoutResult.status, 0, withoutResult.stderr);
    assert.deepEqual(JSON.parse(readFileSync(observedFile, 'utf8')), { owned: null });

    // With AGENTIC_PR_GATES_ON_COMPLETE: AGENTIC_PR_GATES_CALLBACK_OWNED is '1'.
    const withResult = spawnSync(process.execPath, [hook, '--run-gates', path.join(base, 'with.log'), 'gates:pr', '12'], {
      cwd: repository,
      encoding: 'utf8',
      env: { ...envWithout, AGENTIC_PR_GATES_ON_COMPLETE: `"${process.execPath}" "${notifyScript}"` },
      timeout: 20_000,
    });
    assert.equal(withResult.status, 0, withResult.stderr);
    assert.deepEqual(JSON.parse(readFileSync(observedFile, 'utf8')), { owned: '1' });
  } finally { remove(base); }
});

test('camelCase toolCall payloads launch gates and return {} on launch and on no-op', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const marker = path.join(repository, 'marker.json');
  writeFileSync(path.join(repository, 'gate.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync('marker.json', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));\n");
  try {
    // Error top-level: no launch, returns {}.
    const errored = runHook({
      toolCall: { id: 'toolu_01', name: 'run_command', args: { CommandLine: 'gh pr ready 123' } },
      stepIdx: 5,
      error: 'exit status 1',
      cwd: repository,
      workspacePaths: [repository],
      hookEventName: 'PostToolUse',
    }, home);
    assert.equal(errored.status, 0, errored.stderr);
    assert.deepEqual(JSON.parse(errored.stdout), {});
    assert.ok(!existsSync(path.join(home, '.agentic')), 'errored camelCase toolCall must not launch gates');

    // Draft creation: no launch, returns {}.
    const draft = runHook({
      toolCall: { id: 'toolu_02', name: 'run_command', args: { CommandLine: 'gh pr create --draft --fill' } },
      stepIdx: 6,
      cwd: repository,
      workspacePaths: [repository],
      hookEventName: 'PostToolUse',
    }, home);
    assert.equal(draft.status, 0, draft.stderr);
    assert.deepEqual(JSON.parse(draft.stdout), {});
    assert.ok(!existsSync(path.join(home, '.agentic')), 'draft camelCase toolCall must not launch gates');

    // Non-PR command: no launch, returns {}.
    const nonPr = runHook({
      toolCall: { id: 'toolu_03', name: 'run_command', args: { CommandLine: 'npm test' } },
      stepIdx: 7,
      cwd: repository,
      workspacePaths: [repository],
      hookEventName: 'PostToolUse',
    }, home);
    assert.equal(nonPr.status, 0, nonPr.stderr);
    assert.deepEqual(JSON.parse(nonPr.stdout), {});
    assert.ok(!existsSync(path.join(home, '.agentic')), 'non-PR camelCase toolCall must not launch gates');

    // Successful gh pr ready 123: launches gates and returns {} (never hookSpecificOutput or overwriteResult).
    const ready = runHook({
      toolCall: { id: 'toolu_04', name: 'run_command', args: { CommandLine: 'gh pr ready 123' } },
      stepIdx: 8,
      workspacePaths: [repository],
      hookEventName: 'PostToolUse',
    }, home);
    assert.equal(ready.status, 0, ready.stderr);
    assert.deepEqual(JSON.parse(ready.stdout), {});
    const directory = path.join(home, '.agentic', 'pr-gates');
    const [latest] = readdirSync(directory).filter(name => /^latest-sample_repo-[a-f0-9]{12}-pr123\.json$/.test(name));
    assert.ok(latest, 'camelCase toolCall must leave a status file');
    const state = JSON.parse(readFileSync(path.join(directory, latest), 'utf8'));
    assert.equal(state.status, 'launched');
    assert.equal(state.pr, '123');
    assert.equal(state.headSha, null);
    assert.ok(state.pid > 0);
    assert.ok(Number.isFinite(Date.parse(state.launchedAt)));
    assert.ok(existsSync(state.logPath));
    assert.ok(await waitFor(marker), 'camelCase toolCall gh pr ready never launched gates:pr');
    const written = JSON.parse(readFileSync(marker, 'utf8'));
    assert.deepEqual(written.args, ['--pr', '123']);
    assert.equal(path.basename(written.cwd), 'sample repo');
  } finally { remove(base); }
});

function readLatest(home, repoSlug, pr) {
  return JSON.parse(readFileSync(path.join(home, '.agentic', 'pr-gates', 'latest-' + repoSlug + '-pr' + pr + '.json'), 'utf8'));
}

const lookupTestPull = () => ({ repoKey: 'github.com/acme/widgets', remote: true, pr: '12', headSha: 'b'.repeat(40), ref: pullUrl });

test('launcher failure is persisted with the PowerShell status and stderr', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  try {
    const launch = (args, cwd) => startDetached(args, cwd, {
      platform: 'win32',
      spawnLauncher: () => ({ status: 1, stderr: 'Access denied\n', stdout: '' }),
    });
    const result = await launchGates(repository, pullUrl, { home, launch, lookup: lookupTestPull });
    assert.equal(result.status, 'failed');
    const latest = readLatest(home, 'acme_widgets', 12);
    assert.equal(latest.pid, null);
    assert.equal(latest.status, 'failed');
    assert.match(latest.error, /Start-Process failed \(1\): Access denied/);
    assert.deepEqual(readdirSync(path.join(home, '.agentic', 'pr-gates', 'active')), []);
    await assert.rejects(startDetached([], repository, {
      platform: 'linux', executable: path.join(base, 'missing-node'),
    }), { code: 'ENOENT' });
    await assert.rejects(startDetached([], repository, {
      platform: 'win32', spawnLauncher: () => ({ status: 0, stdout: '456', stderr: 'Start-Process error' }),
    }), /Start-Process error/);
  } finally { remove(base); }
});

test('spawn without the runner bootstrap marker fails instead of reporting a launch', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  try {
    const launch = (_args, cwd) => startDetached(['-e', ''], cwd);
    const result = await launchGates(repository, pullUrl, { home, launch, lookup: lookupTestPull });
    assert.equal(result.status, 'failed');
    assert.match(readLatest(home, 'acme_widgets', 12).error, /did not confirm bootstrap/);
  } finally { remove(base); }
});

test('overlapping launches share an active gate for the same PR and head and recover a stale lock', async () => {
  const { base, repository, home } = temporaryRepository({ 'gates:pr': 'node gate.mjs' });
  const marker = path.join(repository, 'completed');
  writeFileSync(path.join(repository, 'gate.mjs'), [
    "import { appendFileSync } from 'node:fs';",
    "await new Promise(resolve => setTimeout(resolve, 600));",
    "appendFileSync('completed', 'run\\n');",
  ].join('\n'));
  try {
    const options = { home, lookup: lookupTestPull };
    const [first, second] = await Promise.all([
      launchGates(repository, pullUrl, options),
      launchGates(repository, '12', options),
    ]);
    assert.equal(first.status, 'launched');
    assert.equal(second.duplicate, true);
    assert.equal(second.logPath, first.logPath);
    assert.equal(readLatest(home, 'acme_widgets', 12).headSha, 'b'.repeat(40));
    assert.ok(await waitForText(first.logPath, /npm run gates:pr exited with 0/));
    assert.equal(readFileSync(marker, 'utf8'), 'run\n');

    // Age both PIDs out deterministically, even if the test process is still alive.
    const active = path.join(home, '.agentic', 'pr-gates', 'active');
    const lock = path.join(active, readdirSync(active)[0]);
    const owner = path.join(lock, readdirSync(lock)[0]);
    const recorded = JSON.parse(readFileSync(owner, 'utf8'));
    writeFileSync(owner, JSON.stringify({ ...recorded, launchedAt: '2000-01-01T00:00:00.000Z' }));
    const retry = await launchGates(repository, pullUrl, options);
    assert.equal(retry.status, 'launched');
    assert.notEqual(retry.logPath, first.logPath);
    assert.ok(await waitForText(retry.logPath, /npm run gates:pr exited with 0/));
    assert.equal(readFileSync(marker, 'utf8'), 'run\nrun\n');
  } finally { remove(base); }
});
