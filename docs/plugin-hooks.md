# Plugin hooks

The plugin bundles one PR-gate launcher (the full gates, once a pull request is ready), one hook with two pull request notices (simplify on a large draft, friction on a ready spec pull request), and one read-only hook on edited files (static analysis of JS/TS, size of spec mandates). Both hosts use the standard [hook configuration](../plugins/agentic-engineering-skills/hooks/hooks.json) and run the [PR-gate launcher](../plugins/agentic-engineering-skills/hooks/pr-gates.mjs) and the [edit linter](../plugins/agentic-engineering-skills/hooks/edit-lint.mjs).

Invoke `Caveman` explicitly on either host. The plugin retired its startup hooks in v1.6.0.

## Full gates when a pull request is ready

The plugin registers a `PostToolUse` hook matched on the shell tools (`Bash|PowerShell`). It acts only when the command that just ran was a successful `gh pr create` — as a draft, or `gh pr create` without `--draft` — or a `gh pr ready` without `--undo`. A draft starts no gate: the gates wait for `gh pr ready <number>` on the head that review closed (step 7). The fast checks of PR phase step 2, lint included, are run by the agent and by the repository's own hooks, not by this launcher. When one text opens a draft and then marks it ready, the ready wins. Chained commands, quoted bodies, heredocs and a repository flag before the subcommand are read; whenever the command cannot be read with confidence, the hook does nothing.

In a multi-repository workspace, run `gh pr create --draft` and `gh pr ready <number>` from the target repository's worktree. Generic PR tools without a `repository` parameter can select the wrong repository and bypass these shell hooks. Link the full PR URL, watch it while waiting for results, and unwatch it at closeout when the host offers these actions.

What it does:

1. It finds the Git root above the working directory of the command.
2. On `gh pr ready` or `gh pr create` without `--draft`, it runs the optional root `package.json` script `npm run gates:pr` in a detached process. It adds `-- --pr <number or URL>` when the command or its output identifies the PR. Draft creation skips this launcher.
3. The runner writes `[pr-gates] started pid=<pid>` at the top of its log. The hook checks the launcher's exit status and stderr on Windows and waits up to two seconds after launch for the matching bootstrap line. It reports launch failures on stderr and adds launch context on hosts that accept `hookSpecificOutput`. Hosts that send camelCase `toolCall` payloads receive `{}` and can read the same launch state from disk.
4. The hook writes `~/.agentic/pr-gates/latest-<repoSlug>-pr<number>.json` with `pid`, `pr`, `headSha`, `launchedAt`, `logPath`, `status` (`starting`, `launched` or `failed`) and `error` on failure. The slug uses the owner and repository when known, or the Git directory identity otherwise. If the PR number cannot be resolved, the filename ends in `-prunknown.json`. If the remote head is unavailable, the launcher uses the local Git head when available.
5. The hook deduplicates overlapping launches for the same repository, PR number and head SHA using a lock under `~/.agentic/pr-gates/active/`. It reclaims stale locks on the next launch for that key. The startup owner is considered live for up to 30 seconds and the runner for up to 24 hours, with both checked by PID.
6. Optional completion callback: when `AGENTIC_PR_GATES_ON_COMPLETE` is set to a non-empty command in the environment and at least one gate script ran, the detached runner sets `AGENTIC_PR_GATES_CALLBACK_OWNED=1` in each gate script's environment (so repository gate scripts can avoid duplicate notifications) and executes the callback once after all gate scripts finish (with a 30-second timeout and output written to the same log file). Run metadata is passed only through environment variables (`AGENTIC_PR_GATES_EXIT_CODE`, `AGENTIC_PR_GATES_REPO_ROOT`, `AGENTIC_PR_GATES_PR_REF`, `AGENTIC_PR_GATES_LOG`, `AGENTIC_PR_GATES_SCRIPTS`), while preserving the rest of the environment; callback errors are logged and never fail the hook.

Without a `gates:pr` script it prints nothing and writes nothing. The hook always exits 0. Gate completion and outcomes are recorded by the repository's gate system. What the gates are, where they run and whether they have anything to do for a given pull request is decided by the repository's script, not by the plugin. The reason for the hook is recorded in [decision record 0005](adr/0005-hook-che-lancia-i-gate-della-pr.md).

Limits: only pull requests opened or marked ready through the `gh` command line in a shell tool are seen. A pull request opened in the browser, through an API call or through an MCP tool does not trigger the launch.

## Conditional simplify notice

The shell `PostToolUse` group also runs [`simplify-review.mjs`](../plugins/agentic-engineering-skills/hooks/simplify-review.mjs) after a draft is opened through `gh`. It reads the PR base and head from GitHub, requires the local checkout to match the PR head, then counts the merge-base diff with `git diff --numstat`. When the diff has at least two product files and at least 150 additions plus deletions, it sends a single context message for the agent to run `simplify` after fast checks and before independent review. All other cases produce no context from this hook, including a missing Git object or unavailable PR metadata.

