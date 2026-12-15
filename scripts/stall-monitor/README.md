# Stall monitor

An external, single-pass Node.js script that notices when a **pinned** T3 Code orchestrator thread
has stopped although it should continue, and sends it one short wake-up message. Typical causes are a
lost child notification, or a CI gate that finished while nothing was waiting for it.

It needs Node.js 22 or newer, the `gh` CLI, and (for Stage 2) a signed-in `claude` or `codex` CLI.
It has no npm dependencies and uses no API keys. It does not modify T3 Code or the plugin.

## How it decides

1. **Selection.** Only threads that are `pinned` and not archived, on the local environment and on
   reachable linked environments. Everything else is ignored.
2. **Stage 1 (no model).** Stays silent while work is alive, the owner is expected, a healthy
   scheduled task is bound to the thread, a gate is pending, a known child sits on an offline
   environment, or an event is younger than the grace window. A turn parked only on a
   pull request watcher is judged by the real gates instead. If `gh` fails, the verdict is `UNCERTAIN`
   and nothing else happens. Wakes
   directly when a gate of an open pull request finished after the thread's last turn.
3. **Stage 2 (read-only model).** Remaining ambiguous cases go to a locked-down CLI that returns a
   schema-checked verdict. If the answer fails the schema check, the model is asked again with the wrong
   fields named, up to three attempts, then the verdict degrades to `UNCERTAIN`. Non-wake verdicts are
   cached per thread state; calls are capped per day (retries count as one call). The judge's five
   tool calls are shared by all attempts, so a retry may have to correct its answer from the rejected
   answer alone.
4. **Action.** Only the script sends messages. It re-reads the thread first, wakes a given turn at
   most once, applies a cooldown, and passes a deterministic `clientRequestId`.

The wake-up message carries the observed fact as bounded, explicitly non-authoritative data. It never
grants permission to merge.

## Setup

```text
cp scripts/stall-monitor/config.example.json ~/.config/stall-monitor/config.json
node scripts/stall-monitor/oauth-setup.mjs --config ~/.config/stall-monitor/config.json
node scripts/stall-monitor/monitor-stalls.mjs --config ~/.config/stall-monitor/config.json --once
```

`oauth-setup.mjs` registers a public PKCE client with the T3 MCP server, prints one URL for you to
approve, and stores the credential in a `0600` file. It never prints tokens. The callback listens on
loopback of the same machine; on a headless host pass `--callback-port <port>` and forward that port
to your browser. Tokens expire (about 30 days); the log records a warning a few days before, so run
the setup again then.

Without `--send` the monitor is a **dry run**: it logs what it would have sent. Run it that way until
the log shows no false wake-ups, then add `--send`.

## Configuration

| Key | Meaning |
| --- | --- |
| `mcpHost`, `mcpPort`, `mcpPath` | Where the T3 MCP server listens. `mcpEndpoint` overrides all three; non-loopback endpoints must use `https`. |
| `tokenFilePath`, `stateFilePath`, `logFilePath`, `lockFilePath` | Credential, dedup state, JSONL log (rotated at 5 MB, 3 files) and single-instance lock. `~` is expanded. |
| `localOnly` | Ignore linked environments. |
| `projectRepos` | Map of T3 project id to `owner/repo`, used when a thread lists no pull request. |
| `githubChecks` | See below. |
| `gatesRootDir` | Optional directory with `<owner>-<repo>/<sha>.gates.json` and `<owner>-<repo>/queue.lock` (`{"sha","startedAt"}`). Read for local threads only. |
| `allowedLogDirs` | Directories whose log tails the Stage 2 judge may read. Empty disables it. |
| `graceWindowMs`, `gatePendingTimeoutMs`, `clockToleranceMs`, `cooldownMs` | Timing thresholds. |
| `oauthExpiryWarnDays` | When to start warning about credential expiry. |
| `stage2CacheTtlMs`, `stage2DailyLimit`, `stage2TimeoutMs` | Stage 2 cost limits. |
| `stage2MaxAttempts` | Tries per CLI to get a schema-valid verdict (1 to 3, default 3). |
| `cliPrimary`, `cliFallbackEnabled`, `claudeModel`, `codexModel` | Which CLI judges and with which model. |
| `codexEnabled` | Off by default. Enable only after verifying that `codex` cannot read your secrets from its sandbox. |
| `runDeadlineMs` | Hard limit for one run. |
| `inContainerPidNs` | Set to `true` when the script runs in a container, so `check_pid` does not report host processes as dead. |

