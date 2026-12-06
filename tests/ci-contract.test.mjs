import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import YAML from "yaml";

const workflowPath = new URL("../.github/workflows/ci.yml", import.meta.url);

async function loadWorkflow() {
  return YAML.parse(await readFile(workflowPath, "utf8"));
}

test("CI has exact triggers, permissions, runner, and timeout", async () => {
  const workflow = await loadWorkflow();
  assert.deepEqual(Object.keys(workflow.on).sort(), ["pull_request", "push", "workflow_dispatch"]);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.deepEqual(Object.keys(workflow.jobs), ["verify"]);
  assert.equal(workflow.jobs.verify["runs-on"], "ubuntu-latest");
  assert.equal(workflow.jobs.verify["timeout-minutes"], 15);
  // One full run per final head: no push run beside the PR run, no run on a draft.
  assert.deepEqual(workflow.on.push, { branches: ["main"] });
  assert.deepEqual(workflow.on.pull_request.types, ["opened", "synchronize", "reopened", "ready_for_review"]);
  assert.equal(workflow.jobs.verify.if, "github.event.pull_request.draft != true");
});

test("CI setup and executable gates are unique and ordered", async () => {
  const workflow = await loadWorkflow();
  const steps = workflow.jobs.verify.steps;
  assert.ok(steps.some(step => step.uses === "actions/setup-node@v4" && step.with?.["node-version"] === 22));
  assert.equal(workflow.jobs.verify.env, undefined, "runner context must not be used in job env");
  const checkout = steps.find(step => step.uses === "actions/checkout@v4");
  assert.equal(checkout?.with?.["fetch-depth"], 0, "pack verification needs historic release commits");
  const profiles = steps.find(step => step.name === "Initialize isolated host profiles");
  assert.equal(profiles?.run.trim(), [
    'mkdir -p "$RUNNER_TEMP/codex-home" "$RUNNER_TEMP/claude-home"',
    'echo "CODEX_HOME=$RUNNER_TEMP/codex-home" >> "$GITHUB_ENV"',
    'echo "CLAUDE_CONFIG_DIR=$RUNNER_TEMP/claude-home" >> "$GITHUB_ENV"',
  ].join("\n"));
  assert.ok(steps.indexOf(profiles) < steps.findIndex(step => step.run?.startsWith("npm install --global")), "profiles must be initialized before host commands");

  const runs = steps.filter(step => "run" in step).map(step => step.run.trim());
  assert.equal(new Set(runs).size, runs.length, "every executable run step must be unique");
  assert.ok(runs.includes("npm install --global @openai/codex@0.159.2"));
  assert.ok(runs.includes("npm install --global @anthropic-ai/claude-code@2.1.296"));

  const gates = [
    "npm install --global @openai/codex@0.159.2",
    "npm install --global @anthropic-ai/claude-code@2.1.296",
    "npm ci",
    "npm test",
    "npm run verify:pack",
    "npm run verify:upstream",
    'npm run verify:version-bump -- --base "${{ github.event.pull_request.base.sha }}"',
    "npm run audit:public",
    "claude plugin validate .",
  ];
  assert.deepEqual(runs.filter(command => gates.includes(command)), gates);
  for (const gate of gates) assert.equal(runs.filter(command => command === gate).length, 1, `${gate} must run exactly once`);
  assert.equal(steps.find(step => step.run?.startsWith("npm run verify:version-bump"))?.if, "github.event_name == 'pull_request'", "version bump check needs a PR base");
  assert.equal(steps.find(step => step.run?.trim() === 'npm test')?.env?.IMPECCABLE_TEST_BROWSER, '/usr/bin/google-chrome', 'CI must run the live detector browser regression');
  assert.ok(runs.every(command => !command.includes("scripts/validate_plugin.py")), "custom Codex validator must not be a CI gate");
  assert.equal(runs.filter(command => command.includes("verify:installed-native -- --host codex")).length, 1);
  assert.equal(runs.filter(command => command.includes("verify:installed-native -- --host claude")).length, 1);
  assert.ok(runs.some(command => command.startsWith("codex plugin add ") && command.includes("--json")));
  assert.ok(runs.some(command => command.startsWith("claude plugin install ")));
  assert.ok(runs.some(command => command.startsWith("claude plugin list --json")));
  assert.ok(runs.includes("claude plugin marketplace add ./ --scope user"));
});
