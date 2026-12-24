import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skillsRoot = path.join(root, "plugins", "agentic-engineering-skills", "skills");

async function skill(name) {
  return readFile(path.join(skillsRoot, name, "SKILL.md"), "utf8");
}

async function readSkillFile(name, relativePath) {
  return readFile(path.join(skillsRoot, name, relativePath), "utf8");
}

function frontmatter(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  assert.ok(match, "closed YAML frontmatter required");
  return parse(match[1]);
}

test("spec-implement coordinates slice subagents, L1-L3 verification, high-risk reviews, and controller commits without hardcoded models", async () => {
  const [source, protocol, sliceContract, pressure] = await Promise.all([
    skill("spec-implement"),
    readSkillFile("spec-implement", "references/runtime-protocol.md"),
    readSkillFile("spec-implement", "references/slice-contract.md"),
    readSkillFile("spec-implement", "tests/pressure-scenarios.md"),
  ]);
  assert.match(source, /^name: spec-implement$/m);
  assert.match(source, /does not implement task code itself/);
  assert.match(source, /one persistent slice-implementer subagent/);
  assert.match(source, /Do not add a nested sub-packet layer/);
  assert.match(source, /risk: standard/);
  assert.match(source, /risk: high/);
  assert.match(source, /clean-room review subagent/);
  assert.match(source, /commits the accepted slice to the spec branch when commit authority is granted/);
  assert.match(source, /daily-workflow\.md#pr-phase/);
  assert.match(source, /references\/slice-contract\.md/);
  assert.match(source, /references\/runtime-protocol\.md/);
  assert.match(source, /references\/t3-deepseek-routing\.md/);
  assert.match(source, /references\/deepseek-vibe-profile\.md/);
  assert.match(protocol, /Parallel slices may run concurrently \*\*only\*\* when their prerequisites are integrated and their allowed files, ownership, and shared-contract surfaces are completely disjoint/);
  assert.match(protocol, /Materialize every accepted prerequisite into a dependent slice's workspace/);
  assert.match(protocol, /Exclude the slice implementer's conclusions, self-verdict, and prior review verdicts/);
  assert.match(protocol, /Earlier `final_state` evidence is stale after any code edit/);
  assert.match(protocol, /unified status `done`, `partial`, or `blocked`/);
  assert.match(pressure, /uncommitted/i);
  assert.match(pressure, /Clean-room review input/i);
  assert.match(pressure, /Accepted dependency outside the slice workspace/i);
  assert.doesNotMatch(`${source}\n${protocol}\n${sliceContract}`, /GPT-6\.1|Sonnet 5\.5|task-implement|plan-orchestrator/);
  assert.doesNotMatch(`${source}\n${protocol}`, /\$(?:task-implement|test-driven-development|spec-implement)/);
  await access(path.join(skillsRoot, "spec-implement", "references", "t3-deepseek-routing.md"));
  await access(path.join(skillsRoot, "spec-implement", "references", "deepseek-vibe-profile.md"));
});

test("acceptance rejects blockers, missing evidence, and invented deferrals", async () => {
  const [protocol, sliceContract] = await Promise.all([
    readSkillFile("spec-implement", "references/runtime-protocol.md"),
    readSkillFile("spec-implement", "references/slice-contract.md"),
  ]);
  assert.match(protocol, /`done` report with unverified required items is `partial` and rejected for acceptance/);
  assert.match(protocol, /deferred to a named later slice \*\*only\*\* when the launch table assigns it there/);
  assert.match(protocol, /owner chat remark can reassign a deferral ad hoc/);
  assert.match(sliceContract, /never invent or reassign a `REQ` deferral not stated in the spec/);
  assert.match(sliceContract, /missing required checks or unbacked deferrals make the status `partial` or `blocked`/);
  assert.doesNotMatch(protocol, /delivery manifest|manifest check|watchdog/i);
});

test("spec completion requires all requirements and slices closed", async () => {
  const protocol = await readSkillFile("spec-implement", "references/runtime-protocol.md");
  assert.match(protocol, /every required `REQ-NNN` is closed with evidence or a supported `not applicable` basis/);
  assert.match(protocol, /every slice is accepted, and the spec's expected outcome is verified on the integrated result/);
  assert.match(protocol, /open deferred `REQ` prevents spec completion/);
  assert.match(protocol, /open one spec-level PR/);
});

test("coordinating-implementation-specs is English, explicit-only on both hosts, and points to spec-implement", async () => {
  const [source, agentYaml, dialogue, manifest] = await Promise.all([
    skill("coordinating-implementation-specs"),
    readSkillFile("coordinating-implementation-specs", "agents/openai.yaml"),
    readSkillFile("coordinating-implementation-specs", "references/master-spec-dialogue.md"),
    readSkillFile("coordinating-implementation-specs", "references/package-manifest.md"),
  ]);
  const fm = frontmatter(source);
  assert.equal(fm.name, "coordinating-implementation-specs");
  assert.equal(fm["disable-model-invocation"], true);
  assert.equal(parse(agentYaml)?.policy?.allow_implicit_invocation, false);
  assert.match(source, /spec-implement/);
  assert.match(source, /daily-workflow\.md/);
  assert.match(source, /program-orchestration\.md/);
  assert.doesNotMatch(`${source}\n${dialogue}\n${manifest}`, /plan-orchestrator|PROCESSO\.md|ORCHESTRAZIONE\.md/);
});

test("package closeout names one owning thread and routes findings", async () => {
  const [coordinator, closeout, protocol] = await Promise.all([
    skill("coordinating-implementation-specs"),
    readSkillFile("development-process", "references/package-closeout.md"),
    readSkillFile("spec-implement", "references/runtime-protocol.md"),
  ]);
  assert.match(coordinator, /development-process\/references\/package-closeout\.md/);
  assert.match(coordinator, /the package closeout thread of section 4\s+is not a duplicate/);
  assert.match(coordinator, /stays open until that package is in `main`/);
  assert.match(coordinator, /Never edit product code or close a package yourself/);
  assert.match(coordinator, /touches no reserved decision is not an\s+owner decision/);
  assert.match(coordinator, /closeout thread owns the conflicts\s+with `main`/);
  assert.match(closeout, /\*\*Package with more than one spec:\*\*/);
  assert.match(closeout, /\*\*Package with one spec:\*\*/);
  assert.match(closeout, /The\s+master never edits product code and never closes a package itself/);
  assert.match(closeout, /even when no stated requirement names the\s+defect/);
  assert.match(closeout, /even when the fix\s+edits files inside a spec's paths/);
  assert.match(closeout, /\| Belongs to one spec \| That spec's thread\. The closeout thread reports file, check, and evidence to the master, who routes it/);
  assert.match(closeout, /\| The closeout thread, on `pkg\/\*`, as long as the fix stays inside the specs of the map and touches no reserved decision of the brief\.[^|]*No owner decision is needed\. \|/);
  assert.match(closeout, /sends the master a question that names the conflicting texts and the blocked step/);
  assert.match(closeout, /merge `pkg\/\*` into `integration\/<map>` and rerun\s+the integration suite/);
  assert.match(closeout, /only after the owner's authorization for that PR and\s+head/);
  assert.match(protocol, /stays reachable until the package is in `main`/);
  assert.match(protocol, /development-process\/references\/package-closeout\.md/);
});

test("development-process splits daily workflow and program orchestration in English", async () => {
  const [source, daily, program] = await Promise.all([
    skill("development-process"),
    readSkillFile("development-process", "references/daily-workflow.md"),
    readSkillFile("development-process", "references/program-orchestration.md"),
  ]);
  assert.match(source, /^name: development-process$/m);
  assert.match(source, /references\/daily-workflow\.md/);
  assert.match(source, /references\/program-orchestration\.md/);
  assert.match(daily, /## Verification/);
  assert.match(daily, /\*\*L1 — Types, schemas, and structural contracts:\*\*/);
  assert.match(daily, /\*\*L2 — Static analysis and dead code:\*\*/);
  assert.match(daily, /\*\*L3 — Behavioral, contract, and real-runtime checks:\*\*/);
  assert.match(daily, /Anti-green-washing rules:/);
  assert.match(daily, /## PR Phase/);
  assert.match(program, /## Run Conduct/);
  assert.match(program, /## Spec and Package Lifecycle/);
  assert.match(program, /## Specs and Convergence Limits/);
  assert.match(program, /one thread owns the package closeout/);
  assert.match(program, /returns to that spec's thread through the master/);
  assert.match(program, /\(package-closeout\.md\)/);
  await assert.rejects(access(path.join(skillsRoot, "development-process", "references", "PROCESSO.md")), { code: "ENOENT" });
  await assert.rejects(access(path.join(skillsRoot, "development-process", "references", "ORCHESTRAZIONE.md")), { code: "ENOENT" });
});

test("test-driven-development includes bug red-reproduction, modern oracles, and fixed references without generic task-reviewer overload", async () => {
  const [source, goodTests] = await Promise.all([
    skill("test-driven-development"),
    readSkillFile("test-driven-development", "writing-good-tests.md"),
  ]);
  assert.match(source, /## Bug fixes: reproduce red first/);
  assert.match(source, /daily-workflow\.md#verification/);
  assert.doesNotMatch(source, /When reviewing a task implementation, verify its criteria/);
  assert.match(goodTests, /## Choose the Right Oracle/);
  assert.match(goodTests, /Cross-package or boundary contract test/);
  assert.match(goodTests, /Property-based test/);
  assert.match(goodTests, /Real-format or real-runtime check/);
  assert.match(goodTests, /writing-for-agents/);
  assert.doesNotMatch(goodTests, /superpowers:writing-skills/);
});

test("to-spec stays a light launch document whose requirements carry acceptance and evidence", async () => {
  const source = await skill("to-spec");
  assert.match(source, /Write one `\.mdx` file per unit that can be built and merged on its own/);
  assert.match(source, /the map names the producer, the consumers, the first concrete proof, and the one spec that holds it/);
  assert.match(source, /No task lists, file lists, commands, or code/);
  assert.match(source, /\*\*Status:\*\* Draft \| Approved by <who>, <date>/);
  assert.match(source, /\| ID \| Type \| Obligation \| Acceptance \| Evidence \|/);
  assert.match(source, /\| REQ-001 \| behavior \|/);
  assert.match(source, /\*\*Migrations, access changes, and work across repositories\*\* also need requirements for the order of the steps, the way back or recovery if one fails, and the proof on the real target/);
  assert.match(source, /Changing a requirement returns the spec to Draft/);
  assert.match(source, /references\/spec-launch\.md/);
});

test("an approved spec launches directly, with no separate plan", async () => {
  const [launch, runtime, mandate, implement] = await Promise.all([
    readSkillFile("development-process", "references/spec-launch.md"),
    readSkillFile("spec-implement", "references/runtime-protocol.md"),
    readSkillFile("spec-implement", "references/spec-mandate.md"),
    skill("spec-implement"),
  ]);
  assert.match(launch, /The spec records who approved it and when\. If it does not, ask the owner/);
  assert.match(launch, /Record the SHA of the target branch/);
  assert.match(launch, /One row per slice, together covering every requirement/);
  assert.match(launch, /separate fresh-context reviewer/);
  assert.match(launch, /Close every finding before the first slice/);
  assert.match(launch, /Only the owner adds, drops, or changes a requirement, or settles a behavior the spec leaves open/);
  assert.match(launch, /If the target branch moves materially, repeat steps 2 to 4/);
  assert.match(launch, /its approval is the owner's own and its recorded hash must still match/);
  assert.match(launch, /closed by the one that lists the others under `After`; they prove their part/);
  assert.match(launch, /wait for the \[mandate\]\([^)]+\) revision that fixes `paths` before the first slice, and again if a new launch changes them/);
  assert.match(runtime, /verify its closed Design Review is recorded before dispatching the first slice/);
  assert.match(mandate, /the master commits\s+the revision that fixes `paths`, and the first slice waits for it/);
  assert.match(implement, /references\/spec-launch\.md/);
  await assert.rejects(access(path.join(skillsRoot, "writing-plans")), { code: "ENOENT" });
});

test("the map names a holder spec for each shared contract and the master manages the conflicts", async () => {
  const source = (await skill("coordinating-implementation-specs")).replace(/\s+/g, " ");
  assert.match(source, /For every shared file and contract it names one holder spec, and a conflict there belongs to that spec/);
  assert.match(source, /You manage it: threads report the conflict to you and never settle it among themselves/);
  assert.match(source, /have the holder's thread make the change, update the map and the mandates, and notify the affected threads/);
  assert.match(source, /is not an owner decision, before or during closeout\. A change to a requirement goes to the owner/);
  assert.doesNotMatch(source, /contract changes, or uncovered behaviors to the owner/);
  const [master, thread] = (await Promise.all([
    readSkillFile("coordinating-implementation-specs", "references/master-spec-dialogue.md"),
    readSkillFile("spec-implement", "references/reporting-to-master.md"),
  ])).map((text) => text.replace(/\s+/g, " "));
  assert.match(master, /contract adjustments that stay inside the map's specs, the master decides directly/);
  assert.match(thread, /a conflict on, or a change to, a shared file or contract, even one this spec holds; the master settles it/);
});

test("mandate and manifest examples keep the keys that consumer checks read", async () => {
  const block = (text) => JSON.parse(text.match(/```json\r?\n([\s\S]*?)```/)[1]);
  const mandate = block(await readSkillFile("spec-implement", "references/spec-mandate.md"));
  assert.equal(typeof mandate.plan, "string");
  assert.ok(mandate.paths.some((entry) => /specs\/.+\.mdx$/.test(entry)), "the spec file belongs to its own mandate");
  const manifestSource = await readSkillFile("coordinating-implementation-specs", "references/package-manifest.md");
  const manifest = block(manifestSource);
  assert.ok(Array.isArray(manifest.plans) && manifest.plans.every(({ id }) => typeof id === "string"));
  assert.match(manifestSource, /`exclude:<spec>` label/);
});

test("no skill points to the removed plan skills", async () => {
  const removed = /writing-plans|plan-implement|coordinating-implementation-plans|plan-mandate|master-plan-dialogue/;
  for (const entry of await readdir(skillsRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:md|ya?ml)$/.test(entry.name)) continue;
    const file = path.join(entry.parentPath, entry.name);
    assert.doesNotMatch(await readFile(file, "utf8"), removed, path.relative(skillsRoot, file));
  }
  for (const guide of ["workflow", "philosophy", "selective-install", "compatibility"]) {
    assert.doesNotMatch(await readFile(path.join(root, "docs", `${guide}.md`), "utf8"), removed, guide);
  }
});

test("simplify and retro reflect lightweight verification and host-native code review", async () => {
  const [simplifySource, retroSource] = await Promise.all([
    skill("simplify"),
    skill("retro"),
  ]);
  assert.match(simplifySource, /native code[- ]review/i);
  assert.match(retroSource, /deterministic check/i);
  assert.match(retroSource, /Operational metrics/i);
});

test("updated core skills maintain cross-host invocation metadata parity", async () => {
  for (const [name, expectedImplicit] of [
    ["development-process", true],
    ["spec-implement", true],
    ["test-driven-development", true],
    ["simplify", true],
    ["coordinating-implementation-specs", false],
    ["master-orchestrator", false],
  ]) {
    const fm = frontmatter(await skill(name));
    const yaml = parse(await readSkillFile(name, "agents/openai.yaml"));
    assert.equal(fm["disable-model-invocation"] === true, !expectedImplicit, `${name} Claude disable-model-invocation mismatch`);
    assert.equal(yaml?.policy?.allow_implicit_invocation, expectedImplicit, `${name} Codex allow_implicit_invocation mismatch`);
  }
});