Product files are recognized source extensions outside hidden, documentation, test, example, tooling-script, vendor and build paths. Test, spec and config filenames are excluded. Renames count once, and binary entries contribute zero lines. The 150-line threshold uses the whole PR diff.

## Friction notice on a ready spec pull request

When a `gh pr ready`, or a `gh pr create` without `--draft`, succeeds, the same `simplify-review.mjs` reads the PR description from GitHub. If a `Spec:` or `Plan:` line names a spec (an ID or path with a digit, a dash or a slash) and there is no `## Attriti` section, it sends one context message that asks for the delivery block defined in [`programme-messages.md`](../plugins/agentic-engineering-skills/skills/spec-implement/references/programme-messages.md). A PR without that line, or with `Spec: none`, gets nothing, and so does any case where `gh` cannot read the description. The notice checks that the section exists, not what it says, and does not stop the gates. Hosts that send `toolCall` payloads get neither notice, because their schema does not accept `hookSpecificOutput`.

## Fast static check on edited JS/TS files

The plugin registers a second `PostToolUse` hook matched on edit tools (`Edit|Write|MultiEdit|apply_patch`). When a tool call modifies one or more JS/TS files, [`edit-lint.mjs`](../plugins/agentic-engineering-skills/hooks/edit-lint.mjs) checks whether an ancestor up to the Git root contains `.oxlintrc.json` and a local `node_modules/oxlint/bin/oxlint`.

What it does:

1. Without both `.oxlintrc.json` and a local `oxlint` installation, it prints nothing and exits 0.
2. Otherwise it runs Oxlint in fast syntactic read-only mode (`--format json --quiet`, no `--type-aware`, no `--fix`) on only the edited files.
3. If there are zero blocking errors, it prints nothing; if errors are found, it returns a concise `additionalContext` list (up to 8 `file:line:col [rule] message` items) so the agent can fix them immediately before committing.

The hook never blocks, never edits files, keeps no state, and does not replace repository git hooks or CI gates (which run full `--type-aware` analysis). Shared presets live in [`standards/static-analysis/`](../standards/static-analysis/README.md) and the decision is recorded in [decision record 0006](adr/0006-analisi-statica-condivisa-e-hook-su-modifica.md).

## Notice on mandates that list files

The same edit hook reads each edited Markdown file. When its first `json` block is a [spec mandate](../plugins/agentic-engineering-skills/skills/spec-implement/references/spec-mandate.md) (`plan`, `branch` and a `paths` list) and `paths` names five or more single files of one folder, it sends one context message with the folders and their counts and asks for `<folder>/**` instead. It needs no Oxlint. It does not block the edit and does not judge whether the grant is right. A mandate changed through a shell command is not seen.

## No reminder or verifier hooks

Versions before 1.2.0 shipped reminders after PR creation and after merge, a PR preflight verifier with a billing fallback, and a `pr-skills` comment marker. They are removed and the current hooks do not bring them back: the friction notice speaks only when the section is missing. The PR phase, the verification rules and the closing report are plain rules in the [`development-process`](../plugins/agentic-engineering-skills/skills/development-process/SKILL.md) skill: guidance, not enforcement. A repository's own git hooks, CI and branch protection remain its gates.

If an earlier local setup still registers a post-PR or post-merge hook, or expects the `pr-skills` marker, that setup belongs to the project or user configuration; this plugin does not change or disable it.

## Requirements and setup

The hook requires Node.js 22 or newer and work with Windows and Unix Node runtimes. Both hosts replace `${CLAUDE_PLUGIN_ROOT}` in the hook command with the installed plugin folder before running it: Claude Code runs the command through Git Bash on Windows, and Codex 0.172.0 substitutes the text and runs it as `powershell.exe -NoProfile -Command <command>`. The launcher also needs `npm` on the `PATH` of the host session.

On Windows the launcher starts the detached run through a short-lived PowerShell `Start-Process`, not directly. Under the PowerShell that Codex uses, a child started directly inherits the hook's output pipe; Codex then waits for the whole gates run, kills it at the hook timeout and reports `PostToolUse Failed`. `Start-Process` passes no handles, so the hook completes in a few seconds and the gates keep running after it and after the session ends. Starting PowerShell costs one to four seconds, which is why the launcher's timeout is 30 seconds.

Codex requires the user to review and trust plugin-bundled hooks before running them. Enable the plugin, inspect and trust its hook definition in the host controls, then start a fresh session. A listed plugin or skill does not prove hooks are enabled or trusted. Claude Code also needs the plugin and its hook configuration enabled by the host.

## Local verification

From repository root, run the hook contract tests:

```text
node --test tests/plugin-hooks.test.mjs tests/pr-gates-hook.test.mjs tests/edit-lint-hook.test.mjs tests/simplify-review-hook.test.mjs
```

They validate the hook manifest, check command detection, run the PR-gate launcher against temporary repositories whose scripts write marker files to verify which gates run, and run the edit-lint hook against temporary repositories with clean and failing JS/TS files. Host trust, fresh-session discovery and the delivery of hook context lines still need to be checked in the installed Codex or Claude Code environment.
