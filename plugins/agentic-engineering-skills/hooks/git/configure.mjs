import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const hooks = fileURLToPath(new URL('.', import.meta.url));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

try {
  const [driver] = process.argv.slice(2);
  if (!driver || process.argv.length !== 3 || isAbsolute(driver)) {
    throw new Error('Usage: node configure.mjs <repository-relative gate driver>');
  }
  const root = git('rev-parse', '--show-toplevel');
  const driverPath = relative(root, resolve(root, driver));
  if (!driverPath || driverPath === '..' || driverPath.startsWith('..' + sep) ||
      isAbsolute(driverPath) || !statSync(resolve(root, driverPath)).isFile()) {
    throw new Error('The gate driver must be a file in the repository checkout.');
  }
  for (const name of ['pre-commit', 'pre-push', 'dispatch.sh']) {
    const hook = statSync(resolve(hooks, name));
    if (!hook.isFile() || (process.platform !== 'win32' && name !== 'dispatch.sh' && !(hook.mode & 0o111))) {
      throw new Error('Invalid plugin hook file: ' + name);
    }
  }
  git('config', '--local', '--replace-all', 'agentic.gitHookDriver', driverPath.split(sep).join('/'));
  git('config', '--local', '--replace-all', 'core.hooksPath', resolve(hooks));
  if (resolve(git('config', '--get', 'core.hooksPath')) !== resolve(hooks)) {
    throw new Error('An overriding Git configuration prevents this checkout from using the plugin hooks.');
  }
  process.stdout.write('Git hooks configured: ' + resolve(hooks) + '\n');
} catch (error) {
  console.error('[git-hooks] ' + error.message);
  process.exitCode = 1;
}