### GitHub Actions and custom commit statuses

By default every check run of an open pull request counts, together with every commit status:

```json
{ "githubChecks": { "requiredContexts": [], "aggregateContext": "", "includeCheckRuns": true } }
```

For custom statuses, name the roles that must pass and, optionally, the summary context:

```json
{ "githubChecks": { "requiredContexts": ["ci/unit", "ci/e2e"], "aggregateContext": "ci/all", "includeCheckRuns": false } }
```

A failed role fails the gate at once; otherwise the aggregate context decides; a role that is pending
or not posted yet keeps the gate pending. A pending status may extend its own timeout with
`timeout=120m` in its description.

When pull requests targeting non-default branches (anything other than `main` or `master`, such as
incremental integration or release branches) run a smaller set of checks or do not publish the
aggregate context, set the optional `nonDefaultBranch` override inside `githubChecks`:

```json
{
  "githubChecks": {
    "requiredContexts": ["ci/unit", "ci/e2e"],
    "aggregateContext": "ci/all",
    "includeCheckRuns": false,
    "nonDefaultBranch": {
      "requiredContexts": ["ci/unit"],
      "aggregateContext": ""
    }
  }
}
```

Any omitted field in `nonDefaultBranch` (`requiredContexts`, `aggregateContext`, `includeCheckRuns`)
inherits the top-level `githubChecks` value. Leaving `nonDefaultBranch` as `null` or omitting it
keeps the same rules for all base branches.

## Scheduling

systemd user units (adjust the checkout path):

```ini
# ~/.config/systemd/user/stall-monitor.service
[Service]
Type=oneshot
TimeoutStartSec=300s
Nice=10
ExecStart=/usr/bin/flock -n %t/stall-monitor.flock /usr/bin/node %h/agentic-engineering-skills/scripts/stall-monitor/monitor-stalls.mjs --config %h/.config/stall-monitor/config.json --once --dry-run

# ~/.config/systemd/user/stall-monitor.timer
[Timer]
OnBootSec=2min
OnUnitActiveSec=7min
RandomizedDelaySec=30s

[Install]
WantedBy=timers.target
```

Or with cron:

```text
*/7 * * * * flock -n /tmp/stall-monitor.flock node /path/to/scripts/stall-monitor/monitor-stalls.mjs --config /path/to/config.json --once
```

## Stage 2 isolation

`claude` runs with `--setting-sources ""` and `--disable-slash-commands` (no user or project settings,
`CLAUDE.md`, hooks, plugins or slash commands), `--tools ""` (no built-in tools),
`--strict-mcp-config` (only the MCP server passed on the command line), no permission prompts and no
saved session. `--safe-mode` is not used: it would also disable that MCP server. The environment is a
short allowlist without API keys or tokens. Verified with Claude Code 2.1.339; re-check after upgrades.

The five read-only tools come from `judge-mcp-server.mjs`, a stdio bridge with no
credentials that forwards calls to the monitor over an owner-only socket (loopback with a per-run
token on Windows):

| Tool | Limit |
| --- | --- |
| `t3_inspect` | The pinned thread and its children only. |
| `gh_status` | Repositories of that thread only. |
| `gate_local_status` | Local hosts only. |
| `read_log_tail` | Regular files inside `allowedLogDirs`, 200 lines. |
| `check_pid` | Local hosts, not inside a container PID namespace. |

At most five tool calls are served per judgement.

## Log

One JSON line per decision: `ts`, `host`, `environmentId`, `threadId`, `stage`, `cliProvider`,
`cacheHit`, `verdict`, `action`, `observedFact`, `wouldSendMessage`, `stepsUsed`, `reason`,
`missingToolProposal`, `mode`. Secrets are redacted.

Watch for `action: "auth_warning"` and `action: "error"`, for `warnings` (overdue scheduled task,
expired pending gate, `gh` failures), and for `UNCERTAIN` verdicts with a `missingToolProposal`.

## Removal

Disable the timer and delete the config directory and state files. If a trial shows no real stalls,
remove it; if Stage 2 never adds anything over Stage 1, drop the CLI layer.
